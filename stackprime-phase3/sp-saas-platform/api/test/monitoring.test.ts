import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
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
  const { owner, orgId } = await createOrg(app, `Monitoring Test ${Date.now()}`);
  const itAdmin = await createUser(app);
  await addMember(app, owner, itAdmin, ['IT_ADMIN']);

  const standard = await createUser(app);
  await addMember(app, owner, standard, ['STANDARD_USER']);

  const auditor = await createUser(app);
  await addMember(app, owner, auditor, ['AUDITOR']);

  const entitlement = withEntitlement
    ? await grant({ orgId }, fastProductId, fastPlanId)
    : null;

  return { owner, itAdmin, standard, auditor, orgId, entitlement };
}

const targetPayload = {
  name: 'Public Website',
  type: 'WEBSITE',
  address: 'https://example.com',
};

const checkPayload = {
  protocol: 'HTTPS',
  intervalSeconds: 60,
  timeoutMs: 5000,
};

describe('SP Fast monitoring pilot API', () => {
  it('rejects unauthenticated monitoring requests', async () => {
    const response = await call(app, null, 'GET', '/v1/monitoring/targets');
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe('UNAUTHENTICATED');
  });

  it('requires an active SP Fast entitlement', async () => {
    const t = await setup(false);

    const list = await call(app, t.itAdmin, 'GET', '/v1/monitoring/targets');
    expect(list.statusCode).toBe(403);
    expect(list.json().code).toBe('SP_FAST_NOT_ENTITLED');

    const create = await call(app, t.itAdmin,
      'POST',
      '/v1/monitoring/targets',
      targetPayload,
    );
    expect(create.statusCode).toBe(403);
    expect(create.json().code).toBe('SP_FAST_NOT_ENTITLED');
  });

  it('creates an organisation-owned target and monitoring check', async () => {
    const t = await setup();

    const created = await call(app, t.itAdmin,
      'POST',
      '/v1/monitoring/targets',
      targetPayload,
    );

    expect(created.statusCode).toBe(201);
    expect(created.json().target).toMatchObject({
      orgId: t.orgId,
      name: 'Public Website',
      type: 'WEBSITE',
      address: 'https://example.com',
      status: 'ACTIVE',
    });

    const targetId = created.json().target.id as string;

    const check = await call(app, t.itAdmin,
      'POST',
      `/v1/monitoring/targets/${targetId}/checks`,
      checkPayload,
    );

    expect(check.statusCode).toBe(201);
    expect(check.json().check).toMatchObject({
      orgId: t.orgId,
      targetId,
      protocol: 'HTTPS',
      intervalSeconds: 60,
      timeoutMs: 5000,
      enabled: true,
    });

    const listed = await call(app, t.itAdmin, 'GET', '/v1/monitoring/targets');
    expect(listed.statusCode).toBe(200);
    expect(listed.json().targets).toHaveLength(1);
    expect(listed.json().targets[0].checks).toHaveLength(1);
  });

  it('allows read-only roles to list targets but prevents them creating targets', async () => {
    const t = await setup();

    const created = await call(app, t.itAdmin,
      'POST',
      '/v1/monitoring/targets',
      targetPayload,
    );
    expect(created.statusCode).toBe(201);

    for (const reader of [t.standard, t.auditor]) {
      const list = await call(app, reader, 'GET', '/v1/monitoring/targets');
      expect(list.statusCode).toBe(200);
      expect(list.json().targets).toHaveLength(1);

      const denied = await call(app, reader,
        'POST',
        '/v1/monitoring/targets',
        { ...targetPayload, name: 'Unauthorised Target' },
      );
      expect(denied.statusCode).toBe(403);
    }
  });

  it('prevents one organisation accessing another organisation target', async () => {
    const first = await setup();
    const second = await setup();

    const created = await call(
      app,
      first.itAdmin,
      'POST',
      '/v1/monitoring/targets',
      targetPayload,
    );
    expect(created.statusCode).toBe(201);

    const targetId = created.json().target.id as string;

    const secondList = await call(
      app,
      second.itAdmin,
      'GET',
      '/v1/monitoring/targets',
    );
    expect(secondList.statusCode).toBe(200);
    expect(secondList.json().targets).toHaveLength(0);

    const crossOrgCheck = await call(
      app,
      second.itAdmin,
      'POST',
      `/v1/monitoring/targets/${targetId}/checks`,
      checkPayload,
    );
    expect(crossOrgCheck.statusCode).toBe(404);
    expect(crossOrgCheck.json().code).toBe('MONITORING_TARGET_NOT_FOUND');
  });

  it('rejects malformed target and check configurations', async () => {
    const t = await setup();

    const badTarget = await call(app, t.itAdmin,
      'POST',
      '/v1/monitoring/targets',
      { ...targetPayload, type: 'INVALID' },
    );
    expect(badTarget.statusCode).toBe(400);
    expect(badTarget.json().code).toBe('VALIDATION_ERROR');

    const created = await call(app, t.itAdmin,
      'POST',
      '/v1/monitoring/targets',
      targetPayload,
    );
    expect(created.statusCode).toBe(201);

    const badCheck = await call(app, t.itAdmin,
      'POST',
      `/v1/monitoring/targets/${created.json().target.id}/checks`,
      { ...checkPayload, intervalSeconds: 1 },
    );
    expect(badCheck.statusCode).toBe(400);
    expect(badCheck.json().code).toBe('VALIDATION_ERROR');
  });

  it('filters multi-target PDF reports by target and date and persists included event IDs', async () => {
    const t = await setup();
    const now = new Date();
    const from = new Date(now.getTime() - 60_000);
    const to = new Date(now.getTime() + 60_000);
    const outsideDate = new Date(now.getTime() - 48 * 60 * 60 * 1000);

    const createTarget = async (name: string) => {
      const response = await call(app, t.itAdmin, 'POST', '/v1/monitoring/targets', {
        ...targetPayload,
        name,
      });
      expect(response.statusCode).toBe(201);

      const targetId = response.json().target.id as string;
      const check = await call(
        app,
        t.itAdmin,
        'POST',
        `/v1/monitoring/targets/${targetId}/checks`,
        checkPayload,
      );
      expect(check.statusCode).toBe(201);

      return { targetId, checkId: check.json().check.id as string };
    };

    const targetA = await createTarget('Report Target A');
    const targetB = await createTarget('Report Target B');

    const device = await prisma.device.create({
      data: {
        orgId: t.orgId,
        productId: fastProductId,
        platform: 'WINDOWS',
        arch: 'X64',
        hostname: 'monitoring-report-multi-target-agent',
        agentVersion: '0.2.0',
        secretHash: 'monitoring-report-multi-target-secret',
      },
    });

    const createAssignment = (checkId: string) =>
      prisma.monitoringAssignment.create({
        data: { orgId: t.orgId, checkId, deviceId: device.id },
      });

    const assignmentA = await createAssignment(targetA.checkId);
    const assignmentB = await createAssignment(targetB.checkId);

    const createMeasuredEvent = async (
      assignmentId: string,
      targetId: string,
      observedAt: Date,
    ) => {
      const run = await prisma.monitoringRun.create({
        data: {
          orgId: t.orgId,
          assignmentId,
          status: 'SUCCEEDED',
          scheduledAt: observedAt,
          startedAt: observedAt,
          completedAt: observedAt,
        },
      });

      const measurement = await prisma.monitoringMeasurement.create({
        data: {
          orgId: t.orgId,
          targetId,
          runId: run.id,
          sourceType: 'AGENT',
          sourceId: device.id,
          regionCode: 'LAG',
          observedAt,
          latencyMs: 42.5,
          jitterMs: 3.2,
          packetLossPct: 0,
          availabilityPct: 100,
          metadata: { testFixture: true },
        },
      });

      return measurement.id;
    };

    const targetAMeasurementId = await createMeasuredEvent(
      assignmentA.id,
      targetA.targetId,
      now,
    );

    const targetBMeasurementId = await createMeasuredEvent(
      assignmentB.id,
      targetB.targetId,
      now,
    );

    const outsideDateMeasurementId = await createMeasuredEvent(
      assignmentA.id,
      targetA.targetId,
      outsideDate,
    );

    const unmeasuredRun = await prisma.monitoringRun.create({
      data: {
        orgId: t.orgId,
        assignmentId: assignmentA.id,
        status: 'FAILED',
        scheduledAt: now,
        startedAt: now,
        completedAt: now,
        error: 'Synthetic monitoring failure for report test',
      },
    });

    const policy = await prisma.alertPolicy.create({
      data: {
        orgId: t.orgId,
        targetId: targetA.targetId,
        metric: 'LATENCY_MS',
        operator: 'GT',
        threshold: 100,
      },
    });

    const incident = await prisma.alertIncident.create({
      data: {
        orgId: t.orgId,
        policyId: policy.id,
        targetId: targetA.targetId,
        status: 'OPEN',
        openedAt: now,
        details: { testFixture: true, reason: 'Latency threshold exceeded' },
      },
    });

    const generated = await call(app, t.itAdmin, 'POST', '/v1/monitoring/reports', {
      from: from.toISOString(),
      to: to.toISOString(),
      targetId: targetA.targetId,
    });

    expect(generated.statusCode).toBe(201);
    expect(generated.json().report).toMatchObject({
      title: 'SP Fast Enterprise Monitoring Events',
      eventCount: 3,
    });
    expect(generated.json().report.sizeBytes).toBeGreaterThan(0);

    const savedReport = await prisma.monitoringReport.findUnique({
      where: { id: generated.json().report.id },
    });

    expect(savedReport).not.toBeNull();
    expect(savedReport?.filters).toMatchObject({
      from: from.toISOString(),
      to: to.toISOString(),
      targetId: targetA.targetId,
    });
    expect(savedReport?.eventIds).toEqual(
      expect.arrayContaining([
        targetAMeasurementId,
        unmeasuredRun.id,
        incident.id,
      ]),
    );
    expect(savedReport?.eventIds).not.toContain(targetBMeasurementId);
    expect(savedReport?.eventIds).not.toContain(outsideDateMeasurementId);
    expect(savedReport?.eventIds).toHaveLength(3);
  });  it('rejects PDF reports exceeding the 5000-event limit', async () => {
    const t = await setup();

    const target = await call(app, t.itAdmin, 'POST', '/v1/monitoring/targets', targetPayload);
    expect(target.statusCode).toBe(201);
    const targetId = target.json().target.id as string;

    const policy = await prisma.alertPolicy.create({
      data: {
        orgId: t.orgId,
        targetId,
        metric: 'LATENCY_MS',
        operator: 'GT',
        threshold: 100,
      },
    });

    const now = new Date();

    const inserted = await prisma.alertIncident.createMany({
      data: Array.from({ length: 5001 }, (_, index) => ({
        orgId: t.orgId,
        policyId: policy.id,
        targetId,
        status: 'OPEN',
        openedAt: new Date(now.getTime() + index),
        details: { testFixture: true },
      })),
    });

    expect(inserted.count).toBe(5001);

    const generated = await call(app, t.itAdmin, 'POST', '/v1/monitoring/reports', {
      from: new Date(now.getTime() - 1000).toISOString(),
      to: new Date(now.getTime() + 10_000).toISOString(),
      targetId,
    });

    expect(generated.statusCode).toBe(413);
    expect(generated.json().code).toBe('REPORT_TOO_LARGE');
  });
  it('generates an organisation-scoped PDF report and issues a working signed download link', async () => {
    const t = await setup();

    const target = await call(app, t.itAdmin, 'POST', '/v1/monitoring/targets', targetPayload);
    expect(target.statusCode).toBe(201);

    const from = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const to = new Date(Date.now() + 60 * 1000);

    const generated = await call(app, t.itAdmin, 'POST', '/v1/monitoring/reports', {
      from: from.toISOString(),
      to: to.toISOString(),
    });

    expect(generated.statusCode).toBe(201);
    expect(generated.json().report).toMatchObject({
      title: 'SP Fast Enterprise Monitoring Events',
      eventCount: 0,
    });
    expect(generated.json().report.sizeBytes).toBeGreaterThan(0);
    expect(generated.json().download.expiresInSeconds).toBe(300);

    const report = await prisma.monitoringReport.findUnique({
      where: { id: generated.json().report.id },
    });

    expect(report).not.toBeNull();
    expect(report!.orgId).toBe(t.orgId);
    expect(report!.createdById).toBe((await prisma.user.findUniqueOrThrow({
      where: { email: t.itAdmin.email },
    })).id);
    expect(report!.contentType).toBe('application/pdf');

    const downloadPath = new URL(generated.json().download.url).pathname;
    const downloaded = await call(app, null, 'GET', downloadPath);

    expect(downloaded.statusCode).toBe(200);
    expect(downloaded.headers['content-type']).toContain('application/pdf');
    expect(downloaded.headers['content-disposition']).toContain(report!.filename);
    expect(downloaded.headers['x-accel-redirect']).toBe(`/_artifacts/${report!.storageKey}`);

    const other = await setup();
    const crossOrg = await call(app, other.itAdmin, 'POST', '/v1/monitoring/reports', {
      from: from.toISOString(),
      to: to.toISOString(),
      targetId: target.json().target.id,
    });

    expect(crossOrg.statusCode).toBe(404);
    expect(crossOrg.json().code).toBe('MONITORING_TARGET_NOT_FOUND');
  });
  it('returns organisation-scoped measurement history with filters', async () => {
    const t = await setup();
    const other = await setup();

    const target = await call(app, t.itAdmin, 'POST', '/v1/monitoring/targets', targetPayload);
    expect(target.statusCode).toBe(201);
    const targetId = target.json().target.id as string;

    const check = await call(
      app, t.itAdmin, 'POST',
      `/v1/monitoring/targets/${targetId}/checks`,
      checkPayload,
    );
    expect(check.statusCode).toBe(201);

    const device = await prisma.device.create({
      data: {
        orgId: t.orgId,
        productId: fastProductId,
        platform: 'WINDOWS',
        arch: 'X64',
        hostname: `history-agent-${Date.now()}`,
        agentVersion: '0.2.0',
        secretHash: `history-secret-${Date.now()}`,
      },
    });

    const assignment = await prisma.monitoringAssignment.create({
      data: {
        orgId: t.orgId,
        checkId: check.json().check.id,
        deviceId: device.id,
      },
    });

    const observedAt = new Date();

    const run = await prisma.monitoringRun.create({
      data: {
        orgId: t.orgId,
        assignmentId: assignment.id,
        status: 'SUCCEEDED',
        scheduledAt: observedAt,
        startedAt: observedAt,
        completedAt: observedAt,
      },
    });

    await prisma.monitoringMeasurement.create({
      data: {
        orgId: t.orgId,
        targetId,
        runId: run.id,
        sourceType: 'AGENT',
        sourceId: device.id,
        regionCode: 'LAG',
        observedAt,
        latencyMs: 42.5,
        jitterMs: 3.2,
        packetLossPct: 0,
        availabilityPct: 100,
        metadata: { testFixture: true },
      },
    });

    const history = await call(
      app, t.itAdmin, 'GET',
      `/v1/monitoring/measurements?targetId=${targetId}&sourceType=AGENT&regionCode=LAG&take=10`,
    );

    expect(history.statusCode).toBe(200);
    expect(history.json().measurements).toHaveLength(1);
    expect(history.json().measurements[0]).toMatchObject({
      target: { id: targetId },
      sourceType: 'AGENT',
      regionCode: 'LAG',
      latencyMs: 42.5,
    });

    const isolated = await call(
      app, other.itAdmin, 'GET',
      `/v1/monitoring/measurements?targetId=${targetId}`,
    );

    expect(isolated.statusCode).toBe(200);
    expect(isolated.json().measurements).toHaveLength(0);

    const invalidRange = await call(
      app, t.itAdmin, 'GET',
      `/v1/monitoring/measurements?from=${encodeURIComponent(new Date(Date.now() + 60000).toISOString())}&to=${encodeURIComponent(new Date().toISOString())}`,
    );

    expect(invalidRange.statusCode).toBe(400);
    expect(invalidRange.json().code).toBe('INVALID_DATE_RANGE');
  });

  it('lists organisation-scoped reports with refreshed signed download URLs', async () => {
    const t = await setup();
    const other = await setup();

    const generated = await call(
      app, t.itAdmin, 'POST', '/v1/monitoring/reports', {},
    );
    expect(generated.statusCode).toBe(201);

    const history = await call(app, t.itAdmin, 'GET', '/v1/monitoring/reports');

    expect(history.statusCode).toBe(200);
    expect(history.json().reports).toHaveLength(1);
    expect(history.json().reports[0]).toMatchObject({
      id: generated.json().report.id,
      filename: generated.json().report.filename,
      contentType: 'application/pdf',
      eventCount: 0,
    });
    expect(history.json().reports[0].download.url).toContain('/');

    const isolated = await call(app, other.itAdmin, 'GET', '/v1/monitoring/reports');
    expect(isolated.statusCode).toBe(200);
    expect(isolated.json().reports).toHaveLength(0);
  });

  it('enforces alert policy permissions, tenant isolation and incident transitions', async () => {
    const t = await setup();
    const other = await setup();

    const target = await call(app, t.itAdmin, 'POST', '/v1/monitoring/targets', targetPayload);
    expect(target.statusCode).toBe(201);
    const targetId = target.json().target.id as string;

    const payload = {
      targetId,
      metric: 'LATENCY_MS',
      operator: 'GT',
      threshold: 150,
      durationSeconds: 60,
    };

    const denied = await call(
      app, t.standard, 'POST', '/v1/monitoring/alerts/policies', payload,
    );
    expect(denied.statusCode).toBe(403);

    const created = await call(
      app, t.itAdmin, 'POST', '/v1/monitoring/alerts/policies', payload,
    );
    expect(created.statusCode).toBe(201);
    expect(created.json().policy).toMatchObject({
      orgId: t.orgId,
      targetId,
      metric: 'LATENCY_MS',
      operator: 'GT',
      threshold: 150,
      durationSeconds: 60,
      enabled: true,
    });

    const policyId = created.json().policy.id as string;

    const listed = await call(app, t.itAdmin, 'GET', '/v1/monitoring/alerts/policies');
    expect(listed.statusCode).toBe(200);
    expect(listed.json().policies).toHaveLength(1);
    expect(listed.json().policies[0]._count.incidents).toBe(0);

    const disabled = await call(
      app, t.itAdmin, 'PATCH',
      `/v1/monitoring/alerts/policies/${policyId}`,
      { enabled: false },
    );
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json().policy.enabled).toBe(false);

    const crossOrgPolicy = await call(
      app, other.itAdmin, 'PATCH',
      `/v1/monitoring/alerts/policies/${policyId}`,
      { enabled: true },
    );
    expect(crossOrgPolicy.statusCode).toBe(404);
    expect(crossOrgPolicy.json().code).toBe('ALERT_POLICY_NOT_FOUND');

    const incident = await prisma.alertIncident.create({
      data: {
        orgId: t.orgId,
        policyId,
        targetId,
        status: 'OPEN',
        openedAt: new Date(),
        details: { testFixture: true },
      },
    });

    const readOnly = await call(
      app, t.standard, 'POST',
      `/v1/monitoring/incidents/${incident.id}/acknowledge`,
    );
    expect(readOnly.statusCode).toBe(403);

    const incidentList = await call(
      app, t.itAdmin, 'GET', '/v1/monitoring/incidents?status=OPEN',
    );
    expect(incidentList.statusCode).toBe(200);
    expect(incidentList.json().incidents).toHaveLength(1);
    expect(incidentList.json().incidents[0].target.id).toBe(targetId);

    const acknowledged = await call(
      app, t.itAdmin, 'POST',
      `/v1/monitoring/incidents/${incident.id}/acknowledge`,
    );
    expect(acknowledged.statusCode).toBe(200);
    expect(acknowledged.json().incident.status).toBe('ACKNOWLEDGED');
    expect(acknowledged.json().incident.acknowledgedAt).not.toBeNull();

    const resolved = await call(
      app, t.itAdmin, 'POST',
      `/v1/monitoring/incidents/${incident.id}/resolve`,
    );
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json().incident.status).toBe('RESOLVED');
    expect(resolved.json().incident.resolvedAt).not.toBeNull();

    const repeatedResolve = await call(
      app, t.itAdmin, 'POST',
      `/v1/monitoring/incidents/${incident.id}/resolve`,
    );
    expect(repeatedResolve.statusCode).toBe(409);
    expect(repeatedResolve.json().code).toBe('INVALID_INCIDENT_TRANSITION');

    const crossOrgIncident = await call(
      app, other.itAdmin, 'POST',
      `/v1/monitoring/incidents/${incident.id}/resolve`,
    );
    expect(crossOrgIncident.statusCode).toBe(404);
    expect(crossOrgIncident.json().code).toBe('ALERT_INCIDENT_NOT_FOUND');
  });

  it('separates shared regional probes from organisation-owned private probes', async () => {
    const t = await setup();
    const other = await setup();

    const suffix = Date.now().toString();
    const region = await prisma.probeRegion.create({
      data: {
        code: `TST${suffix}`,
        name: `Monitoring Test Region ${suffix}`,
        isActive: true,
      },
    });

    const sharedProbe = await prisma.probeNode.create({
      data: {
        regionId: region.id,
        name: `Shared Test Probe ${suffix}`,
        credentialHash: `shared-probe-secret-${suffix}`,
        status: 'ACTIVE',
        lastSeenAt: new Date(),
      },
    });

    const privateProbe = await prisma.privateProbeNode.create({
      data: {
        orgId: t.orgId,
        name: `Private Test Probe ${suffix}`,
        hostname: `private-${suffix}`,
        platform: 'WINDOWS',
        arch: 'X64',
        agentVersion: '0.2.0',
        credentialHash: `private-probe-secret-${suffix}`,
        status: 'ACTIVE',
        lastSeenAt: new Date(),
      },
    });

    const ownView = await call(app, t.itAdmin, 'GET', '/v1/monitoring/probes');
    expect(ownView.statusCode).toBe(200);
    expect(ownView.json().sharedRegionalProbes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: sharedProbe.id,
          region: { code: region.code, name: region.name, isActive: true },
        }),
      ]),
    );
    expect(ownView.json().privateProbes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: privateProbe.id,
          hostname: privateProbe.hostname,
          platform: 'WINDOWS',
          arch: 'X64',
        }),
      ]),
    );

    const privateJson = JSON.stringify(ownView.json().privateProbes);
    const sharedJson = JSON.stringify(ownView.json().sharedRegionalProbes);
    expect(privateJson).not.toContain(privateProbe.credentialHash);
    expect(sharedJson).not.toContain(sharedProbe.credentialHash);

    const otherView = await call(app, other.itAdmin, 'GET', '/v1/monitoring/probes');
    expect(otherView.statusCode).toBe(200);
    expect(otherView.json().privateProbes).toHaveLength(0);
    expect(otherView.json().sharedRegionalProbes).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: sharedProbe.id })]),
    );
  });

  it('manages organisation-scoped assignments and private probe credentials', async () => {
    const t = await setup();
    const targetResponse = await call(app, t.itAdmin, 'POST', '/v1/monitoring/targets', targetPayload);
    const targetId = targetResponse.json().target.id as string;
    const checkResponse = await call(app, t.itAdmin, 'POST', `/v1/monitoring/targets/${targetId}/checks`, checkPayload);
    const checkId = checkResponse.json().check.id as string;

    const device = await prisma.device.create({
      data: {
        orgId: t.orgId, productId: fastProductId, platform: 'WINDOWS', arch: 'X64',
        hostname: `assignment-${Date.now()}`, agentVersion: '0.2.0', secretHash: `assignment-hash-${Date.now()}`, status: 'ACTIVE',
      },
    });
    const created = await call(app, t.itAdmin, 'POST', '/v1/monitoring/assignments', { checkId, deviceId: device.id });
    expect(created.statusCode).toBe(201);
    expect(created.json().assignment).toMatchObject({ orgId: t.orgId, checkId, deviceId: device.id, status: 'ACTIVE' });

    const assignmentId = created.json().assignment.id as string;
    const paused = await call(app, t.itAdmin, 'PATCH', `/v1/monitoring/assignments/${assignmentId}`, { status: 'PAUSED' });
    expect(paused.statusCode).toBe(200);
    expect(paused.json().assignment.status).toBe('PAUSED');

    const crossOrg = await setup();
    const hidden = await call(app, crossOrg.itAdmin, 'PATCH', `/v1/monitoring/assignments/${assignmentId}`, { status: 'ACTIVE' });
    expect(hidden.statusCode).toBe(404);

    const invalid = await call(app, t.itAdmin, 'POST', '/v1/monitoring/assignments', { checkId, deviceId: device.id, probeNodeId: 'not-allowed' });
    expect(invalid.statusCode).toBe(400);

    const enrolled = await call(app, t.itAdmin, 'POST', '/v1/monitoring/private-probes/enrol', {
      name: 'Private office probe', hostname: 'office-probe-01', platform: 'WINDOWS', arch: 'X64', agentVersion: '0.2.0',
    });
    expect(enrolled.statusCode).toBe(201);
    expect(enrolled.json().credential).toMatch(/^PrivateProbe /);
    expect(enrolled.json().credentialShownOnce).toBe(true);
    const probeId = enrolled.json().probe.id as string;
    const stored = await prisma.privateProbeNode.findUniqueOrThrow({ where: { id: probeId } });
    expect(stored.credentialHash).not.toContain(enrolled.json().credential.split('.')[1]);

    const revoked = await call(app, t.itAdmin, 'POST', `/v1/monitoring/private-probes/${probeId}/revoke`);
    expect(revoked.statusCode).toBe(200);
    const revokedProbe = await prisma.privateProbeNode.findUniqueOrThrow({ where: { id: probeId } });
    expect(revokedProbe.status).toBe('DISABLED');
    expect(revokedProbe.revokedAt).not.toBeNull();
  });


  it('returns organisation-scoped audit history and measured SLA compliance', async () => {
    const t = await setup();
    const other = await setup();
    const created = await call(app, t.itAdmin, 'POST', '/v1/monitoring/targets', targetPayload);
    expect(created.statusCode).toBe(201);
    const targetId = created.json().target.id as string;
    const check = await call(app, t.itAdmin, 'POST', '/v1/monitoring/targets/' + targetId + '/checks', checkPayload);
    expect(check.statusCode).toBe(201);
    const device = await prisma.device.create({
      data: {
        orgId: t.orgId,
        productId: fastProductId,
        platform: 'WINDOWS',
        arch: 'X64',
        hostname: 'sla-audit-test-agent-' + Date.now(),
        agentVersion: '0.3.0',
        secretHash: 'sla-audit-test-secret-' + Date.now(),
        status: 'ACTIVE',
      },
    });
    const assignment = await prisma.monitoringAssignment.create({
      data: { orgId: t.orgId, checkId: check.json().check.id, deviceId: device.id },
    });
    const observedAt = new Date();
    const run = await prisma.monitoringRun.create({
      data: { orgId: t.orgId, assignmentId: assignment.id, status: 'SUCCEEDED', scheduledAt: observedAt, startedAt: observedAt, completedAt: observedAt },
    });
    await prisma.monitoringMeasurement.create({
      data: {
        orgId: t.orgId,
        targetId,
        runId: run.id,
        sourceType: 'AGENT',
        sourceId: device.id,
        observedAt,
        availabilityPct: 99.5,
        latencyMs: 48,
      },
    });

    const sla = await call(app, t.itAdmin, 'GET', '/v1/monitoring/sla?targetAvailability=99.9');
    expect(sla.statusCode).toBe(200);
    expect(sla.json().summary).toMatchObject({ targetCount: 1, measuredCount: 1, belowTarget: 1, noData: 0 });
    expect(sla.json().targets[0]).toMatchObject({
      target: { id: targetId },
      measuredAvailability: 99.5,
      sampleCount: 1,
      status: 'BELOW_TARGET',
    });

    const ownAudit = await call(app, t.owner, 'GET', '/v1/monitoring/audit-logs?take=100');
    expect(ownAudit.statusCode).toBe(200);
    expect(ownAudit.json().auditLogs).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'monitoring.target.created', targetId }),
    ]));
    const otherAudit = await call(app, other.owner, 'GET', '/v1/monitoring/audit-logs?take=100');
    expect(otherAudit.statusCode).toBe(200);
    expect(otherAudit.json().auditLogs).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ targetId }),
    ]));
  });

});
