import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/lib/db.js';
import { redis } from '../src/lib/redis.js';
import { addMember, call as rawCall, createOrg, createUser, grant, type TestUser } from './helpers.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp();
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
  redis.disconnect();
});

const call = (
  user: TestUser | null,
  method: 'GET' | 'POST',
  url: string,
  payload?: object,
) => rawCall(app, user, method, url, payload);

async function spVasProduct() {
  const product = await prisma.product.upsert({
    where: { slug: 'sp-vas' },
    update: {},
    create: {
      slug: 'sp-vas',
      name: 'SP VAS Premium',
      tagline: 'Vulnerability assessment without the limits',
      description: 'Assessment test fixture.',
      launchUrl: null,
      sortOrder: 10,
      features: [
        'Assessment execution',
        'Branded PDF reports',
      ],
    },
  });

  const plan = await prisma.plan.upsert({
    where: { productId_code: { productId: product.id, code: 'premium-monthly' } },
    update: {},
    create: {
      productId: product.id,
      code: 'premium-monthly',
      name: 'Premium (monthly)',
      billingModel: 'SUBSCRIPTION',
      interval: 'MONTH',
    },
  });

  return { product, plan };
}

async function setup(withEntitlement = true) {
  const { owner, orgId } = await createOrg(app);
  const itAdmin = await createUser(app);
  await addMember(app, owner, itAdmin, ['IT_ADMIN']);

  const standard = await createUser(app);
  await addMember(app, owner, standard, ['STANDARD_USER']);

  const auditor = await createUser(app);
  await addMember(app, owner, auditor, ['AUDITOR']);

  const { product, plan } = await spVasProduct();
  const entitlement = withEntitlement
    ? await grant({ orgId }, product.id, plan.id)
    : null;

  return { owner, itAdmin, standard, auditor, orgId, product, plan, entitlement };
}

const validDraft = {
  title: 'Authorised infrastructure assessment',
  description: 'Test assessment for the organisation network.',
  scope: {
    targets: ['192.0.2.10', 'host.example.test'],
    exclusions: ['192.0.2.20'],
    notes: 'Only assess the listed authorised assets.',
  },
  profile: 'SAFE_DISCOVERY',
};

async function createDraft(user: TestUser, payload: object = validDraft) {
  return call(user, 'POST', '/v1/assessments', payload);
}

async function authorise(user: TestUser, id: string) {
  return call(user, 'POST', `/v1/assessments/${id}/authorize`, {
    authorizationReference: 'AUTH-TEST-2026-001',
    confirmAuthorization: true,
  });
}

describe('assessment access and scope', () => {
  it('creates drafts for authorised roles without starting a scan', async () => {
    const t = await setup();
    const result = await createDraft(t.itAdmin);

    expect(result.statusCode).toBe(201);
    expect(result.json().assessment).toMatchObject({
      title: validDraft.title,
      status: 'DRAFT',
      profile: 'SAFE_DISCOVERY',
      scope: validDraft.scope,
    });

    const id = result.json().assessment.id as string;
    expect(await prisma.assessmentJob.count({ where: { assessmentId: id } })).toBe(0);

    expect((await createDraft(t.standard)).statusCode).toBe(403);
    expect((await createDraft(t.auditor)).statusCode).toBe(403);
  });

  it('rejects wildcard, unrestricted, duplicate and malformed targets', async () => {
    const t = await setup();

    const cases = [
      { targets: ['192.0.2.10', '*'] },
      { targets: ['0.0.0.0/0'] },
      { targets: ['::/0'] },
      { targets: ['192.0.2.10', '192.0.2.10'] },
      { targets: ['https://example.test/path'] },
      { targets: [] },
    ];

    for (const scope of cases) {
      const result = await createDraft(t.itAdmin, {
        title: validDraft.title,
        scope,
        profile: 'SAFE_DISCOVERY',
      });
      expect(result.statusCode).toBe(400);
    }
  });

  it('lists only the current organisation assessments and hides another organisation records', async () => {
    const t = await setup();
    const created = await createDraft(t.owner);
    expect(created.statusCode).toBe(201);

    const id = created.json().assessment.id as string;
    const ownList = await call(t.standard, 'GET', '/v1/assessments');
    expect(ownList.statusCode).toBe(200);
    expect(ownList.json().assessments).toHaveLength(1);

    const { owner: stranger } = await createOrg(app, 'Other Assessment Org');
    const otherList = await call(stranger, 'GET', '/v1/assessments');
    expect(otherList.statusCode).toBe(200);
    expect(otherList.json().assessments).toHaveLength(0);

    const hidden = await call(stranger, 'GET', `/v1/assessments/${id}`);
    expect(hidden.statusCode).toBe(404);
  });

  it('allows standard users to read assessments but not manage them', async () => {
    const t = await setup();
    const created = await createDraft(t.owner);
    const id = created.json().assessment.id as string;

    expect((await call(t.standard, 'GET', `/v1/assessments/${id}`)).statusCode).toBe(200);
    expect((await authorise(t.standard, id)).statusCode).toBe(403);
  });
});

