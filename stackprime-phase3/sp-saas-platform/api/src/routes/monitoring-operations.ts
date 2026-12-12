import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../lib/db.js';
import { audit } from '../lib/audit.js';
import { activeEntitlementWhere } from '../lib/entitlements.js';
import { createDownloadUrl, DOWNLOAD_TTL_SECONDS } from '../lib/artifacts.js';
import { httpError } from '../lib/errors.js';
import { requirePermission } from '../plugins/authenticate.js';
import { randomToken, sha256 } from '../lib/crypto.js';

const limit = (max: number) => ({
  rateLimit: { max, timeWindow: '1 minute' },
});

async function requireFastEntitlement(user: { id: string; orgId: string | null }) {
  if (!user.orgId) {
    throw httpError(403, 'ORG_REQUIRED', 'An organisation is required for SP Fast monitoring.');
  }

  const product = await prisma.product.findFirst({
    where: { slug: 'sp-fast', isActive: true },
    select: { id: true },
  });

  if (!product) {
    throw httpError(403, 'SP_FAST_UNAVAILABLE', 'SP Fast Enterprise is not currently available.');
  }

  const entitlement = await prisma.entitlement.findFirst({
    where: activeEntitlementWhere(user, product.id),
    select: { id: true },
  });

  if (!entitlement) {
    throw httpError(403, 'SP_FAST_NOT_ENTITLED', 'Your organisation does not have an active SP Fast Enterprise entitlement.');
  }

  return user.orgId;
}

const historyQuery = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  targetId: z.string().min(1).max(60).optional(),
  sourceType: z.enum(['AGENT', 'REGIONAL_PROBE', 'PRIVATE_PROBE']).optional(),
  regionCode: z.string().trim().min(1).max(30).optional(),
  take: z.coerce.number().int().min(1).max(200).default(100),
}).strict();

const policySchema = z.object({
  targetId: z.string().min(1).max(60).nullable().optional(),
  metric: z.enum([
    'LATENCY_MS',
    'JITTER_MS',
    'PACKET_LOSS_PCT',
    'AVAILABILITY_PCT',
    'DOWNLOAD_MBPS',
    'UPLOAD_MBPS',
  ]),
  operator: z.enum(['GT', 'GTE', 'LT', 'LTE', 'EQ']),
  threshold: z.number().finite(),
  durationSeconds: z.number().int().min(0).max(86400).default(0),
}).strict();

const incidentQuery = z.object({
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']).optional(),
  targetId: z.string().min(1).max(60).optional(),
  take: z.coerce.number().int().min(1).max(200).default(100),
}).strict();

