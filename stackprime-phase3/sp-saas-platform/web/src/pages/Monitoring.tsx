import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import {
  Badge, Button, Empty, Field, Loaded, Notice, Page, Panel, useAction, useLoad,
} from '../ui';

type Check = {
  id: string;
  protocol: string;
  intervalSeconds: number;
  timeoutMs: number;
  enabled: boolean;
  createdAt: string;
};

type Target = {
  id: string;
  name: string;
  type: string;
  address: string;
  status: string;
  createdAt: string;
  checks: Check[];
};

type Measurement = {
  id: string;
  sourceType: string;
  sourceId: string;
  regionCode: string | null;
  observedAt: string;
  latencyMs: number | null;
  jitterMs: number | null;
  packetLossPct: number | null;
  availabilityPct: number | null;
  downloadMbps: number | null;
  uploadMbps: number | null;
  errorCode: string | null;
  target: { id: string; name: string; type: string; address: string };
  run: { id: string; status: string; error: string | null; completedAt: string | null };
};

type MonitoringReport = {
  id: string;
  title: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  eventCount: number;
  createdAt: string;
  download: { url: string; expiresInSeconds: number };
};

type Metric =
  | 'LATENCY_MS'
  | 'JITTER_MS'
  | 'PACKET_LOSS_PCT'
  | 'AVAILABILITY_PCT'
  | 'DOWNLOAD_MBPS'
  | 'UPLOAD_MBPS';

type Operator = 'GT' | 'GTE' | 'LT' | 'LTE' | 'EQ';

type AlertPolicy = {
  id: string;
  metric: Metric;
  operator: Operator;
  threshold: number;
  durationSeconds: number;
  enabled: boolean;
  createdAt: string;
  target: { id: string; name: string; address: string } | null;
  _count: { incidents: number };
};

type Incident = {
  id: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  openedAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  details: unknown;
  target: { id: string; name: string; address: string };
  policy: {
    id: string;
    metric: Metric;
    operator: Operator;
    threshold: number;
    durationSeconds: number;
  };
};

type SharedProbe = {
  id: string;
  name: string;
  status: string;
  lastSeenAt: string | null;
  createdAt: string;
  region: { code: string; name: string; isActive: boolean };
  _count: { assignments: number };
};

type PrivateProbe = {
  id: string;
  name: string;
  hostname: string;
  platform: string;
  arch: string;
  agentVersion: string;
  status: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  _count: { assignments: number };
};

type TargetType = 'WEBSITE' | 'HOST' | 'IP_ADDRESS' | 'SERVICE';
type Protocol = 'HTTP' | 'HTTPS' | 'TCP' | 'ICMP' | 'DNS';

const dateText = (value: string | null) =>
  value ? new Date(value).toLocaleString() : 'Never';

const metricLabel: Record<Metric, string> = {
  LATENCY_MS: 'Latency (ms)',
  JITTER_MS: 'Jitter (ms)',
  PACKET_LOSS_PCT: 'Packet loss (%)',
  AVAILABILITY_PCT: 'Availability (%)',
  DOWNLOAD_MBPS: 'Download (Mbps)',
  UPLOAD_MBPS: 'Upload (Mbps)',
};

const operatorLabel: Record<Operator, string> = {
  GT: 'Greater than',
  GTE: 'Greater than or equal',
  LT: 'Less than',
  LTE: 'Less than or equal',
  EQ: 'Equal to',
};

const valueText = (value: number | null, suffix = '') =>
  value === null || value === undefined ? '—' : `${value}${suffix}`;

