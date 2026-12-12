import type { PrismaClient } from '@prisma/client';

export const MONITORING_MAX_ATTEMPTS = 3;

/**
 * Recover abandoned work. Runs with a live lease are never touched. A run is
 * retried only while its attempt budget remains; exhausted runs become terminal.
 * updateMany makes each transition atomic across concurrent API instances.
 */
export async function recoverExpiredMonitoringRuns(
  db: PrismaClient,
  options: { now?: Date; maxAttempts?: number; take?: number } = {},
): Promise<{ requeued: number; timedOut: number }> {
  const now = options.now ?? new Date();
  const maxAttempts = Math.min(Math.max(options.maxAttempts ?? MONITORING_MAX_ATTEMPTS, 1), 10);
  const take = Math.min(Math.max(options.take ?? 500, 1), 2000);

  const expired = await db.monitoringRun.findMany({
    where: {
      status: { in: ['CLAIMED', 'RUNNING'] },
      leaseExpiresAt: { lte: now },
    },
    select: { id: true },
    orderBy: { leaseExpiresAt: 'asc' },
    take,
  });
  if (expired.length === 0) return { requeued: 0, timedOut: 0 };
  const ids = expired.map((run) => run.id);

  const timedOut = await db.monitoringRun.updateMany({
    where: { id: { in: ids }, status: { in: ['CLAIMED', 'RUNNING'] }, leaseExpiresAt: { lte: now }, attempts: { gte: maxAttempts } },
    data: {
      status: 'TIMED_OUT',
      completedAt: now,
      leaseExpiresAt: null,
      error: 'Monitoring lease expired; maximum execution attempts reached.',
    },
  });

  const requeued = await db.monitoringRun.updateMany({
    where: { id: { in: ids }, status: { in: ['CLAIMED', 'RUNNING'] }, leaseExpiresAt: { lte: now }, attempts: { lt: maxAttempts } },
    data: {
      status: 'QUEUED',
      scheduledAt: now,
      claimedAt: null,
      startedAt: null,
      leaseExpiresAt: null,
      error: 'Monitoring lease expired; run returned to the queue for retry.',
    },
  });

  return { requeued: requeued.count, timedOut: timedOut.count };
}
