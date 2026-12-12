import type { Prisma, PrismaClient } from '@prisma/client';

type MetricKey = 'latencyMs' | 'jitterMs' | 'packetLossPct' | 'availabilityPct' | 'downloadMbps' | 'uploadMbps';
const metricField: Record<string, MetricKey> = {
  LATENCY_MS: 'latencyMs',
  JITTER_MS: 'jitterMs',
  PACKET_LOSS_PCT: 'packetLossPct',
  AVAILABILITY_PCT: 'availabilityPct',
  DOWNLOAD_MBPS: 'downloadMbps',
  UPLOAD_MBPS: 'uploadMbps',
};

function matches(value: number, operator: string, threshold: number): boolean {
  switch (operator) {
    case 'GT': return value > threshold;
    case 'GTE': return value >= threshold;
    case 'LT': return value < threshold;
    case 'LTE': return value <= threshold;
    case 'EQ': return value === threshold;
    default: return false;
  }
}

/** Evaluate enabled policies for one newly persisted measurement. */
export async function evaluateMonitoringAlerts(
  db: PrismaClient,
  input: { orgId: string; targetId: string; measurementId: string; now?: Date },
): Promise<{ opened: number; resolved: number }> {
  const now = input.now ?? new Date();
  const policies = await db.alertPolicy.findMany({
    where: {
      orgId: input.orgId,
      enabled: true,
      OR: [{ targetId: input.targetId }, { targetId: null }],
    },
    select: { id: true, targetId: true, metric: true, operator: true, threshold: true, durationSeconds: true },
  });

  let opened = 0;
  let resolved = 0;
  for (const policy of policies) {
    const field = metricField[policy.metric];
    if (!field) continue;
    const cutoff = new Date(now.getTime() - policy.durationSeconds * 1000);
    const measurements = await db.monitoringMeasurement.findMany({
      where: {
        orgId: input.orgId,
        targetId: input.targetId,
        observedAt: policy.durationSeconds > 0
          ? { gte: new Date(cutoff.getTime() - 24 * 60 * 60 * 1000), lte: now }
          : { lte: now },
        ...(policy.durationSeconds === 0 ? { id: input.measurementId } : {}),
      },
      orderBy: { observedAt: 'asc' },
      take: 500,
      select: { id: true, observedAt: true, latencyMs: true, jitterMs: true, packetLossPct: true, availabilityPct: true, downloadMbps: true, uploadMbps: true },
    });

    const usable = measurements.filter((m) => typeof m[field] === 'number');
    const latest = usable[usable.length - 1];
    const beforeWindow = usable.filter((m) => m.observedAt <= cutoff).slice(-1);
    const inWindow = usable.filter((m) => m.observedAt > cutoff);
    const durationSatisfied = policy.durationSeconds === 0 || (
      beforeWindow.length === 1 &&
      latest !== undefined &&
      latest.observedAt.getTime() >= cutoff.getTime() &&
      [...beforeWindow, ...inWindow].every((m) => matches(m[field] as number, policy.operator, policy.threshold))
    );
    const violated = Boolean(
      latest &&
      latest.id === input.measurementId &&
      latest.observedAt.getTime() >= now.getTime() - 2 * 60 * 1000 &&
      matches(latest[field] as number, policy.operator, policy.threshold) &&
      durationSatisfied
    );

    const transition = await db.$transaction(async (tx) => {
      // Serialise policy/target transitions to avoid duplicate active incidents.
      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(hashtext('sp-fast-alert'), hashtext(${`${policy.id}:${input.targetId}`}))
      `;
      const active = await tx.alertIncident.findFirst({
        where: { orgId: input.orgId, policyId: policy.id, targetId: input.targetId, status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
        select: { id: true },
      });
      if (violated && !active) {
        await tx.alertIncident.create({
          data: {
            orgId: input.orgId,
            policyId: policy.id,
            targetId: input.targetId,
            status: 'OPEN',
            openedAt: now,
            details: {
              metric: policy.metric,
              operator: policy.operator,
              threshold: policy.threshold,
              observedValue: latest?.[field] ?? null,
              measurementId: input.measurementId,
            } as Prisma.InputJsonValue,
          },
        });
        return 'opened' as const;
      }
      if (!violated && active) {
        await tx.alertIncident.update({
          where: { id: active.id },
          data: { status: 'RESOLVED', resolvedAt: now },
        });
        return 'resolved' as const;
      }
      return 'unchanged' as const;
    });
    if (transition === 'opened') opened += 1;
    if (transition === 'resolved') resolved += 1;
  }
  return { opened, resolved };
}