describe('assessment authorisation and execution queue', () => {
  it('requires explicit authorisation before queueing and records the job', async () => {
    const t = await setup(true);
    const created = await createDraft(t.itAdmin);
    const id = created.json().assessment.id as string;

    const premature = await call(t.itAdmin, 'POST', `/v1/assessments/${id}/queue`);
    expect(premature.statusCode).toBe(409);
    expect(premature.json().code).toBe('ASSESSMENT_NOT_AUTHORIZED');

    const approval = await authorise(t.itAdmin, id);
    expect(approval.statusCode).toBe(200);
    expect(approval.json().status).toBe('AUTHORIZED');

    const queued = await call(t.itAdmin, 'POST', `/v1/assessments/${id}/queue`);
    expect(queued.statusCode).toBe(200);
    expect(queued.json().job.status).toBe('QUEUED');

    const stored = await prisma.assessment.findFirstOrThrow({ where: { id, orgId: t.orgId } });
    expect(stored).toMatchObject({
      status: 'QUEUED',
      authorizedById: (await prisma.user.findUniqueOrThrow({ where: { email: t.itAdmin.email } })).id,
      authorizationReference: 'AUTH-TEST-2026-001',
    });

    const jobs = await prisma.assessmentJob.findMany({ where: { assessmentId: id } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      orgId: t.orgId,
      status: 'QUEUED',
      profile: 'SAFE_DISCOVERY',
      scope: validDraft.scope,
    });
  });

  it('does not queue without an active SP VAS entitlement', async () => {
    const t = await setup(false);
    const created = await createDraft(t.owner);
    const id = created.json().assessment.id as string;

    expect((await authorise(t.owner, id)).statusCode).toBe(200);

    const result = await call(t.owner, 'POST', `/v1/assessments/${id}/queue`);
    expect(result.statusCode).toBe(409);
    expect(result.json().code).toBe('NOT_ENTITLED');
    expect(await prisma.assessmentJob.count({ where: { assessmentId: id } })).toBe(0);
  });

  it('does not allow repeated authorisation or queueing', async () => {
    const t = await setup(true);
    const created = await createDraft(t.owner);
    const id = created.json().assessment.id as string;

    expect((await authorise(t.owner, id)).statusCode).toBe(200);

    const repeatedApproval = await authorise(t.owner, id);
    expect(repeatedApproval.statusCode).toBe(409);

    expect((await call(t.owner, 'POST', `/v1/assessments/${id}/queue`)).statusCode).toBe(200);

    const repeatedQueue = await call(t.owner, 'POST', `/v1/assessments/${id}/queue`);
    expect(repeatedQueue.statusCode).toBe(409);
    expect(await prisma.assessmentJob.count({ where: { assessmentId: id } })).toBe(1);
  });

  it('allows cancellation of a draft and prevents subsequent authorisation', async () => {
    const t = await setup();
    const created = await createDraft(t.owner);
    const id = created.json().assessment.id as string;

    const cancelled = await call(t.owner, 'POST', `/v1/assessments/${id}/cancel`);
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().status).toBe('CANCELLED');

    expect((await authorise(t.owner, id)).statusCode).toBe(409);
  });

  it('does not expose or modify another organisation assessment through management endpoints', async () => {
    const t = await setup();
    const created = await createDraft(t.owner);
    const id = created.json().assessment.id as string;
    const { owner: stranger } = await createOrg(app, 'Unauthorised Assessment Org');

    const approval = await authorise(stranger, id);
    expect(approval.statusCode).toBe(409);

    const queue = await call(stranger, 'POST', `/v1/assessments/${id}/queue`);
    expect(queue.statusCode).toBe(409);

    const stored = await prisma.assessment.findUniqueOrThrow({ where: { id } });
    expect(stored.status).toBe('DRAFT');
    expect(await prisma.assessmentJob.count({ where: { assessmentId: id } })).toBe(0);
  });
});