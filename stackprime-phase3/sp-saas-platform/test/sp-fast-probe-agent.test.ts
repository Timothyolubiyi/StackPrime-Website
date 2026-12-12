import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/lib/db.js';
import { redis } from '../src/lib/redis.js';
import { randomToken, sha256 } from '../src/lib/crypto.js';
import { call, createOrg, grant } from './helpers.js';

let app: FastifyInstance;
let productId: string;
let planId: string;

beforeAll(async () => {
  app = await buildApp();
  await app.ready();
  let product = await prisma.product.findUnique({ where: { slug: 'sp-fast' } });
  if (!product) {
    product = await prisma.product.create({ data: {
      slug: 'sp-fast', name: 'SP Fast Enterprise', description: 'Network monitoring',
      plans: { create: [{ code: 'enterprise', name: 'Enterprise', billingModel: 'SUBSCRIPTION', interval: 'MONTH', endpointLimit: 100 }] },
    } });
  }
  if (!product.isActive) await prisma.product.update({ where: { id: product.id }, data: { isActive: true } });
  productId = product.id;
  let plan = await prisma.plan.findFirst({ where: { productId } });
  if (!plan) plan = await prisma.plan.create({ data: { productId, code: 'enterprise', name: 'Enterprise', billingModel: 'SUBSCRIPTION', interval: 'MONTH', endpointLimit: 100 } });
  planId = plan.id;
});

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
  redis.disconnect();
});

async function createRun(owner: Awaited<ReturnType<typeof createOrg>>['owner'], orgId: string, executor: { probeNodeId?: string; privateProbeNodeId?: string }) {
  await grant({ orgId }, productId, planId);
  const targetResponse = await call(app, owner, 'POST', '/v1/monitoring/targets', { name: 'Probe test target', type: 'WEBSITE', address: 'https://example.com' });
  expect(targetResponse.statusCode).toBe(201);
  const targetId = targetResponse.json().target.id as string;
  const checkResponse = await call(app, owner, 'POST', `/v1/monitoring/targets/${targetId}/checks`, { protocol: 'HTTPS', intervalSeconds: 60, timeoutMs: 5000 });
  expect(checkResponse.statusCode).toBe(201);
  const checkId = checkResponse.json().check.id as string;
  const assignment = await prisma.monitoringAssignment.create({ data: { orgId, checkId, ...executor } });
  const run = await prisma.monitoringRun.create({ data: { orgId, assignmentId: assignment.id, status: 'QUEUED', scheduledAt: new Date(Date.now() - 1000) } });
  return { run, targetId };
}

describe('SP Fast regional and private probe execution API', () => {
  it('rejects missing and malformed probe credentials', async () => {
    const missing = await app.inject({ method: 'POST', url: '/v1/probe/monitoring/claim' });
    expect(missing.statusCode).toBe(401);
    const malformed = await app.inject({ method: 'POST', url: '/v1/probe/monitoring/claim', headers: { authorization: 'RegionalProbe invalid' } });
    expect(malformed.statusCode).toBe(401);
  });

  it('allows an authenticated regional probe to claim, heartbeat and submit a result', async () => {
    const { owner, orgId } = await createOrg(app, `Regional Probe ${Date.now()}`);
    const region = await prisma.probeRegion.create({ data: { code: `r${Date.now()}`, name: 'Test Region', isActive: true } });
    const secret = randomToken();
    const probe = await prisma.probeNode.create({ data: { regionId: region.id, name: 'Test Regional Probe', credentialHash: sha256(secret), status: 'ACTIVE' } });
    const { run, targetId } = await createRun(owner, orgId, { probeNodeId: probe.id });
    const headers = { authorization: `RegionalProbe ${probe.id}.${secret}` };

    const claim = await app.inject({ method: 'POST', url: '/v1/probe/monitoring/claim', headers });
    expect(claim.statusCode).toBe(200);
    expect(claim.json().run.id).toBe(run.id);
    expect(claim.json().run.assignment.check.target.id).toBe(targetId);

    const heartbeat = await app.inject({ method: 'POST', url: `/v1/probe/monitoring/${run.id}/heartbeat`, headers });
    expect(heartbeat.statusCode).toBe(200);
    expect(heartbeat.json().status).toBe('RUNNING');

    const submitted = await app.inject({ method: 'POST', url: `/v1/probe/monitoring/${run.id}/results`, headers, payload: { status: 'SUCCEEDED', latencyMs: 42, availabilityPct: 100 } });
    expect(submitted.statusCode).toBe(200);
    const measurement = await prisma.monitoringMeasurement.findFirstOrThrow({ where: { runId: run.id } });
    expect(measurement).toMatchObject({ orgId, targetId, sourceType: 'REGIONAL_PROBE', sourceId: probe.id, regionCode: region.code, latencyMs: 42 });
    expect((await prisma.monitoringRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe('SUCCEEDED');
  });

  it('keeps private probe claims organisation-scoped', async () => {
    const first = await createOrg(app, `Private Probe A ${Date.now()}`);
    const second = await createOrg(app, `Private Probe B ${Date.now()}`);
    await grant({ orgId: second.orgId }, productId, planId);
    const secretA = randomToken();
    const probeA = await prisma.privateProbeNode.create({ data: {
      orgId: first.orgId, name: 'Private Test Probe A', hostname: 'internal-probe-a',
      platform: 'LINUX_DEB', arch: 'X64', agentVersion: '0.1.0', credentialHash: sha256(secretA), status: 'ACTIVE',
    } });
    const secretB = randomToken();
    const probeB = await prisma.privateProbeNode.create({ data: {
      orgId: second.orgId, name: 'Private Test Probe B', hostname: 'internal-probe-b',
      platform: 'LINUX_DEB', arch: 'X64', agentVersion: '0.1.0', credentialHash: sha256(secretB), status: 'ACTIVE',
    } });
    const { run } = await createRun(first.owner, first.orgId, { privateProbeNodeId: probeA.id });
    const response = await app.inject({ method: 'POST', url: '/v1/probe/monitoring/claim', headers: { authorization: `PrivateProbe ${probeB.id}.${secretB}` } });
    expect(response.statusCode).toBe(200);
    expect(response.json().run).toBeNull();
    expect((await prisma.monitoringRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe('QUEUED');
  });
});