export default async function monitoringOperationsRoutes(app: FastifyInstance) {
  // Measurement history is always restricted to the authenticated organisation.
  app.get('/monitoring/measurements', {
    preHandler: requirePermission('monitoring:read'),
    config: limit(60),
  }, async (req) => {
    const orgId = await requireFastEntitlement(req.auth!.user);
    const parsed = historyQuery.safeParse(req.query);

    if (!parsed.success) {
      throw httpError(400, 'VALIDATION_ERROR', 'Invalid measurement history filters.');
    }

    const { from, to, targetId, sourceType, regionCode, take } = parsed.data;
    if (from && to && from >= to) {
      throw httpError(400, 'INVALID_DATE_RANGE', 'Start must be earlier than end.');
    }

    const measurements = await prisma.monitoringMeasurement.findMany({
      where: {
        orgId,
        ...(targetId ? { targetId } : {}),
        ...(sourceType ? { sourceType } : {}),
        ...(regionCode ? { regionCode } : {}),
        observedAt: {
          ...(from ? { gte: from } : {}),
          ...(to ? { lte: to } : {}),
        },
      },
      include: {
        target: { select: { id: true, name: true, type: true, address: true } },
        run: { select: { id: true, status: true, error: true, completedAt: true } },
      },
      orderBy: { observedAt: 'desc' },
      take,
    });

    return { measurements };
  });

  // List reports and issue a fresh, short-lived signed URL for each report.
  app.get('/monitoring/reports', {
    preHandler: requirePermission('monitoring:read'),
    config: limit(30),
  }, async (req) => {
    const orgId = await requireFastEntitlement(req.auth!.user);

    const reports = await prisma.monitoringReport.findMany({
      where: { orgId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    const items = await Promise.all(reports.map(async (report) => ({
      id: report.id,
      title: report.title,
      filename: report.filename,
      contentType: report.contentType,
      sizeBytes: Number(report.sizeBytes),
      filters: report.filters,
      eventCount: report.eventIds.length,
      createdAt: report.createdAt,
      download: {
        url: await createDownloadUrl({
          id: report.id,
          storageKey: report.storageKey,
          filename: report.filename,
        }),
        expiresInSeconds: DOWNLOAD_TTL_SECONDS,
      },
    })));

    return { reports: items };
  });

  app.get('/monitoring/alerts/policies', {
    preHandler: requirePermission('monitoring:read'),
    config: limit(60),
  }, async (req) => {
    const orgId = await requireFastEntitlement(req.auth!.user);

    const policies = await prisma.alertPolicy.findMany({
      where: { orgId },
      include: {
        target: { select: { id: true, name: true, address: true } },
        _count: { select: { incidents: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return { policies };
  });

  app.post('/monitoring/alerts/policies', {
    preHandler: requirePermission('monitoring:manage'),
    config: limit(20),
  }, async (req, reply) => {
    const parsed = policySchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'VALIDATION_ERROR', 'Invalid alert policy configuration.');
    }

    const user = req.auth!.user;
    const orgId = await requireFastEntitlement(user);

    if (parsed.data.targetId) {
      const target = await prisma.monitoringTarget.findFirst({
        where: { id: parsed.data.targetId, orgId },
        select: { id: true },
      });
      if (!target) {
        throw httpError(404, 'MONITORING_TARGET_NOT_FOUND', 'Monitoring target not found.');
      }
    }

    const policy = await prisma.alertPolicy.create({
      data: {
        orgId,
        targetId: parsed.data.targetId ?? null,
        metric: parsed.data.metric,
        operator: parsed.data.operator,
        threshold: parsed.data.threshold,
        durationSeconds: parsed.data.durationSeconds,
      },
    });

    await audit(req, {
      action: 'monitoring.alert_policy.created',
      actorId: user.id,
      orgId,
      targetType: 'AlertPolicy',
      targetId: policy.id,
    });

    return reply.code(201).send({ policy });
  });

  app.patch<{ Params: { policyId: string } }>('/monitoring/alerts/policies/:policyId', {
    preHandler: requirePermission('monitoring:manage'),
    config: limit(30),
  }, async (req) => {
    const parsed = z.object({ enabled: z.boolean() }).strict().safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'VALIDATION_ERROR', 'Specify whether the alert policy is enabled.');
    }

    const user = req.auth!.user;
    const orgId = await requireFastEntitlement(user);

    const existing = await prisma.alertPolicy.findFirst({
      where: { id: req.params.policyId, orgId },
      select: { id: true },
    });
    if (!existing) {
      throw httpError(404, 'ALERT_POLICY_NOT_FOUND', 'Alert policy not found.');
    }

    const policy = await prisma.alertPolicy.update({
      where: { id: existing.id },
      data: { enabled: parsed.data.enabled },
    });

    await audit(req, {
      action: parsed.data.enabled
        ? 'monitoring.alert_policy.enabled'
        : 'monitoring.alert_policy.disabled',
      actorId: user.id,
      orgId,
      targetType: 'AlertPolicy',
      targetId: policy.id,
    });

    return { policy };
  });

  app.get('/monitoring/incidents', {
    preHandler: requirePermission('monitoring:read'),
    config: limit(60),
  }, async (req) => {
    const orgId = await requireFastEntitlement(req.auth!.user);
    const parsed = incidentQuery.safeParse(req.query);

    if (!parsed.success) {
      throw httpError(400, 'VALIDATION_ERROR', 'Invalid incident filters.');
    }

    const incidents = await prisma.alertIncident.findMany({
      where: {
        orgId,
        ...(parsed.data.status ? { status: parsed.data.status } : {}),
        ...(parsed.data.targetId ? { targetId: parsed.data.targetId } : {}),
      },
      include: {
        target: { select: { id: true, name: true, address: true } },
        policy: {
          select: {
            id: true,
            metric: true,
            operator: true,
            threshold: true,
            durationSeconds: true,
          },
        },
      },
      orderBy: { openedAt: 'desc' },
      take: parsed.data.take,
    });

    return { incidents };
  });

  app.post<{ Params: { incidentId: string } }>('/monitoring/incidents/:incidentId/acknowledge', {
    preHandler: requirePermission('monitoring:manage'),
    config: limit(30),
  }, async (req) => {
    const user = req.auth!.user;
    const orgId = await requireFastEntitlement(user);
    const now = new Date();

    const changed = await prisma.alertIncident.updateMany({
      where: {
        id: req.params.incidentId,
        orgId,
        status: 'OPEN',
      },
      data: {
        status: 'ACKNOWLEDGED',
        acknowledgedAt: now,
      },
    });

    if (changed.count === 0) {
      const exists = await prisma.alertIncident.findFirst({
        where: { id: req.params.incidentId, orgId },
        select: { id: true },
      });
      if (!exists) {
        throw httpError(404, 'ALERT_INCIDENT_NOT_FOUND', 'Alert incident not found.');
      }
      throw httpError(409, 'INVALID_INCIDENT_TRANSITION', 'Only open incidents can be acknowledged.');
    }

    const incident = await prisma.alertIncident.findFirst({
      where: { id: req.params.incidentId, orgId },
      include: { target: { select: { id: true, name: true } } },
    });

    await audit(req, {
      action: 'monitoring.incident.acknowledged',
      actorId: user.id,
      orgId,
      targetType: 'AlertIncident',
      targetId: req.params.incidentId,
    });

    return { incident };
  });

  app.post<{ Params: { incidentId: string } }>('/monitoring/incidents/:incidentId/resolve', {
    preHandler: requirePermission('monitoring:manage'),
    config: limit(30),
  }, async (req) => {
    const user = req.auth!.user;
    const orgId = await requireFastEntitlement(user);
    const now = new Date();

    const changed = await prisma.alertIncident.updateMany({
      where: {
        id: req.params.incidentId,
        orgId,
        status: { in: ['OPEN', 'ACKNOWLEDGED'] },
      },
      data: {
        status: 'RESOLVED',
        resolvedAt: now,
      },
    });

    if (changed.count === 0) {
      const exists = await prisma.alertIncident.findFirst({
        where: { id: req.params.incidentId, orgId },
        select: { id: true },
      });
      if (!exists) {
        throw httpError(404, 'ALERT_INCIDENT_NOT_FOUND', 'Alert incident not found.');
      }
      throw httpError(409, 'INVALID_INCIDENT_TRANSITION', 'This incident has already been resolved.');
    }

    const incident = await prisma.alertIncident.findFirst({
      where: { id: req.params.incidentId, orgId },
      include: { target: { select: { id: true, name: true } } },
    });

    await audit(req, {
      action: 'monitoring.incident.resolved',
      actorId: user.id,
      orgId,
      targetType: 'AlertIncident',
      targetId: req.params.incidentId,
    });

    return { incident };
  });

  const assignmentSchema = z.object({
    checkId: z.string().min(1).max(60),
    deviceId: z.string().min(1).max(60).optional(),
    probeNodeId: z.string().min(1).max(60).optional(),
    privateProbeNodeId: z.string().min(1).max(60).optional(),
  }).strict().superRefine((value, ctx) => {
    if ([value.deviceId, value.probeNodeId, value.privateProbeNodeId].filter(Boolean).length !== 1) {
      ctx.addIssue({ code: 'custom', message: 'Exactly one monitoring executor must be selected.' });
    }
  });

  app.get('/monitoring/assignments', {
    preHandler: requirePermission('monitoring:read'),
    config: limit(60),
  }, async (req) => {
    const orgId = await requireFastEntitlement(req.auth!.user);
    const assignments = await prisma.monitoringAssignment.findMany({
      where: { orgId },
      include: {
        check: { include: { target: { select: { id: true, name: true, address: true, status: true } } } },
        device: { select: { id: true, hostname: true, platform: true, status: true } },
        probeNode: { select: { id: true, name: true, status: true, region: { select: { code: true, name: true } } } },
        privateProbeNode: { select: { id: true, name: true, hostname: true, status: true, platform: true, arch: true } },
        _count: { select: { runs: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return { assignments };
  });

  app.post('/monitoring/assignments', {
    preHandler: requirePermission('monitoring:manage'),
    config: limit(30),
  }, async (req, reply) => {
    const parsed = assignmentSchema.safeParse(req.body);
    if (!parsed.success) throw httpError(400, 'VALIDATION_ERROR', 'Select a check and exactly one valid executor.');
    const user = req.auth!.user;
    const orgId = await requireFastEntitlement(user);
    const input = parsed.data;

    const check = await prisma.monitoringCheck.findFirst({
      where: { id: input.checkId, orgId },
      select: { id: true },
    });
    if (!check) throw httpError(404, 'MONITORING_CHECK_NOT_FOUND', 'Monitoring check not found.');

    if (input.deviceId) {
      const device = await prisma.device.findFirst({
        where: { id: input.deviceId, orgId, status: 'ACTIVE', product: { slug: 'sp-fast', isActive: true } },
        select: { id: true },
      });
      if (!device) throw httpError(400, 'INVALID_MONITORING_EXECUTOR', 'The selected SP Fast Agent is not active in this organisation.');
    }
    if (input.probeNodeId) {
      const probe = await prisma.probeNode.findFirst({
        where: { id: input.probeNodeId, status: 'ACTIVE', region: { isActive: true } },
        select: { id: true },
      });
      if (!probe) throw httpError(400, 'INVALID_MONITORING_EXECUTOR', 'The selected shared regional probe is not active.');
    }
    if (input.privateProbeNodeId) {
      const probe = await prisma.privateProbeNode.findFirst({
        where: { id: input.privateProbeNodeId, orgId, status: 'ACTIVE', revokedAt: null },
        select: { id: true },
      });
      if (!probe) throw httpError(400, 'INVALID_MONITORING_EXECUTOR', 'The selected private probe is not active in this organisation.');
    }

    const assignment = await prisma.monitoringAssignment.create({
      data: {
        orgId,
        checkId: input.checkId,
        deviceId: input.deviceId ?? null,
        probeNodeId: input.probeNodeId ?? null,
        privateProbeNodeId: input.privateProbeNodeId ?? null,
      },
    });
    await audit(req, { action: 'monitoring.assignment.created', actorId: user.id, orgId, targetType: 'MonitoringAssignment', targetId: assignment.id });
    return reply.code(201).send({ assignment });
  });

  app.patch<{ Params: { assignmentId: string } }>('/monitoring/assignments/:assignmentId', {
    preHandler: requirePermission('monitoring:manage'),
    config: limit(30),
  }, async (req) => {
    const schema = z.object({
      status: z.enum(['ACTIVE', 'PAUSED']).optional(),
      deviceId: z.string().min(1).max(60).nullable().optional(),
      probeNodeId: z.string().min(1).max(60).nullable().optional(),
      privateProbeNodeId: z.string().min(1).max(60).nullable().optional(),
    }).strict().refine((value) => Object.keys(value).length > 0, 'At least one change is required.');
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) throw httpError(400, 'VALIDATION_ERROR', 'Invalid monitoring assignment update.');
    const user = req.auth!.user;
    const orgId = await requireFastEntitlement(user);
    const existing = await prisma.monitoringAssignment.findFirst({ where: { id: req.params.assignmentId, orgId } });
    if (!existing) throw httpError(404, 'MONITORING_ASSIGNMENT_NOT_FOUND', 'Monitoring assignment not found.');
    const input = parsed.data;
    const executorFields = ['deviceId', 'probeNodeId', 'privateProbeNodeId'] as const;
    const changesExecutor = executorFields.some((key) => input[key] !== undefined);
    const executor = {
      deviceId: input.deviceId !== undefined ? input.deviceId : existing.deviceId,
      probeNodeId: input.probeNodeId !== undefined ? input.probeNodeId : existing.probeNodeId,
      privateProbeNodeId: input.privateProbeNodeId !== undefined ? input.privateProbeNodeId : existing.privateProbeNodeId,
    };
    if (changesExecutor && Object.values(executor).filter(Boolean).length !== 1) {
      throw httpError(400, 'INVALID_MONITORING_EXECUTOR', 'Exactly one monitoring executor must remain assigned.');
    }
    if (changesExecutor && executor.deviceId) {
      const valid = await prisma.device.findFirst({ where: { id: executor.deviceId, orgId, status: 'ACTIVE', product: { slug: 'sp-fast', isActive: true } }, select: { id: true } });
      if (!valid) throw httpError(400, 'INVALID_MONITORING_EXECUTOR', 'The selected SP Fast Agent is not active in this organisation.');
    }
    if (changesExecutor && executor.probeNodeId) {
      const valid = await prisma.probeNode.findFirst({ where: { id: executor.probeNodeId, status: 'ACTIVE', region: { isActive: true } }, select: { id: true } });
      if (!valid) throw httpError(400, 'INVALID_MONITORING_EXECUTOR', 'The selected shared regional probe is not active.');
    }
    if (changesExecutor && executor.privateProbeNodeId) {
      const valid = await prisma.privateProbeNode.findFirst({ where: { id: executor.privateProbeNodeId, orgId, status: 'ACTIVE', revokedAt: null }, select: { id: true } });
      if (!valid) throw httpError(400, 'INVALID_MONITORING_EXECUTOR', 'The selected private probe is not active in this organisation.');
    }
    const assignment = await prisma.monitoringAssignment.update({
      where: { id: existing.id },
      data: {
        ...(input.status ? { status: input.status } : {}),
        ...(changesExecutor ? executor : {}),
      },
    });
    await audit(req, { action: 'monitoring.assignment.updated', actorId: user.id, orgId, targetType: 'MonitoringAssignment', targetId: assignment.id, meta: { status: assignment.status, executorChanged: changesExecutor } });
    return { assignment };
  });

  app.post('/monitoring/private-probes/enrol', {
    preHandler: requirePermission('monitoring:manage'),
    config: limit(10),
  }, async (req, reply) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(100),
      hostname: z.string().trim().min(1).max(255),
      platform: z.enum(['WINDOWS', 'MACOS', 'LINUX_DEB', 'LINUX_RPM', 'LINUX_TAR', 'CONTAINER']),
      arch: z.enum(['X64', 'ARM64', 'UNIVERSAL']),
      agentVersion: z.string().trim().min(1).max(40),
    }).strict();
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) throw httpError(400, 'VALIDATION_ERROR', 'Invalid private probe enrolment details.');
    const user = req.auth!.user;
    const orgId = await requireFastEntitlement(user);
    const credential = randomToken(32);
    const probe = await prisma.privateProbeNode.create({
      data: { ...parsed.data, orgId, credentialHash: sha256(credential), status: 'ACTIVE' },
      select: { id: true, name: true, hostname: true, platform: true, arch: true, agentVersion: true, status: true, createdAt: true },
    });
    await audit(req, { action: 'monitoring.private_probe.enrolled', actorId: user.id, orgId, targetType: 'PrivateProbeNode', targetId: probe.id });
    return reply.code(201).send({ probe, credential: `PrivateProbe ${probe.id}.${credential}`, credentialShownOnce: true });
  });

  app.post<{ Params: { probeId: string } }>('/monitoring/private-probes/:probeId/revoke', {
    preHandler: requirePermission('monitoring:manage'),
    config: limit(20),
  }, async (req) => {
    const user = req.auth!.user;
    const orgId = await requireFastEntitlement(user);
    const changed = await prisma.privateProbeNode.updateMany({
      where: { id: req.params.probeId, orgId, revokedAt: null },
      data: { status: 'DISABLED', revokedAt: new Date() },
    });
    if (!changed.count) throw httpError(404, 'PRIVATE_PROBE_NOT_FOUND', 'Active private probe not found.');
    await audit(req, { action: 'monitoring.private_probe.revoked', actorId: user.id, orgId, targetType: 'PrivateProbeNode', targetId: req.params.probeId });
    return { status: 'REVOKED' };
  });

  // Shared StackPrime regional probes and organisation-owned private probes
  // are deliberately returned as separate collections. Credentials are never exposed.
  app.get('/monitoring/probes', {
    preHandler: requirePermission('monitoring:read'),
    config: limit(30),
  }, async (req) => {
    const orgId = await requireFastEntitlement(req.auth!.user);

    const [shared, privateProbes] = await Promise.all([
      prisma.probeNode.findMany({
        where: { region: { isActive: true } },
        select: {
          id: true,
          name: true,
          status: true,
          lastSeenAt: true,
          createdAt: true,
          region: { select: { code: true, name: true, isActive: true } },
          _count: { select: { assignments: true } },
        },
        orderBy: [{ region: { name: 'asc' } }, { name: 'asc' }],
      }),
      prisma.privateProbeNode.findMany({
        where: { orgId },
        select: {
          id: true,
          name: true,
          hostname: true,
          platform: true,
          arch: true,
          agentVersion: true,
          status: true,
          lastSeenAt: true,
          revokedAt: true,
          createdAt: true,
          _count: { select: { assignments: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return {
      sharedRegionalProbes: shared,
      privateProbes,
    };
  });

  // Organisation-scoped audit history. Audit records are append-only and never expose
  // another organisation's activity or internal credentials.
  app.get('/monitoring/audit-logs', {
    preHandler: requirePermission('audit:read'),
    config: limit(60),
  }, async (req) => {
    const orgId = await requireFastEntitlement(req.auth!.user);
    const parsed = z.object({
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
      action: z.string().trim().min(1).max(120).optional(),
      take: z.coerce.number().int().min(1).max(200).default(100),
    }).strict().safeParse(req.query);
    if (!parsed.success) throw httpError(400, 'VALIDATION_ERROR', 'Invalid audit history filters.');
    const { from, to, action, take } = parsed.data;
    if (from && to && from >= to) throw httpError(400, 'INVALID_DATE_RANGE', 'Audit start must be earlier than end.');

    const rows = await prisma.auditLog.findMany({
      where: {
        orgId,
        at: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) },
        ...(action ? { action: { contains: action, mode: 'insensitive' } } : {}),
      },
      orderBy: { at: 'desc' },
      take,
    });
    return {
      auditLogs: rows.map((row) => ({
        id: row.id.toString(),
        at: row.at,
        actorId: row.actorId,
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId,
        ip: row.ip,
        meta: row.meta,
      })),
    };
  });

  // SLA view is derived only from recorded availability measurements in this organisation.
  // It deliberately reports "no data" rather than treating missing samples as uptime.
  app.get('/monitoring/sla', {
    preHandler: requirePermission('monitoring:read'),
    config: limit(30),
  }, async (req) => {
    const orgId = await requireFastEntitlement(req.auth!.user);
    const parsed = z.object({
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
      targetId: z.string().min(1).max(60).optional(),
      targetAvailability: z.coerce.number().min(0).max(100).default(99.9),
    }).strict().safeParse(req.query);
    if (!parsed.success) throw httpError(400, 'VALIDATION_ERROR', 'Invalid SLA report filters.');

    const now = new Date();
    const from = parsed.data.from ?? new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const to = parsed.data.to ?? now;
    if (from >= to) throw httpError(400, 'INVALID_DATE_RANGE', 'SLA start must be earlier than end.');

    const targets = await prisma.monitoringTarget.findMany({
      where: { orgId, ...(parsed.data.targetId ? { id: parsed.data.targetId } : {}) },
      select: { id: true, name: true, address: true, status: true },
      orderBy: { name: 'asc' },
    });
    const sla = await Promise.all(targets.map(async (target) => {
      const aggregate = await prisma.monitoringMeasurement.aggregate({
        where: { orgId, targetId: target.id, observedAt: { gte: from, lte: to }, availabilityPct: { not: null } },
        _avg: { availabilityPct: true },
        _count: { _all: true },
      });
      const measuredAvailability = aggregate._avg.availabilityPct;
      const sampleCount = aggregate._count._all;
      return {
        target,
        targetAvailability: parsed.data.targetAvailability,
        measuredAvailability,
        sampleCount,
        meetsTarget: measuredAvailability !== null && sampleCount > 0 && measuredAvailability >= parsed.data.targetAvailability,
        status: sampleCount === 0 ? 'NO_DATA' : measuredAvailability! >= parsed.data.targetAvailability ? 'MEETING_TARGET' : 'BELOW_TARGET',
      };
    }));
    return {
      period: { from, to },
      targetAvailability: parsed.data.targetAvailability,
      targets: sla,
      summary: {
        targetCount: sla.length,
        measuredCount: sla.filter((item) => item.sampleCount > 0).length,
        meetingTarget: sla.filter((item) => item.status === 'MEETING_TARGET').length,
        belowTarget: sla.filter((item) => item.status === 'BELOW_TARGET').length,
        noData: sla.filter((item) => item.status === 'NO_DATA').length,
      },
    };
  });

}