export function Monitoring() {
  const { me, can } = useAuth();

  const targets = useLoad(
    () => api<{ targets: Target[] }>('/v1/monitoring/targets'),
    [],
  );
  const measurements = useLoad(
    () => api<{ measurements: Measurement[] }>('/v1/monitoring/measurements?take=100'),
    [],
  );
  const reports = useLoad(
    () => api<{ reports: MonitoringReport[] }>('/v1/monitoring/reports'),
    [],
  );
  const policies = useLoad(
    () => api<{ policies: AlertPolicy[] }>('/v1/monitoring/alerts/policies'),
    [],
  );
  const incidents = useLoad(
    () => api<{ incidents: Incident[] }>('/v1/monitoring/incidents?take=100'),
    [],
  );
  const probes = useLoad(
    () => api<{ sharedRegionalProbes: SharedProbe[]; privateProbes: PrivateProbe[] }>(
      '/v1/monitoring/probes',
    ),
    [],
  );

  const createTarget = useAction();
  const createCheck = useAction();
  const generateReport = useAction();
  const createPolicy = useAction();
  const policyAction = useAction();
  const incidentAction = useAction();

  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [type, setType] = useState<TargetType>('WEBSITE');
  const [selectedTarget, setSelectedTarget] = useState('');
  const [protocol, setProtocol] = useState<Protocol>('HTTPS');
  const [intervalSeconds, setIntervalSeconds] = useState(60);
  const [timeoutMs, setTimeoutMs] = useState(5000);

  const [reportTarget, setReportTarget] = useState('');
  const [reportUrl, setReportUrl] = useState('');
  const [reportName, setReportName] = useState('');

  const [policyTarget, setPolicyTarget] = useState('');
  const [policyMetric, setPolicyMetric] = useState<Metric>('LATENCY_MS');
  const [policyOperator, setPolicyOperator] = useState<Operator>('GT');
  const [policyThreshold, setPolicyThreshold] = useState(200);
  const [policyDuration, setPolicyDuration] = useState(0);

  const [incidentStatus, setIncidentStatus] = useState('');
  const [measurementTarget, setMeasurementTarget] = useState('');

  const mayRead = can('monitoring:read');
  const mayManage = can('monitoring:manage');

  function refreshMonitoring() {
    targets.reload();
    measurements.reload();
    reports.reload();
    policies.reload();
    incidents.reload();
    probes.reload();
  }

  async function submitTarget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await createTarget.run(() =>
      api<{ target: Target }>('/v1/monitoring/targets', {
        method: 'POST',
        body: { name, address, type },
      }),
    );
    if (result) {
      setName('');
      setAddress('');
      targets.reload();
    }
  }

  async function submitCheck(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTarget) return;

    const result = await createCheck.run(() =>
      api<{ check: Check }>(
        `/v1/monitoring/targets/${encodeURIComponent(selectedTarget)}/checks`,
        {
          method: 'POST',
          body: { protocol, intervalSeconds, timeoutMs },
        },
      ),
    );
    if (result) targets.reload();
  }

  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setReportUrl('');

    const result = await generateReport.run(() =>
      api<{
        report: { id: string; title: string; filename: string; sizeBytes: number; eventCount: number };
        download: { url: string; expiresInSeconds: number };
      }>('/v1/monitoring/reports', {
        method: 'POST',
        body: reportTarget ? { targetId: reportTarget } : {},
      }),
    );

    if (result) {
      setReportName(result.report.filename);
      setReportUrl(result.download.url);
      reports.reload();
    }
  }

  async function submitPolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const result = await createPolicy.run(() =>
      api<{ policy: AlertPolicy }>('/v1/monitoring/alerts/policies', {
        method: 'POST',
        body: {
          targetId: policyTarget || null,
          metric: policyMetric,
          operator: policyOperator,
          threshold: policyThreshold,
          durationSeconds: policyDuration,
        },
      }),
    );

    if (result) {
      policies.reload();
      setPolicyThreshold(200);
      setPolicyDuration(0);
    }
  }

  async function togglePolicy(policy: AlertPolicy) {
    const result = await policyAction.run(() =>
      api<{ policy: AlertPolicy }>(
        `/v1/monitoring/alerts/policies/${encodeURIComponent(policy.id)}`,
        {
          method: 'PATCH',
          body: { enabled: !policy.enabled },
        },
      ),
    );
    if (result) policies.reload();
  }

  async function updateIncident(
    incident: Incident,
    action: 'acknowledge' | 'resolve',
  ) {
    const result = await incidentAction.run(() =>
      api<{ incident: Incident }>(
        `/v1/monitoring/incidents/${encodeURIComponent(incident.id)}/${action}`,
        { method: 'POST' },
      ),
    );
    if (result) incidents.reload();
  }

  if (!me?.org) {
    return (
      <Page title="SP Fast Monitoring" intro="Monitoring requires an organisation.">
        <Notice kind="warn">
          <a href="/organisation">Create or join an organisation</a> before configuring monitoring.
        </Notice>
      </Page>
    );
  }

  if (!mayRead) {
    return (
      <Page title="SP Fast Monitoring">
        <Notice kind="warn">Your organisation role does not have permission to view monitoring.</Notice>
      </Page>
    );
  }

  const targetRows = targets.data?.targets ?? [];
  const measurementRows = (measurements.data?.measurements ?? []).filter(
    (item) => !measurementTarget || item.target.id === measurementTarget,
  );
  const incidentRows = (incidents.data?.incidents ?? []).filter(
    (item) => !incidentStatus || item.status === incidentStatus,
  );
  const totalChecks = targetRows.reduce((count, target) => count + target.checks.length, 0);
  const openIncidents = (incidents.data?.incidents ?? []).filter(
    (incident) => incident.status === 'OPEN',
  ).length;

  return (
    <Page
      title="SP Fast Enterprise Monitoring"
      intro={`Organisation: ${me.org.name}. Monitor targets, performance history, alerts, incidents, reports and probe infrastructure.`}
    >
      <div className="monitoring-summary">
        <div className="monitoring-stat">
          <span>Configured targets</span>
          <strong>{targets.data?.targets.length ?? '—'}</strong>
        </div>
        <div className="monitoring-stat">
          <span>Configured checks</span>
          <strong>{targets.data ? totalChecks : '—'}</strong>
        </div>
        <div className="monitoring-stat">
          <span>Open incidents</span>
          <strong>{incidents.data ? openIncidents : '—'}</strong>
        </div>
        <div className="monitoring-stat">
          <span>Measurements loaded</span>
          <strong>{measurements.data?.measurements.length ?? '—'}</strong>
        </div>
      </div>

      <div className="row">
        <Button kind="quiet" small onClick={refreshMonitoring}>Refresh monitoring data</Button>
      </div>

      <Panel title="Monitoring targets" note="Targets registered to your organisation.">
        <Loaded state={targets}>
          {({ targets: rows }) =>
            rows.length === 0 ? (
              <Empty title="No monitoring targets configured">
                Add a target below to begin configuring checks.
              </Empty>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Target</th>
                      <th>Address</th>
                      <th>Type</th>
                      <th>Status</th>
                      <th>Checks</th>
                      <th>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((target) => (
                      <tr key={target.id}>
                        <td><strong>{target.name}</strong></td>
                        <td className="mono">{target.address}</td>
                        <td>{target.type.replace('_', ' ')}</td>
                        <td>
                          <Badge tone={target.status === 'ACTIVE' ? 'good' : 'neutral'}>
                            {target.status}
                          </Badge>
                        </td>
                        <td>{target.checks.length}</td>
                        <td>{dateText(target.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          }
        </Loaded>
      </Panel>

      {mayManage && (
        <div className="split">
          <Panel title="Add monitoring target">
            <form className="form wide" onSubmit={submitTarget}>
              <Field label="Target name">
                <input required minLength={2} maxLength={100} value={name}
                  onChange={(e) => setName(e.target.value)} placeholder="Production website" />
              </Field>
              <Field label="Target address">
                <input required maxLength={2048} value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="https://example.com or host/IP address" />
              </Field>
              <Field label="Target type">
                <select value={type} onChange={(e) => setType(e.target.value as TargetType)}>
                  <option value="WEBSITE">Website</option>
                  <option value="HOST">Host</option>
                  <option value="IP_ADDRESS">IP address</option>
                  <option value="SERVICE">Service</option>
                </select>
              </Field>
              {createTarget.error && <Notice kind="bad">{createTarget.error}</Notice>}
              <Button type="submit" busy={createTarget.busy}>Create target</Button>
            </form>
          </Panel>

          <Panel title="Configure monitoring check">
            <form className="form wide" onSubmit={submitCheck}>
              <Field label="Monitoring target">
                <select required value={selectedTarget}
                  onChange={(e) => setSelectedTarget(e.target.value)}>
                  <option value="">Select a target</option>
                  {targetRows.map((target) => (
                    <option key={target.id} value={target.id}>{target.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Protocol">
                <select value={protocol} onChange={(e) => setProtocol(e.target.value as Protocol)}>
                  <option value="HTTP">HTTP</option>
                  <option value="HTTPS">HTTPS</option>
                  <option value="TCP">TCP</option>
                  <option value="ICMP">ICMP</option>
                  <option value="DNS">DNS</option>
                </select>
              </Field>
              <Field label="Check interval (seconds)" hint="Allowed range: 15–86,400 seconds.">
                <input type="number" min={15} max={86400} required value={intervalSeconds}
                  onChange={(e) => setIntervalSeconds(Number(e.target.value))} />
              </Field>
              <Field label="Timeout (milliseconds)" hint="Allowed range: 500–120,000 milliseconds.">
                <input type="number" min={500} max={120000} required value={timeoutMs}
                  onChange={(e) => setTimeoutMs(Number(e.target.value))} />
              </Field>
              {createCheck.error && <Notice kind="bad">{createCheck.error}</Notice>}
              <Button type="submit" busy={createCheck.busy} disabled={!selectedTarget}>
                Create check
              </Button>
            </form>
          </Panel>
        </div>
      )}

      <Panel title="Configured checks" note="Configuration records do not prove successful probe execution.">
        <Loaded state={targets}>
          {({ targets: rows }) => {
            const checks = rows.flatMap((target) =>
              target.checks.map((check) => ({ ...check, targetName: target.name })),
            );
            return checks.length === 0 ? (
              <Empty title="No checks configured yet" />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Target</th>
                      <th>Protocol</th>
                      <th>Interval</th>
                      <th>Timeout</th>
                      <th>Enabled</th>
                    </tr>
                  </thead>
                  <tbody>
                    {checks.map((check) => (
                      <tr key={check.id}>
                        <td>{check.targetName}</td>
                        <td><Badge>{check.protocol}</Badge></td>
                        <td>{check.intervalSeconds}s</td>
                        <td>{check.timeoutMs}ms</td>
                        <td>
                          <Badge tone={check.enabled ? 'good' : 'neutral'}>
                            {check.enabled ? 'Enabled' : 'Disabled'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }}
        </Loaded>
      </Panel>

      <Panel title="Performance history" note="Latest 100 measurements returned by the organisation-scoped monitoring API.">
        <Field label="Filter by target">
          <select value={measurementTarget} onChange={(e) => setMeasurementTarget(e.target.value)}>
            <option value="">All targets</option>
            {targetRows.map((target) => (
              <option key={target.id} value={target.id}>{target.name}</option>
            ))}
          </select>
        </Field>
        <Loaded state={measurements}>
          {() => measurementRows.length === 0 ? (
            <Empty title="No measurements available">
              No measurement records match this view. Configured checks alone do not establish that monitoring probes are executing.
            </Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Observed</th>
                    <th>Target</th>
                    <th>Source</th>
                    <th>Region</th>
                    <th>Latency</th>
                    <th>Jitter</th>
                    <th>Packet loss</th>
                    <th>Availability</th>
                    <th>Download</th>
                    <th>Upload</th>
                    <th>Run</th>
                  </tr>
                </thead>
                <tbody>
                  {measurementRows.map((item) => (
                    <tr key={item.id}>
                      <td>{dateText(item.observedAt)}</td>
                      <td>{item.target.name}</td>
                      <td>{item.sourceType}</td>
                      <td>{item.regionCode ?? '—'}</td>
                      <td>{valueText(item.latencyMs, ' ms')}</td>
                      <td>{valueText(item.jitterMs, ' ms')}</td>
                      <td>{valueText(item.packetLossPct, '%')}</td>
                      <td>{valueText(item.availabilityPct, '%')}</td>
                      <td>{valueText(item.downloadMbps, ' Mbps')}</td>
                      <td>{valueText(item.uploadMbps, ' Mbps')}</td>
                      <td><Badge>{item.run.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Loaded>
        {measurements.error && <Notice kind="bad">{measurements.error}</Notice>}
      </Panel>

      <Panel title="Alert policies" note="Create and manage threshold policies for monitoring metrics.">
        <Loaded state={policies}>
          {({ policies: rows }) => rows.length === 0 ? (
            <Empty title="No alert policies configured" />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Target</th>
                    <th>Metric</th>
                    <th>Condition</th>
                    <th>Duration</th>
                    <th>Incidents</th>
                    <th>Status</th>
                    {mayManage && <th>Action</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((policy) => (
                    <tr key={policy.id}>
                      <td>{policy.target?.name ?? 'All targets'}</td>
                      <td>{metricLabel[policy.metric]}</td>
                      <td>{operatorLabel[policy.operator]} {policy.threshold}</td>
                      <td>{policy.durationSeconds}s</td>
                      <td>{policy._count.incidents}</td>
                      <td>
                        <Badge tone={policy.enabled ? 'good' : 'neutral'}>
                          {policy.enabled ? 'Enabled' : 'Disabled'}
                        </Badge>
                      </td>
                      {mayManage && (
                        <td>
                          <Button kind="quiet" small busy={policyAction.busy}
                            onClick={() => togglePolicy(policy)}>
                            {policy.enabled ? 'Disable' : 'Enable'}
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Loaded>

        {mayManage && (
          <form className="form wide" onSubmit={submitPolicy}>
            <h3>Create alert policy</h3>
            <Field label="Target">
              <select value={policyTarget} onChange={(e) => setPolicyTarget(e.target.value)}>
                <option value="">All organisation targets</option>
                {targetRows.map((target) => (
                  <option key={target.id} value={target.id}>{target.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Metric">
              <select value={policyMetric} onChange={(e) => setPolicyMetric(e.target.value as Metric)}>
                {Object.entries(metricLabel).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </Field>
            <Field label="Condition">
              <select value={policyOperator} onChange={(e) => setPolicyOperator(e.target.value as Operator)}>
                {Object.entries(operatorLabel).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </Field>
            <Field label="Threshold">
              <input type="number" step="any" required value={policyThreshold}
                onChange={(e) => setPolicyThreshold(Number(e.target.value))} />
            </Field>
            <Field label="Duration (seconds)" hint="Zero means no additional duration requirement in the policy record.">
              <input type="number" min={0} max={86400} required value={policyDuration}
                onChange={(e) => setPolicyDuration(Number(e.target.value))} />
            </Field>
            {createPolicy.error && <Notice kind="bad">{createPolicy.error}</Notice>}
            <Button type="submit" busy={createPolicy.busy}>Create alert policy</Button>
          </form>
        )}
      </Panel>

      <Panel title="Alert incidents" note="Review, acknowledge and resolve incidents belonging to your organisation.">
        <Field label="Incident status">
          <select value={incidentStatus} onChange={(e) => setIncidentStatus(e.target.value)}>
            <option value="">All statuses</option>
            <option value="OPEN">Open</option>
            <option value="ACKNOWLEDGED">Acknowledged</option>
            <option value="RESOLVED">Resolved</option>
          </select>
        </Field>
        <Loaded state={incidents}>
          {() => incidentRows.length === 0 ? (
            <Empty title="No incidents found" />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Opened</th>
                    <th>Target</th>
                    <th>Policy</th>
                    <th>Threshold</th>
                    <th>Status</th>
                    <th>Acknowledged</th>
                    <th>Resolved</th>
                    {mayManage && <th>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {incidentRows.map((incident) => (
                    <tr key={incident.id}>
                      <td>{dateText(incident.openedAt)}</td>
                      <td>{incident.target.name}</td>
                      <td>{metricLabel[incident.policy.metric]}</td>
                      <td>{operatorLabel[incident.policy.operator]} {incident.policy.threshold}</td>
                      <td><Badge tone={incident.status === 'OPEN' ? 'bad' : incident.status === 'RESOLVED' ? 'good' : 'neutral'}>{incident.status}</Badge></td>
                      <td>{dateText(incident.acknowledgedAt)}</td>
                      <td>{dateText(incident.resolvedAt)}</td>
                      {mayManage && (
                        <td>
                          {incident.status === 'OPEN' && (
                            <Button kind="quiet" small busy={incidentAction.busy}
                              onClick={() => updateIncident(incident, 'acknowledge')}>
                              Acknowledge
                            </Button>
                          )}
                          {incident.status !== 'RESOLVED' && (
                            <Button kind="quiet" small busy={incidentAction.busy}
                              onClick={() => updateIncident(incident, 'resolve')}>
                              Resolve
                            </Button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Loaded>
        {incidentAction.error && <Notice kind="bad">{incidentAction.error}</Notice>}
      </Panel>

      <Panel title="Probe infrastructure" note="Shared StackPrime regional probes and organisation-owned private probes are displayed separately.">
        <h3>Shared regional probes</h3>
        <Loaded state={probes}>
          {({ sharedRegionalProbes, privateProbes }) => (
            <>
              {sharedRegionalProbes.length === 0 ? (
                <Empty title="No active-region shared probes are listed" />
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Probe</th>
                        <th>Region</th>
                        <th>Region code</th>
                        <th>Status</th>
                        <th>Last seen</th>
                        <th>Assignments</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sharedRegionalProbes.map((probe) => (
                        <tr key={probe.id}>
                          <td>{probe.name}</td>
                          <td>{probe.region.name}</td>
                          <td>{probe.region.code}</td>
                          <td><Badge tone={probe.status === 'ACTIVE' ? 'good' : 'neutral'}>{probe.status}</Badge></td>
                          <td>{dateText(probe.lastSeenAt)}</td>
                          <td>{probe._count.assignments}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <h3>Organisation private probes</h3>
              {privateProbes.length === 0 ? (
                <Empty title="No private probes registered">
                  Customer-hosted private probes will appear here after enrolment.
                </Empty>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Hostname</th>
                        <th>Platform</th>
                        <th>Architecture</th>
                        <th>Agent version</th>
                        <th>Status</th>
                        <th>Last seen</th>
                        <th>Assignments</th>
                      </tr>
                    </thead>
                    <tbody>
                      {privateProbes.map((probe) => (
                        <tr key={probe.id}>
                          <td>{probe.name}</td>
                          <td>{probe.hostname}</td>
                          <td>{probe.platform}</td>
                          <td>{probe.arch}</td>
                          <td>{probe.agentVersion}</td>
                          <td>
                            <Badge tone={probe.revokedAt ? 'bad' : probe.status === 'ACTIVE' ? 'good' : 'neutral'}>
                              {probe.revokedAt ? 'REVOKED' : probe.status}
                            </Badge>
                          </td>
                          <td>{dateText(probe.lastSeenAt)}</td>
                          <td>{probe._count.assignments}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </Loaded>
      </Panel>

      <Panel title="Generate monitoring PDF report" note="Creates an event report for the last seven days. You can optionally restrict it to one target.">
        <form className="form wide" onSubmit={submitReport}>
          <Field label="Target filter">
            <select value={reportTarget} onChange={(e) => setReportTarget(e.target.value)}>
              <option value="">All organisation targets</option>
              {targetRows.map((target) => (
                <option key={target.id} value={target.id}>{target.name}</option>
              ))}
            </select>
          </Field>
          {generateReport.error && <Notice kind="bad">{generateReport.error}</Notice>}
          <Button type="submit" busy={generateReport.busy}>Generate PDF report</Button>
        </form>
        {reportUrl && (
          <Notice kind="good">
            Report generated: <strong>{reportName}</strong>
            {' '}<a href={reportUrl} target="_blank" rel="noopener noreferrer">Open PDF download</a>.
            <span className="small"> The signed download link expires according to the server policy.</span>
          </Notice>
        )}
      </Panel>

      <Panel title="Report history" note="Previously generated reports for this organisation. Download links are refreshed by the API when this list loads.">
        <Loaded state={reports}>
          {({ reports: rows }) => rows.length === 0 ? (
            <Empty title="No reports generated yet" />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Generated</th>
                    <th>Report</th>
                    <th>Filename</th>
                    <th>Events</th>
                    <th>Size</th>
                    <th>Download</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((report) => (
                    <tr key={report.id}>
                      <td>{dateText(report.createdAt)}</td>
                      <td>{report.title}</td>
                      <td>{report.filename}</td>
                      <td>{report.eventCount}</td>
                      <td>{(report.sizeBytes / 1024).toFixed(1)} KB</td>
                      <td>
                        <a href={report.download.url} target="_blank" rel="noopener noreferrer">
                          Download PDF
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Loaded>
      </Panel>

      {policyAction.error && <Notice kind="bad">{policyAction.error}</Notice>}
      {measurements.error && <Notice kind="bad">{measurements.error}</Notice>}
      {reports.error && <Notice kind="bad">{reports.error}</Notice>}
      {policies.error && <Notice kind="bad">{policies.error}</Notice>}
      {probes.error && <Notice kind="bad">{probes.error}</Notice>}

      <Notice kind="info">
        This page displays data returned by the monitoring APIs. It does not itself execute probes or evaluate alert policies. Probe execution, alert evaluation and measurement ingestion must be operational on the backend before live monitoring results and incident generation can be relied upon.
      </Notice>
    </Page>
  );
}
