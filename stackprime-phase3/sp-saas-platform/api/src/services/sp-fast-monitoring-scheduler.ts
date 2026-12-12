import { PrismaClient } from '@prisma/client';

const EXECUTOR_COUNT = (a: {
  deviceId: string | null;
  probeNodeId: string | null;
  privateProbeNodeId: string | null;
}) => [a.deviceId, a.probeNodeId, a.privateProbeNodeId].filter(Boolean).length;

/**
 * Creates at most one due run per active assignment per invocation.
 * Keyset pagination ensures assignments beyond the first page are processed.
 * A transaction-scoped advisory lock prevents duplicate runs from overlapping
 * scheduler instances. Missed intervals are not backfilled in a burst.
 */
export async function scheduleDueMonitoringRuns(
  db: PrismaClient,
  options: { now?: Date; batchSize?: number } = {},
): Promise<{ created: number; skippedInvalidExecutor: number }> {
  const now = options.now ?? new Date();
  const batchSize = Math.min(Math.max(options.batchSize ?? 100, 1), 500);

  let created = 0;
  let skippedInvalidExecutor = 0;
  let cursorId: string | undefined;

  while (true) {
    const candidates = await db.monitoringAssignment.findMany({
      where: {
        status: 'ACTIVE',
        id: cursorId ? { gt: cursorId } : undefined,
        check: {
          enabled: true,
          target: { status: 'ACTIVE' },
        },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: batchSize,
    });

    if (candidates.length === 0) break;

    for (const candidate of candidates) {
      const result = await db.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT 1 AS locked
          FROM (
            SELECT pg_advisory_xact_lock(
              hashtext('sp-fast-monitoring-scheduler'),
              hashtext(${candidate.id})
            )
          ) AS lock_result
        `;

        const assignment = await tx.monitoringAssignment.findUnique({
          where: { id: candidate.id },
          select: {
            id: true,
            orgId: true,
            status: true,
            deviceId: true,
            probeNodeId: true,
            privateProbeNodeId: true,
            device: {
              select: {
                status: true,
                product: { select: { slug: true, isActive: true } },
              },
            },
            probeNode: { select: { status: true } },
            privateProbeNode: {
              select: { orgId: true, status: true, revokedAt: true },
            },
            check: {
              select: {
                enabled: true,
                intervalSeconds: true,
                target: { select: { status: true } },
              },
            },
          },
        });

        if (
          !assignment ||
          assignment.status !== 'ACTIVE' ||
          !assignment.check.enabled ||
          assignment.check.target.status !== 'ACTIVE'
        ) {
          return 'skipped' as const;
        }

        if (EXECUTOR_COUNT(assignment) !== 1) {
          return 'invalid-executor' as const;
        }

        if (
          assignment.deviceId &&
          (assignment.device?.status !== 'ACTIVE' ||
            assignment.device.product.slug !== 'sp-fast' ||
            !assignment.device.product.isActive)
        ) {
          return 'invalid-executor' as const;
        }

        if (
          assignment.probeNodeId &&
          assignment.probeNode?.status !== 'ACTIVE'
        ) {
          return 'invalid-executor' as const;
        }

        if (
          assignment.privateProbeNodeId &&
          (assignment.privateProbeNode?.status !== 'ACTIVE' ||
            assignment.privateProbeNode.revokedAt !== null ||
            assignment.privateProbeNode.orgId !== assignment.orgId)
        ) {
          return 'invalid-executor' as const;
        }

        const latest = await tx.monitoringRun.findFirst({
          where: {
            assignmentId: assignment.id,
            orgId: assignment.orgId,
          },
          orderBy: { scheduledAt: 'desc' },
          select: { scheduledAt: true },
        });

        const dueAt = latest
          ? new Date(
              latest.scheduledAt.getTime() +
                assignment.check.intervalSeconds * 1000,
            )
          : now;

        if (dueAt > now) return 'not-due' as const;

        await tx.monitoringRun.create({
          data: {
            orgId: assignment.orgId,
            assignmentId: assignment.id,
            status: 'QUEUED',
            scheduledAt: dueAt,
          },
        });

        return 'created' as const;
      });

      if (result === 'created') created += 1;
      if (result === 'invalid-executor') skippedInvalidExecutor += 1;
    }

    const lastCandidate = candidates[candidates.length - 1];
    if (!lastCandidate) break;
    cursorId = lastCandidate.id;

    if (candidates.length < batchSize) break;
  }

  return { created, skippedInvalidExecutor };
}

