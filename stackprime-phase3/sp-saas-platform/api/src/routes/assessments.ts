import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { audit } from '../lib/audit.js';
import { createDownloadUrl, DOWNLOAD_TTL_SECONDS, storeArtifactBytes } from '../lib/artifacts.js';
import { renderAssessmentReport } from '../lib/assessment-report.js';
import { prisma } from '../lib/db.js';
import { endpointLimitFor } from '../lib/devices.js';
import { httpError } from '../lib/errors.js';
import { requirePermission } from '../plugins/authenticate.js';

const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

const target = z.string().trim().min(1).max(253)
  .regex(/^[A-Za-z0-9._:/-]+$/, 'Use a hostname, IP address or CIDR range.')
  .refine((value) => !/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(value), 'URLs are not permitted; use a hostname or IP address.')
  .refine((value) => !value.includes('*'), 'Wildcard targets are not permitted.')
  .refine((value) => value !== '0.0.0.0/0' && value !== '::/0', 'Unrestricted network ranges are not permitted.');

const scopeSchema = z.object({
  targets: z.array(target).min(1).max(100)
    .refine((items) => new Set(items.map((v) => v.toLowerCase())).size === items.length, 'Targets must be unique.'),
  exclusions: z.array(target).max(100).default([]),
  notes: z.string().trim().max(2000).optional(),
}).strict();

const createSchema = z.object({
  title: z.string().trim().min(3).max(150),
  description: z.string().trim().max(2000).optional(),
  scope: scopeSchema,
  profile: z.literal('SAFE_DISCOVERY').default('SAFE_DISCOVERY'),
}).strict();

const authorizeSchema = z.object({
  authorizationReference: z.string().trim().min(3).max(200),
  confirmAuthorization: z.literal(true),
}).strict();

function requireOrgId(orgId: string | null): string {
  if (!orgId) throw httpError(403, 'ORG_REQUIRED', 'Join an organisation before managing assessments.');
  return orgId;
}

