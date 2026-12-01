import { prisma } from '../src/lib/db.js';
import { hashPassword } from '../src/lib/crypto.js';

const databaseUrl = process.env.DATABASE_URL;
if (process.env.NODE_ENV !== 'development' || !databaseUrl) {
  throw new Error('SAFETY STOP: development environment and DATABASE_URL are required.');
}

const db = new URL(databaseUrl);
if (!['localhost', '127.0.0.1'].includes(db.hostname) ||
    db.pathname.replace(/^\//, '') !== 'sp_saas') {
  throw new Error('SAFETY STOP: this script only permits localhost database sp_saas.');
}

const email = 'spvas.local.qa@example.com';
const password = process.env.LOCAL_QA_PASSWORD;
if (!password || password.length < 12) {
  throw new Error('Provide a local QA password of at least 12 characters.');
}

const orgName = 'StackPrime Local QA';
const assessmentTitle = 'SYNTHETIC QA - SP VAS Report Workflow';

try {
  const passwordHash = await hashPassword(password);

  const result = await prisma.$transaction(async (tx) => {
    let org = await tx.org.findFirst({ where: { name: orgName } });
    if (!org) {
      org = await tx.org.create({ data: { name: orgName } });
    }

    const user = await tx.user.upsert({
      where: { email },
      create: {
        email,
        name: 'SP VAS Local QA',
        passwordHash,
        emailVerifiedAt: new Date(),
        orgId: org.id,
        roles: ['IT_ADMIN'],
        mfaEnabled: false,
        isStaff: false,
        isPlatformOwner: false,
      },
      update: {
        name: 'SP VAS Local QA',
        passwordHash,
        emailVerifiedAt: new Date(),
        orgId: org.id,
        roles: ['IT_ADMIN'],
        mfaEnabled: false,
        isStaff: false,
        isPlatformOwner: false,
      },
    });

    let assessment = await tx.assessment.findFirst({
      where: { orgId: org.id, title: assessmentTitle },
    });

    const scope = {
      targets: ['127.0.0.1'],
      exclusions: [],
      notes: 'Synthetic local QA fixture. No scan was performed.',
    };

    if (!assessment) {
      assessment = await tx.assessment.create({
        data: {
          orgId: org.id,
          createdById: user.id,
          title: assessmentTitle,
          description: 'Synthetic data for validating Findings, Reports, PDF generation and downloads.',
          status: 'COMPLETED',
          scope,
          profile: 'SAFE_DISCOVERY',
          startedAt: new Date(),
          completedAt: new Date(),
        },
      });
    }

    let job = await tx.assessmentJob.findFirst({
      where: { assessmentId: assessment.id },
    });

    if (!job) {
      job = await tx.assessmentJob.create({
        data: {
          orgId: org.id,
          assessmentId: assessment.id,
          status: 'COMPLETED',
          profile: 'SAFE_DISCOVERY',
          scope,
          startedAt: new Date(),
          completedAt: new Date(),
          resultSubmittedAt: new Date(),
        },
      });
    }

    const assetDefinitions = [
      { kind: 'HOST', identifier: '127.0.0.1', hostname: 'localhost', ipAddress: '127.0.0.1' },
      { kind: 'SERVICE', identifier: 'localhost:4000', hostname: 'localhost', ipAddress: '127.0.0.1' },
    ];

    const assets = [];
    for (const definition of assetDefinitions) {
      const asset = await tx.assessmentAsset.upsert({
        where: {
          assessmentId_kind_identifier: {
            assessmentId: assessment.id,
            kind: definition.kind,
            identifier: definition.identifier,
          },
        },
        create: {
          orgId: org.id,
          assessmentId: assessment.id,
          ...definition,
          metadata: { source: 'synthetic-local-qa' },
        },
        update: {
          hostname: definition.hostname,
          ipAddress: definition.ipAddress,
          metadata: { source: 'synthetic-local-qa' },
        },
      });
      assets.push(asset);
    }

    const [hostAsset, serviceAsset] = assets;

    if (!hostAsset || !serviceAsset) {
      throw new Error('Expected two local QA assets.');
    }

    const findingDefinitions = [
      {
        title: '[TEST] Sample high-severity finding',
        description: 'Synthetic finding used to validate severity, evidence and remediation rendering.',
        severity: 'HIGH' as const,
        validation: 'UNVERIFIED' as const,
        cvssScore: 7.5,
        cve: null,
        assetId: hostAsset.id,
        remediation: 'This is test data. No remediation action is required.',
        evidence: { source: 'synthetic-local-qa', detail: 'Example evidence record.' },
      },
      {
        title: '[TEST] Sample medium-severity finding',
        description: 'Synthetic finding used to validate report content and asset association.',
        severity: 'MEDIUM' as const,
        validation: 'STRONGLY_INDICATED' as const,
        cvssScore: 5.4,
        cve: null,
        assetId: serviceAsset.id,
        remediation: 'This is test data. No remediation action is required.',
        evidence: { source: 'synthetic-local-qa', detail: 'Example service evidence.' },
      },
      {
        title: '[TEST] Informational observation',
        description: 'Synthetic informational observation for report completeness testing.',
        severity: 'INFO' as const,
        validation: 'CONFIRMED' as const,
        cvssScore: null,
        cve: null,
        assetId: hostAsset.id,
        remediation: 'No action required. This is test data.',
        evidence: { source: 'synthetic-local-qa', detail: 'Example informational evidence.' },
      },
    ];

    for (const finding of findingDefinitions) {
      const existing = await tx.assessmentFinding.findFirst({
        where: { assessmentId: assessment.id, title: finding.title },
      });

      const data = {
        orgId: org.id,
        assessmentId: assessment.id,
        assetId: finding.assetId,
        title: finding.title,
        description: finding.description,
        severity: finding.severity,
        validation: finding.validation,
        status: 'OPEN' as const,
        cvssScore: finding.cvssScore,
        cve: finding.cve,
        remediation: finding.remediation,
        evidence: finding.evidence,
      };

      if (existing) {
        await tx.assessmentFinding.update({ where: { id: existing.id }, data });
      } else {
        await tx.assessmentFinding.create({ data });
      }
    }

    return {
      organisation: org.name,
      organisationId: org.id,
      email: user.email,
      assessmentId: assessment.id,
      jobId: job.id,
      assets: assets.length,
      findings: findingDefinitions.length,
    };
  });

  console.log('\nLOCAL QA FIXTURE CREATED:');
  console.log(JSON.stringify(result, null, 2));
  console.log('\nAll assessment findings are synthetic. No scan was performed.');
} finally {
  await prisma.$disconnect();
}

