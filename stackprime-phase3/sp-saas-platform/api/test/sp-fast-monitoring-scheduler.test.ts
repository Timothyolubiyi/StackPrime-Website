import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/lib/db.js';
import { redis } from '../src/lib/redis.js';
import { createOrg } from './helpers.js';
import { scheduleDueMonitoringRuns } from '../src/services/sp-fast-monitoring-scheduler.js';
import { recoverExpiredMonitoringRuns } from '../src/services/sp-fast-monitoring-recovery.js';

let app: Awaited<ReturnType<typeof buildApp>>;
let fastProductId: string;

beforeAll(async () => {
  app = await buildApp();
  await app.ready();

  let product = await prisma.product.findUnique({
    where: { slug: 'sp-fast' },
  });

  if (!product) {
    product = await prisma.product.create({
      data: {
        slug: 'sp-fast',
        name: 'SP Fast Enterprise',
        description: 'Enterprise network performance monitoring',
      },
    });
  }

  fastProductId = product.id;

  if (!product.isActive) {
    await prisma.product.update({
      where: { id: product.id },
      data: { isActive: true },
    });
  }
});

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
  redis.disconnect();
});

async function createAssignment(executor: 'device' | 'revoked-device' = 'device') {
  const { orgId } = await createOrg(app, `Scheduler Test ${randomUUID()}`);

  const target = await prisma.monitoringTarget.create({
    data: {
      orgId,
      name: 'Scheduler Test Target',
      type: 'WEBSITE',
      address: 'https://example.com',
      status: 'ACTIVE',
    },
  });

  const check = await prisma.monitoringCheck.create({
    data: {
      orgId,
      targetId: target.id,
      protocol: 'HTTPS',
      intervalSeconds: 60,
      timeoutMs: 5000,
      enabled: true,
    },
  });

  const device = await prisma.device.create({
    data: {
      orgId,
      productId: fastProductId,
      platform: 'WINDOWS',
      arch: 'X64',
      hostname: `scheduler-${randomUUID()}`,
      agentVersion: '0.1.0',
      secretHash: randomUUID(),
      status: executor === 'revoked-device' ? 'REVOKED' : 'ACTIVE',
    },
  });

  const assignment = await prisma.monitoringAssignment.create({
    data: {
      orgId,
      checkId: check.id,
      deviceId: device.id,
      status: 'ACTIVE',
    },
  });

  return { orgId, assignmentId: assignment.id };
}

describe('SP Fast monitoring scheduler', () => {
  it('creates the first run immediately for an active assignment', async () => {
    const { orgId, assignmentId } = await createAssignment();
    const now = new Date();

    const result = await scheduleDueMonitoringRuns(prisma, { now });

    expect(result.created).toBeGreaterThanOrEqual(1);

    const runs = await prisma.monitoringRun.findMany({
      where: { orgId, assignmentId },
    });

    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe('QUEUED');
    expect(runs[0].scheduledAt.getTime()).toBe(now.getTime());
  });

  it('respects the configured monitoring interval', async () => {
    const { orgId, assignmentId } = await createAssignment();
    const now = new Date();

    await scheduleDueMonitoringRuns(prisma, { now });

    const beforeInterval = await scheduleDueMonitoringRuns(prisma, {
      now: new Date(now.getTime() + 59_000),
    });

    const runsBeforeInterval = await prisma.monitoringRun.count({
      where: { orgId, assignmentId },
    });
    expect(runsBeforeInterval).toBe(1);

    const atInterval = await scheduleDueMonitoringRuns(prisma, {
      now: new Date(now.getTime() + 60_000),
    });

    

    const runs = await prisma.monitoringRun.findMany({
      where: { orgId, assignmentId },
    });

    expect(runs).toHaveLength(2);
  });

  it('prevents duplicate runs when scheduler invocations overlap', async () => {
    const { orgId, assignmentId } = await createAssignment();
    const now = new Date();

    const results = await Promise.all([
      scheduleDueMonitoringRuns(prisma, { now }),
      scheduleDueMonitoringRuns(prisma, { now }),
    ]);

    const runs = await prisma.monitoringRun.findMany({
      where: { orgId, assignmentId },
    });

    expect(runs).toHaveLength(1);
  });

  it('skips assignments without exactly one valid executor', async () => {
    const { orgId, assignmentId } = await createAssignment('revoked-device');

    const result = await scheduleDueMonitoringRuns(prisma);

    

    const runs = await prisma.monitoringRun.findMany({
      where: { orgId, assignmentId },
    });

    expect(runs).toHaveLength(0);
  });
});






describe('SP Fast monitoring lease recovery', () => {
  it('requeues an expired run while attempts remain', async () => {
    const { orgId, assignmentId } = await createAssignment();
    const now = new Date();
    const run = await prisma.monitoringRun.create({
      data: {
        orgId, assignmentId, status: 'RUNNING', scheduledAt: new Date(now.getTime() - 600_000),
        claimedAt: new Date(now.getTime() - 400_000), startedAt: new Date(now.getTime() - 400_000),
        leaseExpiresAt: new Date(now.getTime() - 1_000), attempts: 1,
      },
    });

    const result = await recoverExpiredMonitoringRuns(prisma, { now });
    const recovered = await prisma.monitoringRun.findUniqueOrThrow({ where: { id: run.id } });

    expect(result.requeued).toBe(1);
    expect(recovered.status).toBe('QUEUED');
    expect(recovered.leaseExpiresAt).toBeNull();
    expect(recovered.attempts).toBe(1);
  });

  it('times out an expired run after the maximum attempts', async () => {
    const { orgId, assignmentId } = await createAssignment();
    const now = new Date();
    const run = await prisma.monitoringRun.create({
      data: {
        orgId, assignmentId, status: 'CLAIMED', scheduledAt: new Date(now.getTime() - 600_000),
        leaseExpiresAt: new Date(now.getTime() - 1_000), attempts: 3,
      },
    });

    const result = await recoverExpiredMonitoringRuns(prisma, { now });
    const recovered = await prisma.monitoringRun.findUniqueOrThrow({ where: { id: run.id } });

    expect(result.timedOut).toBe(1);
    expect(recovered.status).toBe('TIMED_OUT');
    expect(recovered.completedAt).not.toBeNull();
    expect(recovered.leaseExpiresAt).toBeNull();
  });
});
