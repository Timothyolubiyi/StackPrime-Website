import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../lib/db.js';
import { endpointLimitFor } from '../lib/devices.js';
import { authenticateProbe } from '../plugins/authenticateProbe.js';
import { evaluateMonitoringAlerts } from '../services/sp-fast-alert-evaluator.js';

const LEASE_MS = 5 * 60 * 1000;
const resultSchema = z.object({
  status: z.enum(['SUCCEEDED', 'FAILED']),
  latencyMs: z.number().min(0).max(3_600_000).optional(),
  jitterMs: z.number().min(0).max(3_600_000).optional(),
  packetLossPct: z.number().min(0).max(100).optional(),
  availabilityPct: z.number().min(0).max(100).optional(),
  downloadMbps: z.number().min(0).max(10_000_000).optional(),
  uploadMbps: z.number().min(0).max(10_000_000).optional(),
  errorCode: z.string().trim().max(100).optional(),
  error: z.string().trim().max(1000).optional(),
  observedAt: z.string().datetime().optional(),
}).strict();

async function privateProbeHasEntitlement(orgId: string) {
  const product = await prisma.product.findFirst({ where: { slug: 'sp-fast', isActive: true }, select: { id: true } });
  if (!product) return false;
  return (await endpointLimitFor(prisma, orgId, product.id)) !== 'none';
}

