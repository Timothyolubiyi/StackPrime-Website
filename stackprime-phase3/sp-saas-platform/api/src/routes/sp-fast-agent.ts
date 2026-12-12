import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../lib/db.js';
import { endpointLimitFor } from '../lib/devices.js';
import { authenticateDevice } from '../plugins/authenticateDevice.js';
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
});

async function hasFastEntitlement(orgId: string, productId: string) {
  const product = await prisma.product.findFirst({
    where: { id: productId, slug: 'sp-fast', isActive: true },
    select: { id: true },
  });
  if (!product) return false;
  return (await endpointLimitFor(prisma, orgId, productId)) !== 'none';
}

export default async function spFastAgentRoutes(app: FastifyInstance) {
  // Claim only work explicitly assigned to this enrolled SP Fast device.
  app.post('/agent/monitoring/claim', {
    preHandler: authenticateDevice,
  }, async (req, reply) => {
    const device = req.device!;
    if (!(await hasFastEntitlement(device.orgId, device.productId))) {
      return reply.code(403).send({ code: 'SP_FAST_ENTITLEMENT_REQUIRED' });
    }

    const now = new Date();
    const leaseExpiresAt = new Date(now.getTime() + LEASE_MS);

    const run = await prisma.$transaction(async (tx) => {
      const claimed = await tx.$queryRaw<Array<{ id: string }>>`
        WITH candidate AS (
          SELECT r."id"
          FROM "MonitoringRun" r
          JOIN "MonitoringAssignment" a
            ON a."id" = r."assignmentId" AND a."orgId" = r."orgId"
          JOIN "MonitoringCheck" c
            ON c."id" = a."checkId" AND c."orgId" = a."orgId"
          JOIN "MonitoringTarget" t
            ON t."id" = c."targetId" AND t."orgId" = c."orgId"
          WHERE r."orgId" = ${device.orgId}
            AND a."deviceId" = ${device.id}
            AND a."status" = 'ACTIVE'
            AND c."enabled" = TRUE
            AND t."status" = 'ACTIVE'
            AND r."status" = 'QUEUED'
            AND r."scheduledAt" <= ${now}
          ORDER BY r."scheduledAt" ASC, r."id" ASC
          LIMIT 1
          FOR UPDATE OF r SKIP LOCKED
        )
        UPDATE "MonitoringRun" r
        SET "status" = 'CLAIMED',
            "claimedAt" = ${now},
            "leaseExpiresAt" = ${leaseExpiresAt},
            "attempts" = r."attempts" + 1
        FROM candidate
        WHERE r."id" = candidate."id"
        RETURNING r."id"
      `;

      if (!claimed[0]) return null;

      return tx.monitoringRun.findUnique({
        where: { id: claimed[0].id },
        include: {
          assignment: {
            include: {
              check: { include: { target: true } },
            },
          },
        },
      });
    });

    return reply.send({ run });
  });

  // Renew a live lease and transition the run to RUNNING.
  app.post('/agent/monitoring/:runId/heartbeat', {
    preHandler: authenticateDevice,
  }, async (req, reply) => {
    const device = req.device!;
    if (!(await hasFastEntitlement(device.orgId, device.productId))) {
      return reply.code(403).send({ code: 'SP_FAST_ENTITLEMENT_REQUIRED' });
    }

    const { runId } = z.object({ runId: z.string().min(1) }).parse(req.params);
    const now = new Date();
    const leaseExpiresAt = new Date(now.getTime() + LEASE_MS);

    const renewed = await prisma.$transaction(async (tx) => {
      const owned = await tx.$queryRaw<Array<{ id: string; startedAt: Date | null }>>`
        SELECT r."id", r."startedAt"
        FROM "MonitoringRun" r
        JOIN "MonitoringAssignment" a
          ON a."id" = r."assignmentId" AND a."orgId" = r."orgId"
        WHERE r."id" = ${runId}
          AND r."orgId" = ${device.orgId}
          AND a."deviceId" = ${device.id}
          AND a."status" = 'ACTIVE'
          AND r."status" IN ('CLAIMED', 'RUNNING')
          AND r."leaseExpiresAt" > ${now}
        FOR UPDATE OF r
      `;

      if (!owned[0]) return false;

      await tx.monitoringRun.update({
        where: { id: runId },
        data: {
          status: 'RUNNING',
          startedAt: owned[0].startedAt ?? now,
          leaseExpiresAt,
        },
      });
      return true;
    });

    if (!renewed) {
      return reply.code(409).send({ code: 'RUN_LEASE_INVALID' });
    }
    return reply.send({ status: 'RUNNING', leaseExpiresAt });
  });

  // Accept one final result from the device that owns the unexpired lease.
  app.post('/agent/monitoring/:runId/results', {
    preHandler: authenticateDevice,
  }, async (req, reply) => {
    const device = req.device!;
    if (!(await hasFastEntitlement(device.orgId, device.productId))) {
      return reply.code(403).send({ code: 'SP_FAST_ENTITLEMENT_REQUIRED' });
    }

    const { runId } = z.object({ runId: z.string().min(1) }).parse(req.params);
    const result = resultSchema.parse(req.body);
    const now = new Date();

    const saved = await prisma.$transaction(async (tx) => {
      const owned = await tx.$queryRaw<Array<{ targetId: string }>>`
        SELECT c."targetId" AS "targetId"
        FROM "MonitoringRun" r
        JOIN "MonitoringAssignment" a
          ON a."id" = r."assignmentId" AND a."orgId" = r."orgId"
        JOIN "MonitoringCheck" c
          ON c."id" = a."checkId" AND c."orgId" = a."orgId"
        WHERE r."id" = ${runId}
          AND r."orgId" = ${device.orgId}
          AND a."deviceId" = ${device.id}
          AND a."status" = 'ACTIVE'
          AND r."status" IN ('CLAIMED', 'RUNNING')
          AND r."leaseExpiresAt" > ${now}
        FOR UPDATE OF r
      `;

      if (!owned[0]) return false;

      const measurement = await tx.monitoringMeasurement.create({
          data: {
            orgId: device.orgId,
            targetId: owned[0].targetId,
            runId,
            sourceType: 'AGENT',
            sourceId: device.id,
            observedAt: result.observedAt ? new Date(result.observedAt) : now,
            latencyMs: result.latencyMs,
            jitterMs: result.jitterMs,
            packetLossPct: result.packetLossPct,
            availabilityPct: result.availabilityPct,
            downloadMbps: result.downloadMbps,
            uploadMbps: result.uploadMbps,
            errorCode: result.errorCode ?? (result.status === 'FAILED' ? 'PROBE_FAILED' : undefined),
          },
      });

      await tx.monitoringRun.update({
        where: { id: runId },
        data: {
          status: result.status,
          completedAt: now,
          leaseExpiresAt: null,
          error: result.status === 'FAILED' ? (result.error ?? result.errorCode ?? 'Probe failed') : null,
        },
      });

      return { measurementId: measurement.id, targetId: owned[0].targetId };
    });

    if (!saved) {
      return reply.code(409).send({ code: 'RUN_LEASE_INVALID' });
    }
    try {
      await evaluateMonitoringAlerts(prisma, {
        orgId: device.orgId,
        targetId: saved.targetId,
        measurementId: saved.measurementId,
      });
    } catch (error) {
      req.log.error({ err: error, targetId: saved.targetId }, 'SP Fast alert evaluation failed');
    }
    return reply.send({ status: result.status });
  });
}


