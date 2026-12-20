import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/lib/db.js';
import { redis } from '../src/lib/redis.js';
import {
  addMember,
  call,
  createOrg,
  createUser,
  grant,
  type TestUser,
} from './helpers.js';

let app: FastifyInstance;
let fastProductId: string;
let fastPlanId: string;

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

  fastProductId = product.id;

  let plan = await prisma.plan.findFirst({ where: { productId: fastProductId } });

  if (!plan) {
    plan = await prisma.plan.create({
      data: {
        productId: fastProductId,
        code: 'enterprise',
        name: 'Enterprise',
        billingModel: 'SUBSCRIPTION',
        interval: 'MONTH',
        endpointLimit: 100,
      },
    });
  }

  fastPlanId = plan.id;

  if (!product.isActive) {
    await prisma.product.update({
      where: { id: fastProductId },
      data: { isActive: true },
    });
  }
});

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
  redis.disconnect();
});

async function setup(withEntitlement = true) {
  const { owner, orgId } = await createOrg(app, `Speed Test ${randomUUID()}`);
  const operator = await createUser(app);
  await addMember(app, owner, operator, ['IT_ADMIN']);

  if (withEntitlement) {
    await grant({ orgId }, fastProductId, fastPlanId);
  }

  return { owner, operator, orgId };
}

async function startSession(user: TestUser) {
  const response = await call(app, user, 'POST', '/v1/speed-tests/start');
  expect(response.statusCode).toBe(201);
  return response.json().token as string;
}

const resultPayload = (token: string) => ({
  token,
  downloadMbps: 125.5,
  uploadMbps: 42.3,
  latencyMs: 18.4,
  jitterMs: 2.1,
});

describe('SP Fast Enterprise immediate speedtest API', () => {
  it('rejects unauthenticated requests', async () => {
    const response = await call(app, null, 'POST', '/v1/speed-tests/start');
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe('UNAUTHENTICATED');
  });

  it('requires an active SP Fast entitlement', async () => {
    const t = await setup(false);
    const response = await call(app, t.operator, 'POST', '/v1/speed-tests/start');

    expect(response.statusCode).toBe(403);
    expect(response.json().code).toBe('SP_FAST_NOT_ENTITLED');
  });

  it('creates a session and accepts authenticated ping requests', async () => {
    const t = await setup();
    const response = await call(app, t.operator, 'POST', '/v1/speed-tests/start');

    expect(response.statusCode).toBe(201);
    expect(response.json().expiresInSeconds).toBe(180);
    expect(response.json().downloadBytes).toBe(10 * 1024 * 1024);
    expect(response.json().uploadBytes).toBe(5 * 1024 * 1024);

    const ping = await call(
      app, t.operator, 'GET',
      `/v1/speed-tests/ping?token=${response.json().token}`,
    );

    expect(ping.statusCode).toBe(200);
    expect(ping.json().status).toBe('ok');
    expect(ping.json().observedAt).toBeTruthy();
  });

  it('rejects a session belonging to another user without consuming it', async () => {
    const first = await setup();
    const second = await setup();
    const token = await startSession(first.operator);

    const denied = await call(
      app, second.operator, 'POST', '/v1/speed-tests/submit',
      resultPayload(token),
    );

    expect(denied.statusCode).toBe(403);
    expect(denied.json().code).toBe('SPEEDTEST_SESSION_FORBIDDEN');

    const ping = await call(
      app, first.operator, 'GET',
      `/v1/speed-tests/ping?token=${token}`,
    );

    expect(ping.statusCode).toBe(200);
  });

  it('validates upload payloads and accepts valid uploads', async () => {
    const t = await setup();
    const token = await startSession(t.operator);

    const invalid = await call(
      app, t.operator, 'POST', '/v1/speed-tests/upload',
      { token, payload: '' },
    );
    expect(invalid.statusCode).toBe(400);

    const valid = await call(
      app, t.operator, 'POST', '/v1/speed-tests/upload',
      { token, payload: 'a'.repeat(1024) },
    );

    expect(valid.statusCode).toBe(200);
    expect(valid.json()).toEqual({ status: 'received', bytes: 1024 });
  });

  it('returns the download payload with no-cache headers', async () => {
    const t = await setup();
    const token = await startSession(t.operator);

    const response = await call(
      app, t.operator, 'GET',
      `/v1/speed-tests/download?token=${token}`,
    );

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/octet-stream');
    expect(response.headers['content-length']).toBe(String(10 * 1024 * 1024));
    expect(response.headers['cache-control']).toContain('no-store');
  });

  it('saves a result and rejects replayed submissions', async () => {
    const t = await setup();
    const token = await startSession(t.operator);

    const submitted = await call(
      app, t.operator, 'POST', '/v1/speed-tests/submit',
      resultPayload(token),
    );

    expect(submitted.statusCode).toBe(201);
    expect(submitted.json().result.downloadMbps).toBe(125.5);
    expect(submitted.json().result.uploadMbps).toBe(42.3);

    const replay = await call(
      app, t.operator, 'POST', '/v1/speed-tests/submit',
      resultPayload(token),
    );

    expect(replay.statusCode).toBe(401);
    expect(replay.json().code).toBe('SPEEDTEST_SESSION_EXPIRED');

    const operatorRecord = await prisma.user.findUniqueOrThrow({
      where: { email: t.operator.email },
      select: { id: true },
    });
    const saved = await prisma.spFastSpeedTest.findFirst({
      where: { orgId: t.orgId, userId: operatorRecord.id },
    });

    expect(saved).toBeTruthy();
  });
});
