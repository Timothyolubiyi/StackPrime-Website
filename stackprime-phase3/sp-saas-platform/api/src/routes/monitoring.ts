import { renderSpFastMonitoringReport } from '../lib/sp-fast-monitoring-report.js';
import { DOWNLOAD_TTL_SECONDS, createDownloadUrl, storeArtifactBytes } from '../lib/artifacts.js';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../lib/db.js';
import { audit } from '../lib/audit.js';
import { activeEntitlementWhere } from '../lib/entitlements.js';
import { httpError } from '../lib/errors.js';
import { requirePermission } from '../plugins/authenticate.js';

const targetSchema = z.object({
  name: z.string().trim().min(2).max(100),
  type: z.enum(['WEBSITE', 'HOST', 'IP_ADDRESS', 'SERVICE']),
  address: z.string().trim().min(1).max(2048),
}).strict();

const checkSchema = z.object({
  protocol: z.enum(['HTTP', 'HTTPS', 'TCP', 'ICMP', 'DNS']),
  intervalSeconds: z.number().int().min(15).max(86400).default(60),
  timeoutMs: z.number().int().min(500).max(120000).default(5000),
}).strict();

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

export default async function monitoringRoutes(app: FastifyInstance) {
  // List monitoring targets belonging only to the authenticated organisation.
  app.get('/monitoring/targets', {
    preHandler: requirePermission('monitoring:read'),
    config: limit(60),
  }, async (req) => {
    const orgId = await requireFastEntitlement(req.auth!.user);

    const targets = await prisma.monitoringTarget.findMany({
      where: { orgId },
      include: {
        checks: {
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return { targets };
  });

  // Create an organisation-owned monitoring target.
  app.post('/monitoring/targets', {
    preHandler: requirePermission('monitoring:manage'),
    config: limit(20),
  }, async (req, reply) => {
    const parsed = targetSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'VALIDATION_ERROR', 'Invalid monitoring target details.');
    }

    const user = req.auth!.user;
    const orgId = await requireFastEntitlement(user);

    const target = await prisma.monitoringTarget.create({
      data: {
        orgId,
        name: parsed.data.name,
        type: parsed.data.type,
        address: parsed.data.address,
      },
    });

    await audit(req, {
      action: 'monitoring.target.created',
      actorId: user.id,
      orgId,
      targetType: 'MonitoringTarget',
      targetId: target.id,
    });

    return reply.code(201).send({ target });
  });

  // Create a monitoring check only against a target owned by this organisation.
  app.post<{ Params: { targetId: string } }>('/monitoring/targets/:targetId/checks', {
    preHandler: requirePermission('monitoring:manage'),
    config: limit(30),
  }, async (req, reply) => {
    const parsed = checkSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'VALIDATION_ERROR', 'Invalid monitoring check configuration.');
    }

    const user = req.auth!.user;
    const orgId = await requireFastEntitlement(user);

    const target = await prisma.monitoringTarget.findFirst({
      where: {
        id: req.params.targetId,
        orgId,
      },
      select: { id: true },
    });

    if (!target) {
      throw httpError(404, 'MONITORING_TARGET_NOT_FOUND', 'Monitoring target not found.');
    }

    const check = await prisma.monitoringCheck.create({
      data: {
        orgId,
        targetId: target.id,
        protocol: parsed.data.protocol,
        intervalSeconds: parsed.data.intervalSeconds,
        timeoutMs: parsed.data.timeoutMs,
      },
    });

    await audit(req, {
      action: 'monitoring.check.created',
      actorId: user.id,
      orgId,
      targetType: 'MonitoringCheck',
      targetId: check.id,
      meta: { targetId: target.id, protocol: check.protocol },
    });

    return reply.code(201).send({ check });
  });


  // Generate a persisted, organisation-scoped SLA PDF from measured availability samples.
  app.post('/monitoring/sla/reports', {
    preHandler: requirePermission('monitoring:read'),
    config: limit(5),
  }, async (req, reply) => {
    const parsed = z.object({
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
      targetId: z.string().min(1).max(60).optional(),
      targetAvailability: z.coerce.number().min(0).max(100).default(99.9),
    }).strict().safeParse(req.body);
    if (!parsed.success) throw httpError(400, 'VALIDATION_ERROR', 'Invalid SLA report filters.');

    const user = req.auth!.user;
    const orgId = await requireFastEntitlement(user);
    const now = new Date();
    const from = parsed.data.from ?? new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const to = parsed.data.to ?? now;
    if (from >= to) throw httpError(400, 'INVALID_DATE_RANGE', 'SLA report start must be earlier than end.');

    const [organisation, targets] = await Promise.all([
      prisma.org.findUnique({ where: { id: orgId }, select: { name: true } }),
      prisma.monitoringTarget.findMany({
        where: { orgId, ...(parsed.data.targetId ? { id: parsed.data.targetId } : {}) },
        select: { id: true, name: true, address: true, status: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    const events = await Promise.all(targets.map(async (target) => {
      const aggregate = await prisma.monitoringMeasurement.aggregate({
        where: { orgId, targetId: target.id, observedAt: { gte: from, lte: to }, availabilityPct: { not: null } },
        _avg: { availabilityPct: true },
        _count: { _all: true },
      });
      const availability = aggregate._avg.availabilityPct;
      const samples = aggregate._count._all;
      const state = samples === 0 ? 'NO_DATA' : availability! >= parsed.data.targetAvailability ? 'MEETING_TARGET' : 'BELOW_TARGET';
      return {
        id: target.id,
        eventType: 'MONITORING_RUN' as const,
        title: target.name + ' SLA availability assessment',
        status: state,
        occurredAt: to,
        targetName: target.name,
        address: target.address,
        availabilityPct: availability,
        error: samples === 0 ? 'No availability samples recorded in this reporting period.' : undefined,
        details: { targetAvailability: parsed.data.targetAvailability, sampleCount: samples, targetStatus: target.status },
      };
    }));

    const pdf = await renderSpFastMonitoringReport({
      organisationName: organisation?.name ?? 'Organisation',
      reportTitle: 'SP Fast Enterprise SLA Report',
      reportType: 'SLA_REPORT',
      generatedAt: now,
      periodStart: from,
      periodEnd: to,
      events,
    });
    const reportId = randomUUID();
    const filename = 'SP-Fast-SLA-Report-' + from.toISOString().slice(0, 10) + '-' + to.toISOString().slice(0, 10) + '.pdf';
    const storageKey = 'sp-fast/reports/' + orgId + '/' + reportId + '.pdf';
    await storeArtifactBytes(storageKey, 'application/pdf', pdf);
    const report = await prisma.monitoringReport.create({
      data: {
        id: reportId,
        orgId,
        createdById: user.id,
        reportType: 'SLA_REPORT',
        title: 'SP Fast Enterprise SLA Report',
        filename,
        storageKey,
        contentType: 'application/pdf',
        sizeBytes: BigInt(pdf.length),
        filters: { from: from.toISOString(), to: to.toISOString(), targetId: parsed.data.targetId ?? null, targetAvailability: parsed.data.targetAvailability },
        eventIds: events.map((event) => event.id),
      },
    });
    const url = await createDownloadUrl({ id: report.id, storageKey: report.storageKey, filename: report.filename });
    await audit(req, {
      action: 'monitoring.sla_report.generated',
      actorId: user.id,
      orgId,
      targetType: 'MonitoringReport',
      targetId: report.id,
      meta: { from: from.toISOString(), to: to.toISOString(), targetCount: targets.length, targetAvailability: parsed.data.targetAvailability },
    });
    return reply.code(201).send({
      report: { id: report.id, title: report.title, filename: report.filename, sizeBytes: Number(report.sizeBytes), eventCount: events.length },
      download: { url, expiresInSeconds: DOWNLOAD_TTL_SECONDS },
    });
  });

  // Generate an organisation-scoped PDF snapshot of monitoring runs and incidents.
  app.post('/monitoring/reports', {
    preHandler: requirePermission('monitoring:read'),
    config: limit(5),
  }, async (req, reply) => {
    const input = z.object({
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
      targetId: z.string().min(1).max(60).optional(),
    }).strict().safeParse(req.body);

    if (!input.success) {
      throw httpError(400, 'VALIDATION_ERROR', 'Invalid monitoring report filters.');
    }

    const user = req.auth!.user;
    const orgId = await requireFastEntitlement(user);
    const now = new Date();
    const from = input.data.from ?? new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const to = input.data.to ?? now;

    if (from >= to) {
      throw httpError(400, 'INVALID_DATE_RANGE', 'Report start must be earlier than report end.');
    }

    if (input.data.targetId) {
      const target = await prisma.monitoringTarget.findFirst({
        where: { id: input.data.targetId, orgId },
        select: { id: true },
      });
      if (!target) {
        throw httpError(404, 'MONITORING_TARGET_NOT_FOUND', 'Monitoring target not found.');
      }
    }

    const [organisation, measurements] = await Promise.all([
      prisma.org.findUnique({
        where: { id: orgId },
        select: { name: true },
      }),
      prisma.monitoringMeasurement.findMany({
        where: {
          orgId,
          observedAt: { gte: from, lte: to },
          ...(input.data.targetId ? { targetId: input.data.targetId } : {}),
        },
        include: {
          run: {
            include: {
              assignment: {
                include: {
                  check: {
                    include: { target: true },
                  },
                },
              },
            },
          },
        },
        orderBy: { observedAt: 'asc' },
        take: 5001,
      }),
    ]);

    if (measurements.length > 5000) {
      throw httpError(
        413,
        'REPORT_TOO_LARGE',
        'More than 5,000 events match this report. Narrow the date range or select a target.',
      );
    }

    const runs = await prisma.monitoringRun.findMany({
      where: {
        orgId,
        measurements: { none: {} },
        ...(input.data.targetId
          ? { assignment: { check: { targetId: input.data.targetId } } }
          : {}),
        OR: [
          { completedAt: { gte: from, lte: to } },
          { completedAt: null, startedAt: { gte: from, lte: to } },
          { completedAt: null, startedAt: null, claimedAt: { gte: from, lte: to } },
          { completedAt: null, startedAt: null, claimedAt: null, scheduledAt: { gte: from, lte: to } },
        ],
      },
      include: {
        assignment: {
          include: {
            check: {
              include: { target: true },
            },
          },
        },
      },
      orderBy: { scheduledAt: 'asc' },
      take: 5001 - measurements.length,
    });

    if (measurements.length + runs.length > 5000) {
      throw httpError(
        413,
        'REPORT_TOO_LARGE',
        'More than 5,000 events match this report. Narrow the date range or select a target.',
      );
    }

    const incidents = await prisma.alertIncident.findMany({
      where: {
        orgId,
        openedAt: { gte: from, lte: to },
        ...(input.data.targetId ? { targetId: input.data.targetId } : {}),
      },
      include: { target: true },
      orderBy: { openedAt: 'asc' },
      take: 5001 - measurements.length - runs.length,
    });
    const measurementEvents = measurements.map((measurement) => {
      const target = measurement.run.assignment.check.target;

      return {
        id: measurement.id,
        eventType: 'MONITORING_RUN' as const,
        title: `${target.name} monitoring result`,
        status: measurement.run.status,
        occurredAt: measurement.observedAt,
        targetName: target.name,
        address: target.address,
        protocol: measurement.run.assignment.check.protocol,
        regionCode: measurement.regionCode,
        latencyMs: measurement.latencyMs,
        jitterMs: measurement.jitterMs,
        packetLossPct: measurement.packetLossPct,
        availabilityPct: measurement.availabilityPct,
        downloadMbps: measurement.downloadMbps,
        uploadMbps: measurement.uploadMbps,
        error: measurement.errorCode ?? measurement.run.error,
        details: measurement.metadata,
      };
    });

    const runEvents = runs
      .map((run) => {
        const target = run.assignment.check.target;
        const occurredAt =
          run.completedAt ?? run.startedAt ?? run.claimedAt ?? run.scheduledAt;

        return {
          id: run.id,
          eventType: 'MONITORING_RUN' as const,
          title: `${target.name} monitoring run`,
          status: run.status,
          occurredAt,
          targetName: target.name,
          address: target.address,
          protocol: run.assignment.check.protocol,
          error: run.error,
        };
      })
      .filter((event) => event.occurredAt >= from && event.occurredAt <= to);

    const events = [...measurementEvents, ...runEvents];
    const incidentEvents = incidents.map((incident) => ({
      id: incident.id,
      eventType: 'ALERT_INCIDENT' as const,
      title: `${incident.target.name} alert incident`,
      status: incident.status,
      occurredAt: incident.openedAt,
      targetName: incident.target.name,
      address: incident.target.address,
      details: incident.details,
    }));

    const allEvents = [...events, ...incidentEvents]
      .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());

    if (runs.length > 5000 || incidents.length > 5000 || allEvents.length > 5000) {
      throw httpError(
        413,
        'REPORT_TOO_LARGE',
        'More than 5,000 events match this report. Narrow the date range or select a target.',
      );
    }

    const pdf = await renderSpFastMonitoringReport({
      organisationName: organisation?.name ?? 'Organisation',
      reportTitle: 'SP Fast Enterprise Monitoring Events',
      reportType: 'MONITORING_EVENTS',
      generatedAt: now,
      periodStart: from,
      periodEnd: to,
      events: allEvents,
    });

    const reportId = randomUUID();
    const filename = `SP-Fast-Monitoring-Events-${from.toISOString().slice(0, 10)}-${to.toISOString().slice(0, 10)}.pdf`;
    const storageKey = `sp-fast/reports/${orgId}/${reportId}.pdf`;

    await storeArtifactBytes(storageKey, 'application/pdf', pdf);

    const report = await prisma.monitoringReport.create({
      data: {
        id: reportId,
        orgId,
        createdById: user.id,
        reportType: 'MONITORING_EVENTS',
        title: 'SP Fast Enterprise Monitoring Events',
        filename,
        storageKey,
        contentType: 'application/pdf',
        sizeBytes: BigInt(pdf.length),
        filters: {
          from: from.toISOString(),
          to: to.toISOString(),
          targetId: input.data.targetId ?? null,
        },
        eventIds: allEvents.map((event) => event.id),
      },
    });

    const url = await createDownloadUrl({
      id: report.id,
      storageKey: report.storageKey,
      filename: report.filename,
    });

    await audit(req, {
      action: 'monitoring.report.generated',
      actorId: user.id,
      orgId,
      targetType: 'MonitoringReport',
      targetId: report.id,
      meta: {
        eventCount: allEvents.length,
        from: from.toISOString(),
        to: to.toISOString(),
        targetId: input.data.targetId ?? null,
      },
    });

    return reply.code(201).send({
      report: {
        id: report.id,
        title: report.title,
        filename: report.filename,
        sizeBytes: Number(report.sizeBytes),
        eventCount: allEvents.length,
      },
      download: {
        url,
        expiresInSeconds: DOWNLOAD_TTL_SECONDS,
      },
    });
  });}