export default async function assessmentRoutes(app: FastifyInstance) {
  // Organisation-scoped assessment list.
  app.get('/assessments', {
    preHandler: requirePermission('assessments:read'),
    config: limit(120),
  }, async (req) => {
    const orgId = requireOrgId(req.auth!.user.orgId);
    const rows = await prisma.assessment.findMany({
      where: { orgId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true, title: true, description: true, status: true, profile: true,
        authorizationReference: true, authorizedAt: true, scheduledAt: true,
        startedAt: true, completedAt: true, createdAt: true, updatedAt: true,
        _count: { select: { assets: true, findings: true, reports: true, jobs: true } },
      },
    });
    return { assessments: rows };
  });

  // Create a draft only. Creating a record never authorises scanning.
  app.post('/assessments', {
    preHandler: requirePermission('assessments:create'),
    config: limit(20),
  }, async (req, reply) => {
    const body = createSchema.parse(req.body);
    const user = req.auth!.user;
    const orgId = requireOrgId(user.orgId);

    const assessment = await prisma.assessment.create({
      data: {
        orgId,
        createdById: user.id,
        title: body.title,
        description: body.description,
        scope: body.scope as Prisma.InputJsonValue,
        profile: body.profile,
      },
      select: { id: true, title: true, status: true, scope: true, profile: true, createdAt: true },
    });

    await audit(req, {
      action: 'assessments.created',
      actorId: user.id,
      orgId,
      targetType: 'assessment',
      targetId: assessment.id,
      meta: { profile: assessment.profile, targetCount: body.scope.targets.length },
    });

    return reply.code(201).send({ assessment });
  });

  // Organisation-wide findings for the Desktop Manager workspace.
  app.get('/assessments/findings', {
    preHandler: requirePermission('assessments:read'),
    config: limit(120),
  }, async (req) => {
    const orgId = requireOrgId(req.auth!.user.orgId);

    const findings = await prisma.assessmentFinding.findMany({
      where: { orgId },
      orderBy: { createdAt: 'desc' },
      take: 1000,
      include: {
        assessment: {
          select: {
            id: true,
            title: true,
            status: true,
            createdAt: true,
            completedAt: true,
          },
        },
        asset: {
          select: {
            id: true,
            kind: true,
            identifier: true,
            hostname: true,
            ipAddress: true,
          },
        },
      },
    });

    return { findings };
  });

  // Organisation-wide assessment report records for the Desktop Manager.
  app.get('/assessments/reports', {
    preHandler: requirePermission('assessments:read'),
    config: limit(120),
  }, async (req) => {
    const orgId = requireOrgId(req.auth!.user.orgId);

    const reports = await prisma.assessmentReport.findMany({
      where: { orgId },
      orderBy: { createdAt: 'desc' },
      take: 500,
      include: {
        assessment: {
          select: {
            id: true,
            title: true,
            status: true,
            createdAt: true,
            completedAt: true,
          },
        },
      },
    });

    return { reports };
  });
  app.get<{ Params: { id: string } }>('/assessments/:id', {
    preHandler: requirePermission('assessments:read'),
    config: limit(120),
  }, async (req) => {
    const orgId = requireOrgId(req.auth!.user.orgId);
    const assessment = await prisma.assessment.findFirst({
      where: { id: req.params.id, orgId },
      include: {
        jobs: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: {
            id: true, status: true, profile: true, attempts: true,
            claimedAt: true, startedAt: true, completedAt: true,
            error: true, createdAt: true,
          },
        },
        assets: { orderBy: { lastSeenAt: 'desc' }, take: 500 },
        findings: { orderBy: [{ severity: 'asc' }, { createdAt: 'desc' }], take: 500 },
        reports: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!assessment) throw httpError(404, 'NOT_FOUND', 'Assessment not found.');
    return { assessment };
  });

  // Generate a PDF report from persisted assessment results.
  app.post<{ Params: { id: string } }>('/assessments/:id/reports', {
    preHandler: requirePermission('assessments:manage'),
    config: limit(10),
  }, async (req, reply) => {
    const user = req.auth!.user;
    const orgId = requireOrgId(user.orgId);

    const assessment = await prisma.assessment.findFirst({
      where: { id: req.params.id, orgId },
      include: {
        jobs: { orderBy: { createdAt: 'desc' }, take: 100 },
        assets: { orderBy: { lastSeenAt: 'desc' }, take: 5000 },
        findings: {
          orderBy: [{ severity: 'asc' }, { createdAt: 'desc' }],
          take: 10000,
          include: {
            asset: {
              select: {
                id: true,
                kind: true,
                identifier: true,
                hostname: true,
                ipAddress: true,
                metadata: true,
              },
            },
          },
        },
      },
    });
    if (!assessment) throw httpError(404, 'NOT_FOUND', 'Assessment not found.');

    const pdf = await renderAssessmentReport(assessment);
    const reportKey = `assessment-reports/${orgId}/${assessment.id}/${randomUUID()}.pdf`;
    const safeTitle = assessment.title.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 70) || 'assessment';
    const filename = `${safeTitle}-report-${new Date().toISOString().slice(0, 10)}.pdf`;

    await storeArtifactBytes(reportKey, 'application/pdf', pdf);

    let report;
    try {
      report = await prisma.assessmentReport.create({
        data: {
          orgId,
          assessmentId: assessment.id,
          createdById: user.id,
          filename,
          storageKey: reportKey,
          contentType: 'application/pdf',
          sizeBytes: pdf.length,
        },
      });
    } catch (error) {
      req.log.error({ err: error, assessmentId: assessment.id }, 'Assessment report record creation failed after file storage');
      throw error;
    }

    const url = await createDownloadUrl({ id: report.id, storageKey: report.storageKey, filename: report.filename });
    await audit(req, {
      action: 'assessments.report_generated',
      actorId: user.id,
      orgId,
      targetType: 'assessment_report',
      targetId: report.id,
      meta: { assessmentId: assessment.id, sizeBytes: pdf.length },
    });

    return reply.code(201).send({
      report,
      download: { url, expiresInSeconds: DOWNLOAD_TTL_SECONDS },
    });
  });

  // Issue a fresh signed download URL for an existing report.
  app.get<{ Params: { id: string; reportId: string } }>('/assessments/:id/reports/:reportId/download', {
    preHandler: requirePermission('assessments:reports:download'),
    config: limit(30),
  }, async (req) => {
    const orgId = requireOrgId(req.auth!.user.orgId);
    const report = await prisma.assessmentReport.findFirst({
      where: { id: req.params.reportId, assessmentId: req.params.id, orgId },
    });
    if (!report) throw httpError(404, 'NOT_FOUND', 'Report not found.');

    const url = await createDownloadUrl({ id: report.id, storageKey: report.storageKey, filename: report.filename });
    return { url, expiresInSeconds: DOWNLOAD_TTL_SECONDS, filename: report.filename, sizeBytes: report.sizeBytes };
  });
  // Approval is explicit and recorded separately from creation.
  app.post<{ Params: { id: string } }>('/assessments/:id/authorize', {
    preHandler: requirePermission('assessments:manage'),
    config: limit(20),
  }, async (req) => {
    const body = authorizeSchema.parse(req.body);
    const user = req.auth!.user;
    const orgId = requireOrgId(user.orgId);
    const now = new Date();

    const updated = await prisma.assessment.updateMany({
      where: { id: req.params.id, orgId, status: 'DRAFT' },
      data: {
        status: 'AUTHORIZED',
        authorizedById: user.id,
        authorizedAt: now,
        authorizationReference: body.authorizationReference,
      },
    });
    if (updated.count !== 1) {
      throw httpError(409, 'ASSESSMENT_NOT_DRAFT', 'Only a draft assessment can be authorised.');
    }

    await audit(req, {
      action: 'assessments.authorized',
      actorId: user.id,
      orgId,
      targetType: 'assessment',
      targetId: req.params.id,
      meta: { authorizationReference: body.authorizationReference },
    });

    return { id: req.params.id, status: 'AUTHORIZED', authorizedAt: now };
  });

  // Queue only after approval and a fresh entitlement check.
  app.post<{ Params: { id: string } }>('/assessments/:id/queue', {
    preHandler: requirePermission('assessments:manage'),
    config: limit(20),
  }, async (req) => {
    const user = req.auth!.user;
    const orgId = requireOrgId(user.orgId);

    const result = await prisma.$transaction(async (tx) => {
      const assessment = await tx.assessment.findFirst({
        where: { id: req.params.id, orgId, status: 'AUTHORIZED' },
      });
      if (!assessment) throw httpError(409, 'ASSESSMENT_NOT_AUTHORIZED', 'Only an authorised assessment can be queued.');

      const product = await tx.product.findFirst({
        where: { slug: 'sp-vas', isActive: true },
        select: { id: true },
      });
      if (!product || await endpointLimitFor(tx, orgId, product.id) === 'none') {
        throw httpError(409, 'NOT_ENTITLED', 'Your organisation does not have an active SP VAS entitlement.');
      }

      const changed = await tx.assessment.updateMany({
        where: { id: assessment.id, orgId, status: 'AUTHORIZED' },
        data: { status: 'QUEUED' },
      });
      if (changed.count !== 1) throw httpError(409, 'ASSESSMENT_ALREADY_QUEUED', 'This assessment has already been queued.');

      const job = await tx.assessmentJob.create({
        data: {
          orgId,
          assessmentId: assessment.id,
          status: 'QUEUED',
          profile: assessment.profile,
          scope: assessment.scope as Prisma.InputJsonValue,
        },
        select: { id: true, status: true, createdAt: true },
      });
      return { job, assessmentId: assessment.id };
    });

    await audit(req, {
      action: 'assessments.queued',
      actorId: user.id,
      orgId,
      targetType: 'assessment',
      targetId: result.assessmentId,
      meta: { jobId: result.job.id },
    });

    return { assessmentId: result.assessmentId, job: result.job };
  });

  // Cancellation is allowed only before a job is claimed or started.
  app.post<{ Params: { id: string } }>('/assessments/:id/cancel', {
    preHandler: requirePermission('assessments:manage'),
    config: limit(20),
  }, async (req) => {
    const user = req.auth!.user;
    const orgId = requireOrgId(user.orgId);

    await prisma.$transaction(async (tx) => {
      const assessment = await tx.assessment.findFirst({
        where: { id: req.params.id, orgId },
        select: { id: true, status: true },
      });
      if (!assessment) throw httpError(404, 'NOT_FOUND', 'Assessment not found.');
      if (!['DRAFT', 'AUTHORIZED', 'QUEUED'].includes(assessment.status)) {
        throw httpError(409, 'ASSESSMENT_CANNOT_BE_CANCELLED', 'A running or completed assessment cannot be cancelled here.');
      }

      const changed = await tx.assessment.updateMany({
        where: { id: assessment.id, orgId, status: assessment.status },
        data: { status: 'CANCELLED' },
      });
      if (changed.count !== 1) throw httpError(409, 'ASSESSMENT_STATE_CHANGED', 'The assessment changed. Refresh and try again.');

      await tx.assessmentJob.updateMany({
        where: { assessmentId: assessment.id, orgId, status: 'QUEUED' },
        data: { status: 'CANCELLED', completedAt: new Date() },
      });
    });

    await audit(req, {
      action: 'assessments.cancelled',
      actorId: user.id,
      orgId,
      targetType: 'assessment',
      targetId: req.params.id,
    });

    return { id: req.params.id, status: 'CANCELLED' };
  });
}

