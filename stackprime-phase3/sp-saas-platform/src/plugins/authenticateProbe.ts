import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { safeEqualHex, sha256 } from '../lib/crypto.js';
import { prisma } from '../lib/db.js';

export type ProbeIdentity =
  | { kind: 'REGIONAL'; id: string; orgId: null; regionId: string; regionCode: string }
  | { kind: 'PRIVATE'; id: string; orgId: string; regionId: null; regionCode: null };

declare module 'fastify' {
  interface FastifyRequest { probe: ProbeIdentity | null }
}

/** Probe credentials are separate from customer Device credentials. */
export const authenticateProbe: preHandlerAsyncHookHandler = async function (req: FastifyRequest, reply: FastifyReply) {
  const header = req.headers.authorization ?? '';
  const regional = header.startsWith('RegionalProbe ');
  const privateProbe = header.startsWith('PrivateProbe ');
  if (!regional && !privateProbe) {
    return reply.code(401).send({ code: 'UNAUTHENTICATED', message: 'Probe credential required.' });
  }

  const raw = header.slice(regional ? 14 : 13).trim();
  const dot = raw.indexOf('.');
  if (dot < 1 || dot === raw.length - 1) {
    return reply.code(401).send({ code: 'UNAUTHENTICATED', message: 'Probe credential is not valid.' });
  }
  const id = raw.slice(0, dot);
  const secretHash = sha256(raw.slice(dot + 1));

  if (regional) {
    const node = await prisma.probeNode.findUnique({ where: { id }, include: { region: true } });
    if (!node || !safeEqualHex(secretHash, node.credentialHash) || node.status !== 'ACTIVE' || !node.region.isActive) {
      return reply.code(401).send({ code: 'PROBE_REVOKED_OR_INVALID', message: 'Regional probe credential is invalid or inactive.' });
    }
    await prisma.probeNode.update({ where: { id }, data: { lastSeenAt: new Date() } });
    req.probe = { kind: 'REGIONAL', id: node.id, orgId: null, regionId: node.regionId, regionCode: node.region.code };
    return;
  }

  const node = await prisma.privateProbeNode.findUnique({ where: { id } });
  if (!node || !safeEqualHex(secretHash, node.credentialHash) || node.status !== 'ACTIVE' || node.revokedAt) {
    return reply.code(401).send({ code: 'PROBE_REVOKED_OR_INVALID', message: 'Private probe credential is invalid or inactive.' });
  }
  await prisma.privateProbeNode.update({ where: { id }, data: { lastSeenAt: new Date() } });
  req.probe = { kind: 'PRIVATE', id: node.id, orgId: node.orgId, regionId: null, regionCode: null };
};
