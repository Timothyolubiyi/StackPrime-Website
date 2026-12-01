import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { renderAssessmentReport } from '../src/lib/assessment-report.js';

const now = new Date();
const earlier = new Date(now.getTime() - 45 * 60 * 1000);

const host = {
  id: 'qa-host-001',
  kind: 'HOST',
  identifier: '192.0.2.10',
  hostname: 'qa-web-server',
  ipAddress: '192.0.2.10',
  metadata: { source: 'synthetic-local-preview' },
};

const service = {
  id: 'qa-service-001',
  kind: 'NETWORK_SERVICE',
  identifier: '192.0.2.10:443',
  hostname: 'qa-web-server',
  ipAddress: '192.0.2.10',
  metadata: {
    port: 443,
    protocol: 'tcp',
    service: 'https',
    discovery: 'TCP connection check',
  },
};

const findings = [
  {
    id: 'qa-finding-001',
    title: '[QA] Critical severity example',
    severity: 'CRITICAL',
    validation: 'UNVERIFIED',
    status: 'OPEN',
    cvssScore: 9.8,
    cve: 'CVE-2099-0001',
    description: 'Synthetic critical finding used to review report layout.',
    impact: 'Potential severe impact if independently confirmed.',
    evidence: { source: 'synthetic-local-preview', detail: 'Illustrative evidence only.' },
    remediation: 'Validate the condition and apply the appropriate security fix.',
    assetId: host.id,
    asset: host,
    createdAt: now,
  },
  {
    id: 'qa-finding-002',
    title: '[QA] High severity example',
    severity: 'HIGH',
    validation: 'STRONGLY_INDICATED',
    status: 'OPEN',
    cvssScore: 7.5,
    cve: null,
    description: 'Synthetic high severity finding for visual QA.',
    impact: 'Potential exposure requiring investigation.',
    evidence: { source: 'synthetic-local-preview', detail: 'Illustrative evidence only.' },
    remediation: 'Review the affected configuration and implement appropriate controls.',
    assetId: service.id,
    asset: service,
    createdAt: now,
  },
  {
    id: 'qa-finding-003',
    title: '[QA] Medium severity example',
    severity: 'MEDIUM',
    validation: 'CONFIRMED',
    status: 'IN_PROGRESS',
    cvssScore: 5.4,
    cve: null,
    description: 'Synthetic medium severity finding.',
    impact: 'Moderate security exposure.',
    evidence: { source: 'synthetic-local-preview', detail: 'Illustrative evidence only.' },
    remediation: 'Apply the recommended configuration improvement.',
    assetId: host.id,
    asset: host,
    createdAt: now,
  },
  {
    id: 'qa-finding-004',
    title: '[QA] Low severity example',
    severity: 'LOW',
    validation: 'FALSE_POSITIVE',
    status: 'CLOSED',
    cvssScore: 2.1,
    cve: null,
    description: 'Synthetic low severity finding.',
    impact: 'Limited potential impact.',
    evidence: { source: 'synthetic-local-preview', detail: 'Illustrative evidence only.' },
    remediation: 'No remediation required for this illustrative false positive.',
    assetId: host.id,
    asset: host,
    createdAt: now,
  },
  {
    id: 'qa-finding-005',
    title: '[QA] Informational network service observation',
    severity: 'INFO',
    validation: 'UNVERIFIED',
    status: 'OPEN',
    cvssScore: null,
    cve: null,
    description: 'A TCP connection was accepted on the configured discovery port. This confirms reachability only and does not establish a vulnerability.',
    impact: null,
    evidence: {
      source: 'synthetic-local-preview',
      ip: '192.0.2.10',
      port: 443,
      protocol: 'tcp',
      connection: 'accepted',
    },
    remediation: 'Confirm the service is required and restrict access according to policy.',
    assetId: service.id,
    asset: service,
    createdAt: now,
  },
];

const assessment = {
  title: 'Synthetic Security Assessment - PDF Design Preview',
  description: 'A synthetic assessment used exclusively to inspect the StackPrime VAS PDF report design. No scan was performed and no real vulnerabilities are represented.',
  status: 'COMPLETED',
  profile: 'SAFE_DISCOVERY',
  scope: {
    targets: ['192.0.2.10'],
    exclusions: [],
    notes: 'Synthetic preview data only. No network activity was performed.',
  },
  authorizationReference: 'SP-LOCAL-QA-2026-001',
  authorizedAt: earlier,
  startedAt: earlier,
  completedAt: now,
  createdAt: earlier,
  assets: [host, service],
  findings,
  jobs: [
    {
      id: 'qa-job-001',
      status: 'COMPLETED',
      profile: 'SAFE_DISCOVERY',
      startedAt: earlier,
      completedAt: now,
    },
  ],
};

const pdf = await renderAssessmentReport(assessment);

const outputPath = resolve(
  process.cwd(),
  'tmp',
  'report-preview',
  'stackprime-vas-professional-report-preview.pdf',
);

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, pdf);

console.log('\nLOCAL PDF PREVIEW GENERATED');
console.log(`File: ${outputPath}`);
console.log(`Size: ${pdf.length.toLocaleString()} bytes`);
console.log('Database access: none');
console.log('Network scan: none');
console.log('Production changes: none');
