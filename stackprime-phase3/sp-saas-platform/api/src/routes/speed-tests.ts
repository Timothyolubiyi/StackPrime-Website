import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../lib/db.js';
import { redis } from '../lib/redis.js';
import { audit } from '../lib/audit.js';
import { activeEntitlementWhere } from '../lib/entitlements.js';
import { httpError } from '../lib/errors.js';
import { requirePermission } from '../plugins/authenticate.js';

const SESSION_TTL = 180;
const DOWNLOAD_BYTES = 10 * 1024 * 1024;
const UPLOAD_BYTES = 5 * 1024 * 1024;
const downloadPayload = randomBytes(DOWNLOAD_BYTES);

type SpeedTestSession = {
  userId: string;
  orgId: string;
};

const tokenSchema = z.string().uuid();

const querySchema = z.object({
  token: tokenSchema,
}).strict();

const uploadSchema = z.object({
  token: tokenSchema,
  payload: z.string().min(1).max(UPLOAD_BYTES),
}).strict();

const resultSchema = z.object({
  token: tokenSchema,
  downloadMbps: z.number().finite().min(0).max(100000),
  uploadMbps: z.number().finite().min(0).max(100000),
  latencyMs: z.number().finite().min(0).max(120000),
  jitterMs: z.number().finite().min(0).max(120000),
}).strict();

const limit = (max: number) => ({
  rateLimit: { max, timeWindow: '1 minute' },
});

async function requireFastEntitlement(user: { id: string; orgId: string | null }) {
  if (!user.orgId) {
    throw httpError(403, 'ORG_REQUIRED', 'An organisation is required for SP Fast Enterprise.');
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

async function getSession(token: string, userId: string, orgId: string): Promise<SpeedTestSession> {
  const raw = await redis.get(`spfast:speedtest:${token}`);

  if (!raw) {
    throw httpError(401, 'SPEEDTEST_SESSION_EXPIRED', 'The speed-test session has expired. Start a new test.');
  }

  let session: SpeedTestSession;

  try {
    session = JSON.parse(raw) as SpeedTestSession;
  } catch {
    throw httpError(401, 'SPEEDTEST_SESSION_INVALID', 'The speed-test session is invalid.');
  }

  if (session.userId !== userId || session.orgId !== orgId) {
    throw httpError(403, 'SPEEDTEST_SESSION_FORBIDDEN', 'This speed-test session does not belong to your account.');
  }

  return session;
}

export default async function speedTestRoutes(app: FastifyInstance) {
  const authenticated = requirePermission('monitoring:read');

  app.post('/speed-tests/start', {
    preHandler: authenticated,
    config: limit(10),
  }, async (req, reply) => {
    const user = req.auth!.user;
    const orgId = await requireFastEntitlement(user);
    const token = randomUUID();

    await redis.set(
      `spfast:speedtest:${token}`,
      JSON.stringify({ userId: user.id, orgId }),
      'EX',
      SESSION_TTL,
    );

    return reply.code(201).send({
      token,
      expiresInSeconds: SESSION_TTL,
      downloadBytes: DOWNLOAD_BYTES,
      uploadBytes: UPLOAD_BYTES,
    });
  });

  app.get<{ Querystring: { token: string } }>('/speed-tests/ping', {
    preHandler: authenticated,
    config: limit(30),
  }, async (req) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) {
      throw httpError(400, 'VALIDATION_ERROR', 'Invalid speed-test session token.');
    }

    const orgId = await requireFastEntitlement(req.auth!.user);
    await getSession(parsed.data.token, req.auth!.user.id, orgId);

    return { status: 'ok', observedAt: new Date().toISOString() };
  });

  app.get<{ Querystring: { token: string } }>('/speed-tests/download', {
    preHandler: authenticated,
    config: limit(20),
  }, async (req, reply) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) {
      throw httpError(400, 'VALIDATION_ERROR', 'Invalid speed-test session token.');
    }

    const orgId = await requireFastEntitlement(req.auth!.user);
    await getSession(parsed.data.token, req.auth!.user.id, orgId);

    return reply
      .header('Content-Type', 'application/octet-stream')
      .header('Content-Length', DOWNLOAD_BYTES)
      .header('Cache-Control', 'no-store, no-cache, must-revalidate')
      .send(downloadPayload);
  });

  app.post('/speed-tests/upload', {
    preHandler: authenticated,
    bodyLimit: 6 * 1024 * 1024,
    config: limit(10),
  }, async (req) => {
    const parsed = uploadSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'VALIDATION_ERROR', 'Invalid speed-test upload.');
    }

    const orgId = await requireFastEntitlement(req.auth!.user);
    await getSession(parsed.data.token, req.auth!.user.id, orgId);

    return {
      status: 'received',
      bytes: Buffer.byteLength(parsed.data.payload, 'utf8'),
    };
  });

  app.post('/speed-tests/submit', {
    preHandler: authenticated,
    config: limit(10),
  }, async (req, reply) => {
    const parsed = resultSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'VALIDATION_ERROR', 'Invalid speed-test measurements.');
    }

    const user = req.auth!.user;
    const orgId = await requireFastEntitlement(user);

    const key = `spfast:speedtest:${parsed.data.token}`;
    const raw = await redis.get(key);

    if (!raw) {
      throw httpError(401, 'SPEEDTEST_SESSION_EXPIRED', 'The speed-test session has expired or was already submitted.');
    }

    let session: SpeedTestSession;

    try {
      session = JSON.parse(raw) as SpeedTestSession;
    } catch {
      throw httpError(401, 'SPEEDTEST_SESSION_INVALID', 'The speed-test session is invalid.');
    }

    if (session.userId !== user.id || session.orgId !== orgId) {
      throw httpError(403, 'SPEEDTEST_SESSION_FORBIDDEN', 'This speed-test session does not belong to your account.');
    }

    const consumed = await redis.eval(
      "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end",
      1,
      key,
      raw,
    );

    if (consumed !== 1) {
      throw httpError(401, 'SPEEDTEST_SESSION_EXPIRED', 'The speed-test session has expired or was already submitted.');
    }

    const result = await prisma.spFastSpeedTest.create({
      data: {
        orgId,
        userId: user.id,
        downloadMbps: parsed.data.downloadMbps,
        uploadMbps: parsed.data.uploadMbps,
        latencyMs: parsed.data.latencyMs,
        jitterMs: parsed.data.jitterMs,
      },
    });

    await audit(req, {
      action: 'speedtest.completed',
      actorId: user.id,
      orgId,
      targetType: 'SpFastSpeedTest',
      targetId: result.id,
    });

    return reply.code(201).send({ result });
  });
}