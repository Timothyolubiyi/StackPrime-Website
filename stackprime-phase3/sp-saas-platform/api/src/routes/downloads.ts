import { createReadStream, existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { audit } from '../lib/audit.js';
import { DOWNLOAD_TTL_SECONDS, createDownloadUrl, verifyDownloadToken } from '../lib/artifacts.js';
import { prisma } from '../lib/db.js';
import { activeEntitlementWhere, ownerOf } from '../lib/entitlements.js';
import { httpError } from '../lib/errors.js';
import { archToSlug, platformToSlug } from '../lib/platform.js';
import { requirePermission } from '../plugins/authenticate.js';

const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

export default async function downloadRoutes(app: FastifyInstance) {
  // What this account may download: the latest releases of every product it currently has access to.
  app.get('/downloads', { preHandler: requirePermission('downloads:create') }, async (req) => {
    const user = req.auth!.user;
    const now = new Date();
    const ents = await prisma.entitlement.findMany({
      where: { ...ownerOf(user), status: 'ACTIVE', OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      select: { productId: true },
    });
    const products = await prisma.product.findMany({
      where: { id: { in: [...new Set(ents.map((e) => e.productId))] }, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { versions: { where: { publishedAt: { not: null } }, orderBy: { publishedAt: 'desc' }, take: 3, include: { artifacts: true } } },
    });
    return {
      products: products.map((p) => ({
        slug: p.slug,
        name: p.name,
        versions: p.versions.map((v) => ({
          version: v.version,
          changelog: v.changelog,
          publishedAt: v.publishedAt,
          files: v.artifacts
            .map((a) => ({ id: a.id, platform: platformToSlug(a.platform), arch: archToSlug(a.arch), filename: a.filename, sizeBytes: Number(a.sizeBytes), sha256: a.sha256 }))
            .sort((x, y) => x.platform.localeCompare(y.platform) || x.arch.localeCompare(y.arch)),
        })),
      })),
    };
  });


  // The signed-in account can review only its own organisation/account download activity.
  app.get('/downloads/history', { preHandler: requirePermission('downloads:create'), config: limit(60) }, async (req) => {
    const user = req.auth!.user;
    const history = await prisma.download.findMany({
      where: { ...ownerOf(user) },
      include: {
        artifact: {
          include: {
            version: {
              include: { product: { select: { slug: true, name: true } } },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return {
      downloads: history.map((item) => ({
        id: item.id,
        createdAt: item.createdAt,
        filename: item.artifact.filename,
        platform: platformToSlug(item.artifact.platform),
        arch: archToSlug(item.artifact.arch),
        version: item.artifact.version.version,
        product: item.artifact.version.product,
        sizeBytes: Number(item.artifact.sizeBytes),
      })),
    };
  });

  // Ask for a short-lived link to one file. Entitlement is checked here, and every request is logged.
  app.post('/downloads', { preHandler: requirePermission('downloads:create'), config: limit(30) }, async (req) => {
    const { artifactId } = z.object({ artifactId: z.string().min(1).max(60) }).parse(req.body);
    const user = req.auth!.user;

    const artifact = await prisma.artifact.findUnique({ where: { id: artifactId }, include: { version: true } });
    // Unpublished and unknown files look identical, so drafts cannot be probed.
    if (!artifact || !artifact.version.publishedAt) throw httpError(404, 'NOT_FOUND', 'File not found.');

    const entitlement = await prisma.entitlement.findFirst({ where: activeEntitlementWhere(user, artifact.version.productId), select: { id: true } });
    if (!entitlement) throw httpError(403, 'NOT_ENTITLED', 'Your account does not have an active plan for this product.');

    const url = await createDownloadUrl(artifact);
    await prisma.download.create({ data: { userId: user.id, orgId: user.orgId, artifactId: artifact.id, ip: req.ip } });
    await audit(req, { action: 'downloads.link_issued', actorId: user.id, orgId: user.orgId, targetType: 'artifact', targetId: artifact.id, meta: { version: artifact.version.version } });
    return { url, expiresInSeconds: DOWNLOAD_TTL_SECONDS, filename: artifact.filename, sizeBytes: Number(artifact.sizeBytes), sha256: artifact.sha256 };
  });

  // The link itself. The signed token is the authority, because a browser download cannot send a header.
  app.get<{ Params: { token: string } }>('/downloads/file/:token', { config: limit(60) }, async (req, reply) => {
    const verified = verifyDownloadToken(req.params.token);
    if (!verified) throw httpError(403, 'LINK_EXPIRED', 'This download link is invalid or has expired. Go back and start the download again.');
    const artifact = await prisma.artifact.findUnique({ where: { id: verified.artifactId } });
    const report = artifact ? null : await prisma.assessmentReport.findUnique({ where: { id: verified.artifactId } });
    const monitoringReport = artifact || report
      ? null
      : await prisma.monitoringReport.findUnique({ where: { id: verified.artifactId } });

    if (!artifact && !report && !monitoringReport) {
      throw httpError(404, 'NOT_FOUND', 'File not found.');
    }

    const storageKey = artifact?.storageKey ?? report?.storageKey ?? monitoringReport!.storageKey;
    const filename = artifact?.filename ?? report?.filename ?? monitoringReport!.filename;
    const contentType = artifact
      ? 'application/octet-stream'
      : report?.contentType ?? monitoringReport!.contentType;

    reply
      .header('Content-Type', contentType)
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .header('Cache-Control', 'private, no-store');

    if (config.NODE_ENV === 'development') {
      const base = resolve(config.ARTIFACTS_DIR);
      const full = resolve(base, storageKey);
      if (!full.startsWith(base + sep) || !existsSync(full)) throw httpError(404, 'NOT_FOUND', 'File not found on this machine.');
      return reply.send(createReadStream(full));
    }
    reply.header('X-Accel-Redirect', `/_artifacts/${storageKey}`);
    return reply.code(200).send();
  });
}