export default async function spFastProbeAgentRoutes(app: FastifyInstance) {
  app.post('/probe/monitoring/claim', { preHandler: authenticateProbe }, async (req, reply) => {
    const probe = req.probe!;
    if (probe.kind === 'PRIVATE' && !(await privateProbeHasEntitlement(probe.orgId))) {
      return reply.code(403).send({ code: 'SP_FAST_ENTITLEMENT_REQUIRED' });
    }
    const now = new Date();
    const leaseExpiresAt = new Date(now.getTime() + LEASE_MS);
    const claimed = await prisma.$transaction(async (tx) => {
      const rows = probe.kind === 'REGIONAL'
        ? await tx.$queryRaw<Array<{ id: string }>>`
          WITH candidate AS (
            SELECT r."id" FROM "MonitoringRun" r
            JOIN "MonitoringAssignment" a ON a."id" = r."assignmentId" AND a."orgId" = r."orgId"
            JOIN "MonitoringCheck" c ON c."id" = a."checkId" AND c."orgId" = a."orgId"
            JOIN "MonitoringTarget" t ON t."id" = c."targetId" AND t."orgId" = c."orgId"
            JOIN "ProbeNode" pn ON pn."id" = a."probeNodeId"
            JOIN "ProbeRegion" pr ON pr."id" = pn."regionId"
            WHERE a."probeNodeId" = ${probe.id} AND pn."status" = 'ACTIVE' AND pr."isActive" = TRUE
              AND a."status" = 'ACTIVE' AND c."enabled" = TRUE AND t."status" = 'ACTIVE'
              AND r."status" = 'QUEUED' AND r."scheduledAt" <= ${now}
              AND EXISTS (SELECT 1 FROM "Entitlement" e JOIN "Product" p ON p."id" = e."productId"
                WHERE e."orgId" = r."orgId" AND p."slug" = 'sp-fast' AND p."isActive" = TRUE
                  AND e."status" = 'ACTIVE' AND e."startsAt" <= ${now}
                  AND (e."expiresAt" IS NULL OR e."expiresAt" > ${now}))
            ORDER BY r."scheduledAt", r."id" LIMIT 1 FOR UPDATE OF r SKIP LOCKED
          )
          UPDATE "MonitoringRun" r SET "status" = 'CLAIMED', "claimedAt" = ${now},
            "leaseExpiresAt" = ${leaseExpiresAt}, "attempts" = r."attempts" + 1
          FROM candidate WHERE r."id" = candidate."id" RETURNING r."id"
        `
        : await tx.$queryRaw<Array<{ id: string }>>`
          WITH candidate AS (
            SELECT r."id" FROM "MonitoringRun" r
            JOIN "MonitoringAssignment" a ON a."id" = r."assignmentId" AND a."orgId" = r."orgId"
            JOIN "MonitoringCheck" c ON c."id" = a."checkId" AND c."orgId" = a."orgId"
            JOIN "MonitoringTarget" t ON t."id" = c."targetId" AND t."orgId" = c."orgId"
            JOIN "PrivateProbeNode" pn ON pn."id" = a."privateProbeNodeId" AND pn."orgId" = a."orgId"
            WHERE a."privateProbeNodeId" = ${probe.id} AND a."orgId" = ${probe.orgId}
              AND pn."status" = 'ACTIVE' AND pn."revokedAt" IS NULL
              AND a."status" = 'ACTIVE' AND c."enabled" = TRUE AND t."status" = 'ACTIVE'
              AND r."status" = 'QUEUED' AND r."scheduledAt" <= ${now}
            ORDER BY r."scheduledAt", r."id" LIMIT 1 FOR UPDATE OF r SKIP LOCKED
          )
          UPDATE "MonitoringRun" r SET "status" = 'CLAIMED', "claimedAt" = ${now},
            "leaseExpiresAt" = ${leaseExpiresAt}, "attempts" = r."attempts" + 1
          FROM candidate WHERE r."id" = candidate."id" RETURNING r."id"
        `;
      if (!rows[0]) return null;
      return tx.monitoringRun.findUnique({ where: { id: rows[0].id }, include: { assignment: { include: { check: { include: { target: true } } } } } });
    });
    return reply.send({ run: claimed });
  });

  app.post('/probe/monitoring/:runId/heartbeat', { preHandler: authenticateProbe }, async (req, reply) => {
    const probe = req.probe!;
    const { runId } = z.object({ runId: z.string().min(1).max(60) }).parse(req.params);
    const now = new Date();
    const leaseExpiresAt = new Date(now.getTime() + LEASE_MS);
    const result = await prisma.$transaction(async (tx) => {
      const owned = probe.kind === 'REGIONAL'
        ? await tx.$queryRaw<Array<{ startedAt: Date | null }>>`SELECT r."startedAt" FROM "MonitoringRun" r
          JOIN "MonitoringAssignment" a ON a."id" = r."assignmentId" AND a."orgId" = r."orgId"
          WHERE r."id" = ${runId} AND a."probeNodeId" = ${probe.id} AND r."status" IN ('CLAIMED','RUNNING')
            AND r."leaseExpiresAt" > ${now} FOR UPDATE OF r`
        : await tx.$queryRaw<Array<{ startedAt: Date | null }>>`SELECT r."startedAt" FROM "MonitoringRun" r
          JOIN "MonitoringAssignment" a ON a."id" = r."assignmentId" AND a."orgId" = r."orgId"
          WHERE r."id" = ${runId} AND a."privateProbeNodeId" = ${probe.id} AND a."orgId" = ${probe.orgId}
            AND r."status" IN ('CLAIMED','RUNNING') AND r."leaseExpiresAt" > ${now} FOR UPDATE OF r`;
      if (!owned[0]) return false;
      await tx.monitoringRun.update({ where: { id: runId }, data: { status: 'RUNNING', startedAt: owned[0].startedAt ?? now, leaseExpiresAt } });
      return true;
    });
    if (!result) return reply.code(409).send({ code: 'RUN_LEASE_INVALID' });
    return reply.send({ status: 'RUNNING', leaseExpiresAt });
  });

  app.post('/probe/monitoring/:runId/results', { preHandler: authenticateProbe }, async (req, reply) => {
    const probe = req.probe!;
    const { runId } = z.object({ runId: z.string().min(1).max(60) }).parse(req.params);
    const result = resultSchema.parse(req.body);
    const now = new Date();
    const saved = await prisma.$transaction(async (tx) => {
      const owned = probe.kind === 'REGIONAL'
        ? await tx.$queryRaw<Array<{ targetId: string; orgId: string }>>`SELECT c."targetId", r."orgId" FROM "MonitoringRun" r
          JOIN "MonitoringAssignment" a ON a."id" = r."assignmentId" AND a."orgId" = r."orgId"
          JOIN "MonitoringCheck" c ON c."id" = a."checkId" AND c."orgId" = a."orgId"
          WHERE r."id" = ${runId} AND a."probeNodeId" = ${probe.id} AND r."status" IN ('CLAIMED','RUNNING')
            AND r."leaseExpiresAt" > ${now} FOR UPDATE OF r`
        : await tx.$queryRaw<Array<{ targetId: string; orgId: string }>>`SELECT c."targetId", r."orgId" FROM "MonitoringRun" r
          JOIN "MonitoringAssignment" a ON a."id" = r."assignmentId" AND a."orgId" = r."orgId"
          JOIN "MonitoringCheck" c ON c."id" = a."checkId" AND c."orgId" = a."orgId"
          WHERE r."id" = ${runId} AND a."privateProbeNodeId" = ${probe.id} AND a."orgId" = ${probe.orgId}
            AND r."status" IN ('CLAIMED','RUNNING') AND r."leaseExpiresAt" > ${now} FOR UPDATE OF r`;
      if (!owned[0]) return false;
      const measurement = await tx.monitoringMeasurement.create({ data: {
        orgId: owned[0].orgId, targetId: owned[0].targetId, runId,
        sourceType: probe.kind === 'REGIONAL' ? 'REGIONAL_PROBE' : 'PRIVATE_PROBE',
        sourceId: probe.id, regionCode: probe.kind === 'REGIONAL' ? probe.regionCode : undefined,
        observedAt: result.observedAt ? new Date(result.observedAt) : now,
        latencyMs: result.latencyMs, jitterMs: result.jitterMs, packetLossPct: result.packetLossPct,
        availabilityPct: result.availabilityPct, downloadMbps: result.downloadMbps, uploadMbps: result.uploadMbps,
        errorCode: result.errorCode ?? (result.status === 'FAILED' ? 'PROBE_FAILED' : undefined),
      } });
      await tx.monitoringRun.update({ where: { id: runId }, data: {
        status: result.status, completedAt: now, leaseExpiresAt: null,
        error: result.status === 'FAILED' ? (result.error ?? result.errorCode ?? 'Probe failed') : null,
      } });
      return { orgId: owned[0].orgId, targetId: owned[0].targetId, measurementId: measurement.id };
    });
    if (!saved) return reply.code(409).send({ code: 'RUN_LEASE_INVALID' });
    await evaluateMonitoringAlerts(prisma, saved);
    return reply.send({ status: result.status });
  });
}
