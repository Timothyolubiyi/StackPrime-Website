import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { prisma } from '../lib/db.js';
import { HEARTBEAT_SECONDS, ONLINE_WINDOW_MS, endpointLimitFor } from '../lib/devices.js';
import { httpError } from '../lib/errors.js';
import { ARCHES, DESKTOP_PLATFORMS, archFromSlug, archToSlug, platformFromSlug, platformToSlug } from '../lib/platform.js';
import { compareSemver, newest } from '../lib/semver.js';
import { rateLimitKey, requirePermission, requirePermissionOrKey } from '../plugins/authenticate.js';
import { authenticateDevice } from '../plugins/authenticateDevice.js';

const limit = (max: number, perCredential = false) => ({
  rateLimit: { max, timeWindow: '1 minute', ...(perCredential ? { keyGenerator: rateLimitKey } : {}) },
});
const semver = z.string().trim().regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/, 'Expected a version like 1.4.0.');
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING_TOKENS = 25;

export default async function deviceRoutes(app: FastifyInstance) {
  // ── for people: manage the organisation's devices ──

  // A one-time code that lets one new agent join. The code is shown once and works for 24 hours.
  app.post('/devices/enrol-tokens', { preHandler: requirePermission('devices:manage'), config: limit(10) }, async (req, reply) => {
    const { productSlug } = z.object({ productSlug: z.string().min(1).max(100) }).parse(req.body);
    const user = req.auth!.user;
    const orgId = user.orgId!; // devices:manage is only held by organisation roles

    const product = await prisma.product.findFirst({ where: { slug: productSlug, isActive: true } });
    if (!product) throw httpError(404, 'NOT_FOUND', 'Product not found.');
    if ((await endpointLimitFor(prisma, orgId, product.id)) === 'none') {
      throw httpError(409, 'NOT_ENTITLED', 'Your organisation does not have an active plan for this product.');
    }
    const pending = await prisma.enrolmentToken.count({ where: { orgId, usedAt: null, expiresAt: { gt: new Date() } } });
    if (pending >= MAX_PENDING_TOKENS) throw httpError(409, 'TOO_MANY_TOKENS', 'Too many unused enrolment codes. Wait for them to expire or use them first.');

    const token = `spe_${randomToken(24)}`;
    const row = await prisma.enrolmentToken.create({
      data: { orgId, productId: product.id, createdById: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + TOKEN_TTL_MS) },
    });
    await audit(req, { action: 'devices.enrol_token_created', actorId: user.id, orgId, targetType: 'enrolment_token', targetId: row.id, meta: { product: product.slug } });
    return reply.code(201).send({ token, expiresAt: row.expiresAt, product: product.slug });
  });

  app.get('/devices', { preHandler: requirePermissionOrKey('devices:read'), config: limit(120, true) }, async (req) => {
    const orgId = req.auth!.user.orgId!;
    const now = Date.now();
    const devices = await prisma.device.findMany({
      where: { orgId },
      include: { product: { select: { slug: true, name: true } } },
      orderBy: [{ status: 'asc' }, { lastSeenAt: 'desc' }],
      take: 500,
    });

    const entitled = await prisma.entitlement.findMany({
      where: { orgId, status: 'ACTIVE', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      select: { product: { select: { id: true, slug: true, name: true } } },
    });
    const seen = new Map(entitled.map((e) => [e.product.id, e.product]));
    const usage = await Promise.all(
      [...seen.values()].map(async (p) => {
        const [active, max] = await Promise.all([prisma.device.count({ where: { orgId, productId: p.id, status: 'ACTIVE' } }), endpointLimitFor(prisma, orgId, p.id)]);
        return { product: { slug: p.slug, name: p.name }, active, limit: max === 'none' ? 0 : max };
      }),
    );

    return {
      usage,
      devices: devices.map((d) => ({
        id: d.id,
        product: d.product,
        hostname: d.hostname,
        platform: platformToSlug(d.platform),
        arch: archToSlug(d.arch),
        agentVersion: d.agentVersion,
        status: d.status.toLowerCase(),
        online: d.status === 'ACTIVE' && d.lastSeenAt !== null && now - d.lastSeenAt.getTime() < ONLINE_WINDOW_MS,
        lastSeenAt: d.lastSeenAt,
        enrolledAt: d.createdAt,
      })),
    };
  });

  // Removing a device frees its place straight away; the agent is refused on its next call.
  app.delete<{ Params: { id: string } }>('/devices/:id', { preHandler: requirePermission('devices:manage'), config: limit(30) }, async (req, reply) => {
    const user = req.auth!.user;
    const r = await prisma.device.updateMany({ where: { id: req.params.id, orgId: user.orgId!, status: 'ACTIVE' }, data: { status: 'REVOKED', revokedAt: new Date() } });
    if (r.count !== 1) throw httpError(404, 'NOT_FOUND', 'Device not found.');
    await audit(req, { action: 'devices.revoked', actorId: user.id, orgId: user.orgId, targetType: 'device', targetId: req.params.id });
    return reply.code(204).send();
  });

  // ── for agents ──

  // An agent trades its one-time code for its own long-lived credential.
  app.post('/agent/enrol', { config: limit(20) }, async (req, reply) => {
    const body = z
      .object({
        token: z.string().min(20).max(200),
        hostname: z.string().trim().min(1).max(253).refine((h) => !/[\u0000-\u001f\u007f]/.test(h), 'Invalid hostname.'),
        platform: z.enum(DESKTOP_PLATFORMS),
        arch: z.enum(ARCHES),
        agentVersion: semver,
      })
      .parse(req.body);

    const tok = await prisma.enrolmentToken.findUnique({ where: { tokenHash: sha256(body.token) } });
    if (!tok || tok.usedAt || tok.expiresAt < new Date()) throw httpError(400, 'INVALID_TOKEN', 'This enrolment code is invalid, already used, or has expired. Create a new one.');

    const now = new Date();
    const { device, secret } = await prisma.$transaction(async (tx) => {
      // One enrolment at a time per organisation and product, so the device limit cannot be beaten by racing.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${tok.orgId}:${tok.productId}`}))`;
      const claimed = await tx.enrolmentToken.updateMany({ where: { id: tok.id, usedAt: null }, data: { usedAt: now } });
      if (claimed.count !== 1) throw httpError(400, 'INVALID_TOKEN', 'This enrolment code is invalid, already used, or has expired. Create a new one.');

      const max = await endpointLimitFor(tx, tok.orgId, tok.productId);
      if (max === 'none') throw httpError(403, 'NOT_ENTITLED', 'The organisation does not have an active plan for this product.');
      const active = await tx.device.count({ where: { orgId: tok.orgId, productId: tok.productId, status: 'ACTIVE' } });
      // Throwing here rolls the claim back too, so the code can be used again after a device is removed.
      if (max !== null && active >= max) throw httpError(409, 'ENDPOINT_LIMIT_REACHED', `Your plan allows ${max} device${max === 1 ? '' : 's'} and all of them are in use. Remove one, or add more devices to your plan.`);

      const secret = randomToken(32);
      const device = await tx.device.create({
        data: {
          orgId: tok.orgId,
          productId: tok.productId,
          platform: platformFromSlug(body.platform),
          arch: archFromSlug(body.arch),
          hostname: body.hostname,
          agentVersion: body.agentVersion,
          secretHash: sha256(secret),
          lastSeenAt: now,
        },
      });
      return { device, secret };
    });
    await audit(req, { action: 'devices.enrolled', orgId: tok.orgId, targetType: 'device', targetId: device.id, meta: { hostname: body.hostname, platform: body.platform, arch: body.arch } });
    return reply.code(201).send({ deviceId: device.id, credential: `${device.id}.${secret}`, heartbeatIntervalSeconds: HEARTBEAT_SECONDS });
  });

  // The agent's regular check-in: proves it is alive, and learns whether it is still allowed and up to date.
  app.post('/agent/heartbeat', { preHandler: authenticateDevice, config: limit(30, true) }, async (req) => {
    const body = z.object({ agentVersion: semver, hostname: z.string().trim().min(1).max(253).optional() }).parse(req.body);
    const device = req.device!;

    await prisma.device.update({ where: { id: device.id }, data: { lastSeenAt: new Date(), agentVersion: body.agentVersion, ...(body.hostname ? { hostname: body.hostname } : {}) } });

    // If the organisation no longer has an active plan, the agent stays enrolled but should stop working and check back rarely.
    if ((await endpointLimitFor(prisma, device.orgId, device.productId)) === 'none') {
      return { status: 'suspended', reason: 'no_active_plan', intervalSeconds: 3600, updateAvailable: false, updateRequired: false };
    }
    const releases = await prisma.version.findMany({ where: { productId: device.productId, publishedAt: { not: null } }, select: { version: true, minSupported: true } });
    const latest = newest(releases.map((r) => r.version));
    const minimum = newest(releases.filter((r) => r.minSupported).map((r) => r.version));
    return {
      status: 'ok',
      intervalSeconds: HEARTBEAT_SECONDS,
      latestVersion: latest,
      minSupportedVersion: minimum,
      updateAvailable: latest !== null && compareSemver(body.agentVersion, latest) < 0,
      // An agent older than the minimum must update before doing anything else.
      updateRequired: minimum !== null && compareSemver(body.agentVersion, minimum) < 0,
    };
  });
  // Claim one authorised SP VAS assessment job atomically.
  app.post('/agent/assessments/claim', { preHandler: authenticateDevice, config: limit(10, true) }, async (req, reply) => {
    const device = req.device!;
    const product = await prisma.product.findUnique({
      where: { id: device.productId },
      select: { slug: true },
    });

    if (product?.slug !== 'sp-vas') {
      return reply.code(403).send({ code: 'PRODUCT_NOT_ALLOWED', message: 'Assessment jobs are available only to SP VAS agents.' });
    }

    if ((await endpointLimitFor(prisma, device.orgId, device.productId)) === 'none') {
      return reply.code(403).send({ code: 'ENTITLEMENT_REQUIRED', message: 'An active SP VAS entitlement is required.' });
    }

    const now = new Date();
    const leaseExpiry = new Date(now.getTime() + 5 * 60 * 1000);

    const jobs = await prisma.$queryRaw<Array<{
      id: string;
      assessmentId: string;
      profile: string;
      scope: unknown;
      attempts: number;
    }>>`
      WITH candidate AS (
        SELECT j."id"
        FROM "AssessmentJob" j
        INNER JOIN "Assessment" a ON a."id" = j."assessmentId"
        WHERE j."orgId" = ${device.orgId}
          AND j."status" = 'QUEUED'
          AND j."deviceId" IS NULL
          AND a."orgId" = ${device.orgId}
          AND a."status" IN ('QUEUED', 'RUNNING')
          AND a."authorizedAt" IS NOT NULL
          AND a."authorizedById" IS NOT NULL
          AND j."profile" = 'SAFE_DISCOVERY'
        ORDER BY j."createdAt" ASC
        FOR UPDATE OF j SKIP LOCKED
        LIMIT 1
      )
      UPDATE "AssessmentJob" j
      SET "deviceId" = ${device.id},
          "status" = 'CLAIMED',
          "claimedAt" = ${now},
          "leaseExpiresAt" = ${leaseExpiry},
          "attempts" = j."attempts" + 1,
          "updatedAt" = ${now}
      FROM candidate c
      WHERE j."id" = c."id"
      RETURNING j."id", j."assessmentId", j."profile", j."scope", j."attempts"
    `;

    if (jobs.length === 0) {
      return { job: null, pollAfterSeconds: 30 };
    }

    const job = jobs[0]!;

    await prisma.assessment.updateMany({
      where: {
        id: job.assessmentId,
        orgId: device.orgId,
        status: 'QUEUED',
        authorizedAt: { not: null },
      },
      data: { status: 'RUNNING', startedAt: now },
    });

    return {
      job: {
        id: job.id,
        assessmentId: job.assessmentId,
        profile: job.profile,
        scope: job.scope,
        attempts: job.attempts,
        leaseExpiresAt: leaseExpiry.toISOString(),
        leaseSeconds: 300,
      },
    };
  });

  // Renew only a live lease owned by this authenticated device.
  app.post('/agent/assessments/:jobId/heartbeat', { preHandler: authenticateDevice, config: limit(30, true) }, async (req, reply) => {
    const device = req.device!;
    const params = z.object({ jobId: z.string().min(1).max(128) }).parse(req.params);

    if ((await endpointLimitFor(prisma, device.orgId, device.productId)) === 'none') {
      return reply.code(403).send({ code: 'ENTITLEMENT_REQUIRED', message: 'An active SP VAS entitlement is required.' });
    }

    const now = new Date();
    const leaseExpiresAt = new Date(now.getTime() + 5 * 60 * 1000);

    const updated = await prisma.assessmentJob.updateMany({
      where: {
        id: params.jobId,
        orgId: device.orgId,
        deviceId: device.id,
        status: { in: ['CLAIMED', 'RUNNING'] },
        leaseExpiresAt: { gt: now },
        assessment: {
          orgId: device.orgId,
          status: 'RUNNING',
          authorizedAt: { not: null },
        },
      },
      data: {
        status: 'RUNNING',
        startedAt: now,
        leaseExpiresAt,
      },
    });

    if (updated.count !== 1) {
      return reply.code(409).send({ code: 'JOB_LEASE_INVALID', message: 'The job is not assigned to this device or its lease has expired.' });
    }

    return { status: 'ok', leaseExpiresAt: leaseExpiresAt.toISOString(), leaseSeconds: 300 };
  });
  // Persist assessment output and close the job only after successful validation.
  app.post('/agent/assessments/:jobId/results', { preHandler: authenticateDevice, config: limit(10, true) }, async (req, reply) => {
    const device = req.device!;
    const { jobId } = z.object({ jobId: z.string().min(1).max(128) }).parse(req.params);

    const assetSchema = z.object({
      kind: z.string().trim().min(1).max(80),
      identifier: z.string().trim().min(1).max(253),
      hostname: z.string().trim().max(253).optional(),
      ipAddress: z.string().trim().max(64).optional(),
      metadata: z.unknown().optional(),
    });

    const findingSchema = z.object({
      title: z.string().trim().min(1).max(300),
      description: z.string().trim().min(1).max(10000),
      severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO']),
      validation: z.enum(['CONFIRMED', 'STRONGLY_INDICATED', 'UNVERIFIED', 'FALSE_POSITIVE']),
      cvssScore: z.number().min(0).max(10).optional(),
      cve: z.string().trim().max(40).optional(),
      evidence: z.unknown().optional(),
      remediation: z.string().trim().max(10000).optional(),
      asset: z.string().trim().max(253).optional(),
    });

    const body = z.object({
      status: z.enum(['COMPLETED', 'FAILED']),
      assets: z.array(assetSchema).max(5000).default([]),
      findings: z.array(findingSchema).max(10000).default([]),
      error: z.string().trim().max(2000).optional(),
    }).parse(req.body);

    const product = await prisma.product.findUnique({
      where: { id: device.productId },
      select: { slug: true },
    });

    if (product?.slug !== 'sp-vas') {
      return reply.code(403).send({ code: 'PRODUCT_NOT_ALLOWED', message: 'Assessment results are accepted only from SP VAS agents.' });
    }

    if ((await endpointLimitFor(prisma, device.orgId, device.productId)) === 'none') {
      return reply.code(403).send({ code: 'ENTITLEMENT_REQUIRED', message: 'An active SP VAS entitlement is required.' });
    }

    const now = new Date();

    const result = await prisma.$transaction(async (tx) => {
      const job = await tx.assessmentJob.findFirst({
        where: {
          id: jobId,
          orgId: device.orgId,
          deviceId: device.id,
          status: 'RUNNING',
          leaseExpiresAt: { gt: now },
          assessment: {
            orgId: device.orgId,
            status: 'RUNNING',
            authorizedAt: { not: null },
            authorizedById: { not: null },
          },
        },
        select: { id: true, assessmentId: true },
      });

      if (!job) return null;

      const assetIds = new Map<string, string>();

      for (const asset of body.assets) {
        const saved = await tx.assessmentAsset.upsert({
          where: {
            assessmentId_kind_identifier: {
              assessmentId: job.assessmentId,
              kind: asset.kind,
              identifier: asset.identifier,
            },
          },
          create: {
            orgId: device.orgId,
            assessmentId: job.assessmentId,
            kind: asset.kind,
            identifier: asset.identifier,
            hostname: asset.hostname,
            ipAddress: asset.ipAddress,
            metadata: asset.metadata === undefined ? undefined : asset.metadata as never,
          },
          update: {
            hostname: asset.hostname,
            ipAddress: asset.ipAddress,
            metadata: asset.metadata === undefined ? undefined : asset.metadata as never,
            lastSeenAt: now,
          },
          select: { id: true },
        });
        assetIds.set(asset.identifier.toLowerCase(), saved.id);
      }

      for (const finding of body.findings) {
        const assetId = finding.asset
          ? assetIds.get(finding.asset.toLowerCase())
          : undefined;

        await tx.assessmentFinding.create({
          data: {
            orgId: device.orgId,
            assessmentId: job.assessmentId,
            assetId,
            title: finding.title,
            description: finding.description,
            severity: finding.severity,
            validation: finding.validation,
            cvssScore: finding.cvssScore,
            cve: finding.cve,
            evidence: finding.evidence === undefined ? undefined : finding.evidence as never,
            remediation: finding.remediation,
          },
        });
      }

      await tx.assessmentJob.update({
        where: { id: job.id },
        data: {
          status: body.status,
          completedAt: now,
          resultSubmittedAt: now,
          leaseExpiresAt: null,
          error: body.status === 'FAILED' ? (body.error || 'Agent reported an assessment execution failure.') : null,
        },
      });

      const remaining = await tx.assessmentJob.count({
        where: {
          assessmentId: job.assessmentId,
          status: { in: ['QUEUED', 'CLAIMED', 'RUNNING'] },
        },
      });

      if (remaining === 0) {
        const failed = await tx.assessmentJob.count({
          where: { assessmentId: job.assessmentId, status: 'FAILED' },
        });

        await tx.assessment.updateMany({
          where: { id: job.assessmentId, orgId: device.orgId, status: 'RUNNING' },
          data: { status: failed > 0 ? 'FAILED' : 'COMPLETED', completedAt: now },
        });
      }

      return {
        assessmentId: job.assessmentId,
        assetsRecorded: body.assets.length,
        findingsRecorded: body.findings.length,
      };
    });

    if (!result) {
      return reply.code(409).send({ code: 'JOB_LEASE_INVALID', message: 'The job is not assigned to this device, is not running, or its lease has expired.' });
    }

    return { status: body.status, ...result };
  });
}
