import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/lib/db.js';
import { redis } from '../src/lib/redis.js';
import { addMember, call as rawCall, createOrg, createUser, grant } from './helpers.js';
import { scheduleDueMonitoringRuns } from '../src/services/sp-fast-monitoring-scheduler.js';

let app: Awaited<ReturnType<typeof buildApp>>;
let productId: string;
let planId: string;

const call = (user: any, method: 'GET' | 'POST', url: string, payload?: object, headers?: Record<string, string>) =>
  rawCall(app, user, method, url, payload, headers);

beforeAll(async () => {
  app = await buildApp();
  await app.ready();

  let product = await prisma.product.findUnique({ where: { slug: 'sp-fast' } });
  if (!product) {
    product = await prisma.product.create({
      data: {
        slug: 'sp-fast',
        name: 'SP Fast Enterprise',
        description: 'Enterprise network performance monitoring',
        plans: {
          create: [{
            code: 'enterprise',
            name: 'Enterprise',
            billingModel: 'SUBSCRIPTION',
            interval: 'MONTH',
            endpointLimit: 100,
          }],
        },
      },
    });
  }
  productId = product.id;

  if (!product.isActive) {
    await prisma.product.update({
      where: { id: productId },
      data: { isActive: true },
    });
  }

  let plan = await prisma.plan.findFirst({ where: { productId } });
  if (!plan) {
    plan = await prisma.plan.create({
      data: {
        productId,
        code: 'enterprise',
        name: 'Enterprise',
        billingModel: 'SUBSCRIPTION',
        interval: 'MONTH',
        endpointLimit: 100,
      },
    });
  }
  planId = plan.id;
});

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
  redis.disconnect();
});

describe('SP Fast Agent monitoring execution', () => {
  it('enrols an Agent, claims and renews runs, and records successful and failed measurements', async () => {
    const { owner, orgId } = await createOrg(app, `SP Fast Agent Test ${Date.now()}`);
    const admin = await createUser(app);
    await addMember(app, owner, admin, ['IT_ADMIN']);
    await grant({ orgId }, productId, planId);

    const tokenResponse = await call(admin, 'POST', '/v1/devices/enrol-tokens', {
      productSlug: 'sp-fast',
    });
    expect(tokenResponse.statusCode).toBe(201);

    const enrolResponse = await call(null, 'POST', '/v1/agent/enrol', {
      token: tokenResponse.json().token,
      hostname: 'sp-fast-test-pc',
      platform: 'windows',
      arch: 'x64',
      agentVersion: '0.1.0',
    });
    expect(enrolResponse.statusCode).toBe(201);

    const { deviceId, credential } = enrolResponse.json();

    const target = await prisma.monitoringTarget.create({
      data: {
        orgId,
        name: 'Agent Integration Target',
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

    await prisma.monitoringAssignment.create({
      data: {
        orgId,
        checkId: check.id,
        deviceId,
        status: 'ACTIVE',
      },
    });

    const base = new Date(Date.now() - 120_000);
    await scheduleDueMonitoringRuns(prisma, { now: base });

    const auth = { authorization: `Device ${credential}` };
    const firstClaim = await call(null, 'POST', '/v1/agent/monitoring/claim', undefined, auth);
    expect(firstClaim.statusCode).toBe(200);
    const firstRun = firstClaim.json().run;
    expect(firstRun.status).toBe('CLAIMED');

    const heartbeat = await call(
      null,
      'POST',
      `/v1/agent/monitoring/${firstRun.id}/heartbeat`,
      {},
      auth,
    );
    expect(heartbeat.statusCode).toBe(200);
    expect(heartbeat.json().status).toBe('RUNNING');

    const success = await call(
      null,
      'POST',
      `/v1/agent/monitoring/${firstRun.id}/results`,
      {
        status: 'SUCCEEDED',
        latencyMs: 42,
        availabilityPct: 100,
        observedAt: new Date().toISOString(),
      },
      auth,
    );
    expect(success.statusCode).toBe(200);

    const completedFirst = await prisma.monitoringRun.findUniqueOrThrow({
      where: { id: firstRun.id },
    });
    expect(completedFirst.status).toBe('SUCCEEDED');
    expect(completedFirst.leaseExpiresAt).toBeNull();

    await scheduleDueMonitoringRuns(prisma, {
      now: new Date(base.getTime() + 60_000),
    });

    const secondClaim = await call(null, 'POST', '/v1/agent/monitoring/claim', undefined, auth);
    expect(secondClaim.statusCode).toBe(200);
    const secondRun = secondClaim.json().run;
    expect(secondRun.status).toBe('CLAIMED');

    const failure = await call(
      null,
      'POST',
      `/v1/agent/monitoring/${secondRun.id}/results`,
      {
        status: 'FAILED',
        errorCode: 'TIMEOUT',
        error: 'HTTPS probe timed out',
      },
      auth,
    );
    expect(failure.statusCode).toBe(200);

    const completedSecond = await prisma.monitoringRun.findUniqueOrThrow({
      where: { id: secondRun.id },
    });
    expect(completedSecond.status).toBe('FAILED');

    const measurements = await prisma.monitoringMeasurement.findMany({
      where: { orgId, targetId: target.id },
      orderBy: { observedAt: 'asc' },
    });

    expect(measurements).toHaveLength(2);
    expect(measurements[0]).toMatchObject({
      sourceType: 'AGENT',
      sourceId: deviceId,
      latencyMs: 42,
      availabilityPct: 100,
    });
    expect(measurements[1].errorCode).toBe('TIMEOUT');
  });
});
