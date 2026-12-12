import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { GetStatus, StartAgent, StopAgent } from '../bindings/stackprime/spfast-desktop-manager/agentservice'
import {
  Login, Logout, GetSession, GetWorkspace, CreateTarget, CreateCheck,
  CreateDeviceEnrolmentToken, RevokeDevice, CreateAlertPolicy, SetAlertPolicyEnabled,
  AcknowledgeIncident, ResolveIncident, CreateAssignment, UpdateAssignment,
  EnrollPrivateProbe, RevokePrivateProbe, GenerateMonitoringReport, GenerateSLAReport,
  DownloadArtifact, DownloadReport, OpenDownloadFolder,
} from '../bindings/stackprime/spfast-desktop-manager/platformservice'
import type { AgentStatus } from '../bindings/stackprime/spfast-desktop-manager/models'
import './App.css'

type Row = Record<string, any>
type Section = 'overview' | 'agents' | 'monitoring' | 'probes' | 'alerts' | 'sla' | 'reports' | 'downloads' | 'audit' | 'diagnostics'
type Workspace = Record<string, any>

const nav: { id: Section; label: string; icon: string; group: string }[] = [
  { id: 'overview', label: 'Overview', icon: '◫', group: 'WORKSPACE' },
  { id: 'agents', label: 'Agent management', icon: '▣', group: 'WORKSPACE' },
  { id: 'monitoring', label: 'Monitoring activities', icon: '⌁', group: 'OPERATIONS' },
  { id: 'probes', label: 'Regional & private probes', icon: '◎', group: 'OPERATIONS' },
  { id: 'alerts', label: 'Alerts & incidents', icon: '⚑', group: 'OPERATIONS' },
  { id: 'sla', label: 'SLA reporting', icon: '◷', group: 'OPERATIONS' },
  { id: 'reports', label: 'Reports', icon: '▤', group: 'OPERATIONS' },
  { id: 'downloads', label: 'Downloads', icon: '⇩', group: 'MANAGEMENT' },
  { id: 'audit', label: 'Audit trail', icon: '⌕', group: 'MANAGEMENT' },
  { id: 'diagnostics', label: 'Diagnostics', icon: '⌘', group: 'MANAGEMENT' },
]
const workspaceDefault = 'https://app.stackprimeconsulting.com.ng'

function list(value: any, key: string): Row[] {
  return Array.isArray(value?.[key]) ? value[key] as Row[] : []
}
function obj(value: any, key: string): Row {
  return value && typeof value[key] === 'object' && value[key] !== null ? value[key] as Row : {}
}
function show(value: any): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return String(value)
}
function when(value: any): string {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString()
}
function size(value: any): string {
  const n = Number(value || 0)
  if (!n) return '—'
  const units = ['B', 'KB', 'MB', 'GB']
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), 3)
  return (n / Math.pow(1024, i)).toFixed(i ? 1 : 0) + ' ' + units[i]
}
function failText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
function tone(value: any): string {
  const s = String(value || '').toLowerCase()
  if (['online', 'active', 'running', 'connected', 'succeeded', 'resolved', 'meeting_target'].includes(s)) return 'good'
  if (['offline', 'failed', 'revoked', 'disabled', 'below_target', 'open'].includes(s)) return 'bad'
  return 'neutral'
}
function dataRows(workspace: Workspace, key: string, collection: string): Row[] {
  return workspace[key]?.error ? [] : list(workspace[key], collection)
}

export default function App() {
  const [section, setSection] = useState<Section>('overview')
  const [status, setStatus] = useState<AgentStatus | null>(null)
  const [workspace, setWorkspace] = useState<Workspace>({})
  const [authenticated, setAuthenticated] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [baseURL, setBaseURL] = useState(workspaceDefault)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [totp, setTotp] = useState('')
  const [slaTarget, setSlaTarget] = useState(99.9)
  const [targetName, setTargetName] = useState('')
  const [targetType, setTargetType] = useState('HOST')
  const [targetAddress, setTargetAddress] = useState('')
  const [checkTarget, setCheckTarget] = useState('')
  const [checkProtocol, setCheckProtocol] = useState('HTTPS')
  const [checkInterval, setCheckInterval] = useState(60)
  const [checkTimeout, setCheckTimeout] = useState(5000)
  const [enrolToken, setEnrolToken] = useState('')
  const [probeName, setProbeName] = useState('')
  const [probeHostname, setProbeHostname] = useState('')
  const [probePlatform, setProbePlatform] = useState('WINDOWS')
  const [probeArch, setProbeArch] = useState('X64')
  const [assignmentCheck, setAssignmentCheck] = useState('')
  const [assignmentSource, setAssignmentSource] = useState('AGENT')
  const [assignmentExecutor, setAssignmentExecutor] = useState('')
  const [alertTarget, setAlertTarget] = useState('')
  const [alertMetric, setAlertMetric] = useState('LATENCY_MS')
  const [alertOperator, setAlertOperator] = useState('GT')
  const [alertThreshold, setAlertThreshold] = useState(150)
  const [alertDuration, setAlertDuration] = useState(60)
  const [reportFrom, setReportFrom] = useState('')
  const [reportTo, setReportTo] = useState('')
  const [reportTarget, setReportTarget] = useState('')

  const targets = useMemo(() => dataRows(workspace, 'targets', 'targets'), [workspace])
  const devices = useMemo(() => dataRows(workspace, 'devices', 'devices'), [workspace])
  const measurements = useMemo(() => dataRows(workspace, 'measurements', 'measurements'), [workspace])
  const incidents = useMemo(() => dataRows(workspace, 'incidents', 'incidents'), [workspace])
  const policies = useMemo(() => dataRows(workspace, 'alertPolicies', 'policies'), [workspace])
  const assignments = useMemo(() => dataRows(workspace, 'assignments', 'assignments'), [workspace])
  const reports = useMemo(() => dataRows(workspace, 'reports', 'reports'), [workspace])
  const products = useMemo(() => dataRows(workspace, 'downloads', 'products'), [workspace])
  const downloadsHistory = useMemo(() => dataRows(workspace, 'downloadsHistory', 'downloads'), [workspace])
  const auditLogs = useMemo(() => dataRows(workspace, 'auditLogs', 'auditLogs'), [workspace])
  const probeData = obj(workspace, 'probes')
  const regionalProbes = list(probeData, 'sharedRegionalProbes')
  const privateProbes = list(probeData, 'privateProbes')
  const slaData = obj(workspace, 'sla')
  const slaRows = list(slaData, 'targets')
  const activeAgents = devices.filter((d) => d.product?.slug === 'sp-fast' && d.status === 'active')
  const executors = assignmentSource === 'AGENT' ? activeAgents : assignmentSource === 'REGIONAL_PROBE' ? regionalProbes : privateProbes
  const pageTitle = nav.find((item) => item.id === section)?.label || 'Overview'
  const running = status?.running === true
  const connected = status?.ipcConnected === true
  const serviceLabel = loading ? 'Checking' : running ? 'Running' : status?.state || 'Unavailable'

  const refresh = useCallback(async () => {
    setRefreshing(true)
    setError('')
    try {
      const results = await Promise.all([GetStatus(), GetSession()])
      setStatus(results[0])
      setAuthenticated(results[1]?.authenticated === true)
      if (results[1]?.baseURL) setBaseURL(results[1].baseURL)
      if (results[1]?.authenticated) setWorkspace(await GetWorkspace(slaTarget) as Workspace)
      else setWorkspace({})
    } catch (err) {
      setError(failText(err))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [slaTarget])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), 30000)
    return () => window.clearInterval(timer)
  }, [refresh])

  async function act(label: string, action: () => Promise<any>, message: string, reload = true) {
    setBusy(label)
    setError('')
    setNotice('')
    try {
      const result = await action()
      if (result?.error) throw new Error(String(result.error))
      setNotice(message)
      if (reload && authenticated) {
        setWorkspace(await GetWorkspace(slaTarget) as Workspace)
        setStatus(await GetStatus())
      }
      return result
    } catch (err) {
      setError(failText(err))
      return null
    } finally {
      setBusy('')
    }
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy('login')
    setError('')
    try {
      const result = await Login(baseURL, email, password, totp)
      setAuthenticated(true)
      setNotice('Signed in to ' + show(result?.baseURL) + '.')
      setPassword('')
      setTotp('')
      setWorkspace(await GetWorkspace(slaTarget) as Workspace)
    } catch (err) {
      setError(failText(err))
    } finally {
      setBusy('')
      setLoading(false)
    }
  }

  async function signOut() {
    await act('logout', () => Logout(), 'Signed out.', false)
    setAuthenticated(false)
    setWorkspace({})
  }

  async function createTarget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const result = await act('target', () => CreateTarget(targetName, targetType, targetAddress), 'Monitoring target created.')
    if (result) { setTargetName(''); setTargetAddress('') }
  }
  async function createCheck(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!checkTarget) { setError('Select a target before creating its check.'); return }
    await act('check', () => CreateCheck(checkTarget, checkProtocol, checkInterval, checkTimeout), 'Monitoring check created.')
  }
  async function makeEnrolToken() {
    const result = await act('enrol-token', () => CreateDeviceEnrolmentToken('sp-fast'), 'One-time enrolment code created.', false)
    if (result?.token) setEnrolToken(String(result.token))
  }
  async function createAlert(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await act('alert', () => CreateAlertPolicy(alertTarget, alertMetric, alertOperator, alertThreshold, alertDuration), 'Alert policy created.')
  }
  async function createAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await act('assignment', () => CreateAssignment(assignmentCheck, assignmentSource, assignmentExecutor), 'Monitoring executor assigned.')
  }
  async function createPrivateProbe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const result = await act('private-probe', () => EnrollPrivateProbe(probeName, probeHostname, probePlatform, probeArch, '0.3.0'), 'Private Probe enrolled. Credential returned once.', false)
    if (result?.credential) setNotice('Private Probe credential (copy it now): ' + result.credential)
  }
  async function generateReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await act('report', () => GenerateMonitoringReport(reportFrom, reportTo, reportTarget), 'Monitoring PDF report generated.')
  }
  async function generateSLAReport() {
    const result = await act('sla-report', () => GenerateSLAReport(reportFrom, reportTo, reportTarget, slaTarget), 'SLA PDF report generated.')
    if (result?.download?.url) {
      await act('sla-download', () => DownloadReport(result.download.url, result.report?.filename || 'SP-Fast-SLA-Report.pdf'), 'SLA PDF downloaded.', false)
    }
  }

  if (!authenticated) {
    return (
      <div className="login-shell">
        <div className="login-brand"><div className="brand-mark large">SP</div><div><div className="brand-name">STACKPRIME</div><div className="brand-product">SECURE · SCALABLE · CONNECTED</div></div></div>
        <div className="login-card">
          <div className="eyebrow">SP FAST ENTERPRISE · DESKTOP MANAGER</div>
          <h1>Connect to your workspace</h1>
          <p className="muted">Sign in with your StackPrime account to manage Agents, probes, monitoring, alerts, reports and releases.</p>
          <form onSubmit={signIn} className="form-stack">
            <Field label="Workspace URL"><input value={baseURL} onChange={(e) => setBaseURL(e.target.value)} required /></Field>
            <Field label="Email address"><input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
            <Field label="Password"><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
            <Field label="Authenticator code (if enabled)"><input value={totp} onChange={(e) => setTotp(e.target.value)} inputMode="numeric" maxLength={6} placeholder="Optional 6-digit code" /></Field>
            <button className="primary-button full" type="submit" disabled={busy === 'login'}>{busy === 'login' ? 'Connecting…' : 'Sign in securely'}</button>
          </form>
          <p className="login-foot">Credentials are sent only to the workspace above. HTTPS is required outside localhost.</p>
          {error && <div className="banner error">{error}</div>}
        </div>
        <div className="login-version">STACKPRIME CONSULTING LTD · DESKTOP MANAGER 0.3.0</div>
      </div>
    )
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">SP</div><div><div className="brand-name">STACKPRIME</div><div className="brand-product">SP FAST ENTERPRISE</div></div></div>
        {['WORKSPACE', 'OPERATIONS', 'MANAGEMENT'].map((group) => <div className="nav-group" key={group}>
          <div className="workspace-label">{group}</div>
          <nav className="navigation">{nav.filter((item) => item.group === group).map((item) => <button key={item.id} className={'nav-item ' + (section === item.id ? 'active' : '')} onClick={() => setSection(item.id)}><span className="nav-icon">{item.icon}</span><span>{item.label}</span></button>)}</nav>
        </div>)}
        <div className="sidebar-bottom">
          <div className="agent-mini"><div className={'mini-indicator ' + (running ? 'online' : 'offline')} /><div><strong>SP Fast Agent</strong><span>{serviceLabel}</span></div></div>
          <div className="sidebar-version">DESKTOP MANAGER · 0.3.0</div>
          <div className="sidebar-copyright">© StackPrime Consulting Ltd</div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb"><span>SP FAST</span><span className="crumb-separator">/</span><strong>{pageTitle}</strong></div>
          <div className="topbar-right"><span className="workspace-url">{baseURL}</span><span className="local-badge"><span /> WORKSPACE CONNECTED</span><button className="refresh-button" onClick={() => void refresh()} disabled={refreshing}><span className={refreshing ? 'spin' : ''}>↻</span>Refresh</button><button className="quiet-button" onClick={() => void signOut()}>Sign out</button></div>
        </header>
        <div className="page-content">
          <div className="page-heading"><div><div className="eyebrow">NETWORK PERFORMANCE OPERATIONS</div><h1>{pageTitle}</h1><p>Enterprise network operations, endpoint management and service assurance.</p></div><div className="live-status"><span className={'status-dot ' + (running ? 'green' : 'red')} />{running ? 'Local Agent active' : 'Local Agent inactive'}</div></div>
          {error && <div className="banner error"><strong>Action failed</strong><span>{error}</span></div>}
          {notice && <div className="banner success"><strong>Completed</strong><span>{notice}</span></div>}

          {section === 'overview' && <>
            <div className="metrics-grid">
              <Metric label="LOCAL AGENT" value={serviceLabel} detail={show(status?.serviceName || 'spfast-agent')} state={running ? 'good' : 'bad'} icon="◈" />
              <Metric label="CONNECTED DEVICES" value={String(devices.length)} detail={devices.filter((d) => d.online).length + ' currently online'} state="good" icon="▣" />
              <Metric label="MONITORING TARGETS" value={String(targets.length)} detail={measurements.length + ' recent measurements'} state="neutral" icon="⌁" />
              <Metric label="OPEN INCIDENTS" value={String(incidents.filter((i) => i.status === 'OPEN').length)} detail={incidents.length + ' incidents returned'} state={incidents.some((i) => i.status === 'OPEN') ? 'bad' : 'good'} icon="⚑" />
            </div>
            <div className="content-grid">
              <Panel title="Local Agent service" subtitle="Windows service and local IPC status">
                <div className="agent-visual"><div className={'agent-orbit ' + (running ? 'orbit-active' : '')}><div className="agent-core">SP</div></div><div className="agent-visual-copy"><strong>{running ? 'SP Fast Agent is running' : 'SP Fast Agent is not running'}</strong><span>{show(status?.message)}</span></div></div>
                <Detail label="Service" value={status?.serviceName} /><Detail label="IPC" value={status?.ipcMessage} /><Detail label="Version" value={status?.version} />
                <div className="action-row"><button className="primary-button" disabled={busy === 'start' || running} onClick={() => void act('start', () => StartAgent(), 'SP Fast Agent start requested.')}>Start Agent</button><button className="secondary-button" disabled={busy === 'stop' || !running} onClick={() => void act('stop', () => StopAgent(), 'SP Fast Agent stop requested.')}>Stop Agent</button></div>
              </Panel>
              <Panel title="Enterprise workspace" subtitle="Live organisation data">
                <Detail label="Targets" value={targets.length} /><Detail label="Assignments" value={assignments.length} /><Detail label="Regional probes" value={regionalProbes.length} /><Detail label="Private probes" value={privateProbes.length} /><Detail label="Alert policies" value={policies.length} /><Detail label="Reports" value={reports.length} />
              </Panel>
            </div>
            <Panel title="Recent monitoring activity" subtitle="Latest recorded events"><MeasurementTable items={measurements.slice(0, 8)} /></Panel>
          </>}

          {section === 'agents' && <>
            <Panel title="SP Fast endpoint Agents" subtitle="Organisation-scoped device inventory and enrolment">
              <div className="panel-toolbar"><div><strong>{devices.length} registered endpoints</strong><span className="muted">Online state is derived from platform heartbeat timestamps.</span></div><button className="primary-button" disabled={busy === 'enrol-token'} onClick={() => void makeEnrolToken()}>Generate enrolment code</button></div>
              {enrolToken && <div className="credential-box"><strong>One-time enrolment code</strong><code>{enrolToken}</code><button className="quiet-button" onClick={() => void navigator.clipboard?.writeText(enrolToken)}>Copy code</button><small>Shown once. Expires according to the platform enrolment policy.</small></div>}
              <DataTable columns={['Hostname','Platform','Architecture','Version','Status','Last seen','Action']} empty="No SP Fast endpoints are enrolled in this organisation.">
                {devices.map((d) => <tr key={d.id}><td>{show(d.hostname)}</td><td>{show(d.platform)}</td><td>{show(d.arch)}</td><td>{show(d.agentVersion)}</td><td><Status value={d.online ? 'online' : d.status} /></td><td>{when(d.lastSeenAt)}</td><td><button className="danger-link" disabled={busy === 'revoke-' + d.id} onClick={() => void act('revoke-' + d.id, () => RevokeDevice(d.id), 'Device revoked.')}>Revoke</button></td></tr>)}
              </DataTable>
            </Panel>
            <Panel title="Endpoint capacity" subtitle="Entitled product usage returned by the platform"><DataTable columns={['Product','Active endpoints','Endpoint limit']} empty="No endpoint usage is available.">{list(obj(workspace,'devices'),'usage').map((u) => <tr key={u.product.slug}><td>{u.product.name}</td><td>{u.active}</td><td>{u.limit === 0 ? 'Unlimited' : u.limit}</td></tr>)}</DataTable></Panel>
          </>}

          {section === 'monitoring' && <>
            <div className="content-grid">
              <Panel title="Create monitoring target" subtitle="Add an organisation-owned host or service">
                <form className="form-grid" onSubmit={createTarget}><Field label="Target name"><input value={targetName} onChange={(e) => setTargetName(e.target.value)} required minLength={2} /></Field><Field label="Target type"><select value={targetType} onChange={(e) => setTargetType(e.target.value)}><option>HOST</option><option>WEBSITE</option><option>IP_ADDRESS</option><option>SERVICE</option></select></Field><Field label="Address / hostname"><input value={targetAddress} onChange={(e) => setTargetAddress(e.target.value)} required /></Field><button className="primary-button" disabled={busy === 'target'}>Create target</button></form>
              </Panel>
              <Panel title="Configure monitoring check" subtitle="Set protocol, frequency and timeout">
                <form className="form-grid" onSubmit={createCheck}><Field label="Target"><select value={checkTarget} onChange={(e) => setCheckTarget(e.target.value)} required><option value="">Select target</option>{targets.map((t) => <option key={t.id} value={t.id}>{t.name} — {t.address}</option>)}</select></Field><Field label="Protocol"><select value={checkProtocol} onChange={(e) => setCheckProtocol(e.target.value)}>{['HTTP','HTTPS','TCP','ICMP','DNS'].map((v) => <option key={v}>{v}</option>)}</select></Field><Field label="Interval (seconds)"><input type="number" min={15} max={86400} value={checkInterval} onChange={(e) => setCheckInterval(Number(e.target.value))} /></Field><Field label="Timeout (ms)"><input type="number" min={500} max={120000} value={checkTimeout} onChange={(e) => setCheckTimeout(Number(e.target.value))} /></Field><button className="primary-button" disabled={busy === 'check'}>Create check</button></form>
              </Panel>
            </div>
            <Panel title="Monitoring targets and checks" subtitle="Current organisation configuration"><DataTable columns={['Target','Address','Type','Status','Protocol checks']} empty="No monitoring targets have been created.">{targets.map((t) => <tr key={t.id}><td>{t.name}</td><td>{t.address}</td><td>{t.type}</td><td><Status value={t.status} /></td><td>{(t.checks || []).map((c: Row) => c.protocol + ' · ' + c.intervalSeconds + 's').join(', ') || 'No checks'}</td></tr>)}</DataTable></Panel>
            <Panel title="Performance trends" subtitle="Time-series views from recorded monitoring measurements. Empty series mean no metric samples have been recorded.">
              <div className="trend-grid">
                <TrendChart items={measurements} metric="latencyMs" label="Latency" suffix=" ms" />
                <TrendChart items={measurements} metric="jitterMs" label="Jitter" suffix=" ms" />
                <TrendChart items={measurements} metric="packetLossPct" label="Packet loss" suffix="%" />
                <TrendChart items={measurements} metric="availabilityPct" label="Availability" suffix="%" />
                <TrendChart items={measurements} metric="downloadMbps" label="Download throughput" suffix=" Mbps" />
                <TrendChart items={measurements} metric="uploadMbps" label="Upload throughput" suffix=" Mbps" />
              </div>
            </Panel>
            <Panel title="Monitoring activity" subtitle="Latency, jitter, packet loss, availability and throughput"><MeasurementTable items={measurements} /></Panel>
            <Panel title="Executor assignments" subtitle="Exactly one Agent or Probe executes each assigned check">
              <form className="form-grid compact-form" onSubmit={createAssignment}><Field label="Monitoring check"><select value={assignmentCheck} onChange={(e) => setAssignmentCheck(e.target.value)} required><option value="">Select check</option>{targets.flatMap((t) => (t.checks || []).map((c: Row) => <option key={c.id} value={c.id}>{t.name} · {c.protocol}</option>))}</select></Field><Field label="Executor type"><select value={assignmentSource} onChange={(e) => {setAssignmentSource(e.target.value);setAssignmentExecutor('')}}><option value="AGENT">Endpoint Agent</option><option value="REGIONAL_PROBE">Shared regional probe</option><option value="PRIVATE_PROBE">Private Probe</option></select></Field><Field label="Executor"><select value={assignmentExecutor} onChange={(e) => setAssignmentExecutor(e.target.value)} required><option value="">Select executor</option>{executors.map((x) => <option key={x.id} value={x.id}>{x.hostname || x.name || x.id}</option>)}</select></Field><button className="primary-button" disabled={busy === 'assignment'}>Assign check</button></form>
              <DataTable columns={['Target','Protocol','Executor','Source','State','Runs']} empty="No monitoring assignments configured.">{assignments.map((a) => <tr key={a.id}><td>{a.check?.target?.name}</td><td>{a.check?.protocol}</td><td>{a.device?.hostname || a.probeNode?.name || a.privateProbeNode?.name}</td><td>{a.device ? 'Agent' : a.probeNode ? 'Regional · ' + a.probeNode.region?.name : 'Private Probe'}</td><td><Status value={a.status} /></td><td>{a._count?.runs ?? 0}</td></tr>)}</DataTable>
            </Panel>
          </>}

          {section === 'probes' && <>
            <Panel title="Shared regional ProbeNodes" subtitle="StackPrime-operated regional monitoring infrastructure"><DataTable columns={['Probe','Region','Code','Status','Last heartbeat','Assignments']} empty="No shared regional probes are registered.">{regionalProbes.map((p) => <tr key={p.id}><td>{p.name}</td><td>{p.region?.name}</td><td>{p.region?.code}</td><td><Status value={p.status} /></td><td>{when(p.lastSeenAt)}</td><td>{p._count?.assignments ?? 0}</td></tr>)}</DataTable></Panel>
            <Panel title="Register organisation-owned Private Probe" subtitle="Create a one-time credential for the SP Fast Agent probe service">
              <form className="form-grid" onSubmit={createPrivateProbe}><Field label="Probe name"><input value={probeName} onChange={(e) => setProbeName(e.target.value)} required /></Field><Field label="Hostname"><input value={probeHostname} onChange={(e) => setProbeHostname(e.target.value)} required /></Field><Field label="Platform"><select value={probePlatform} onChange={(e) => setProbePlatform(e.target.value)}>{['WINDOWS','MACOS','LINUX_DEB','LINUX_RPM','LINUX_TAR','CONTAINER'].map((v) => <option key={v}>{v}</option>)}</select></Field><Field label="Architecture"><select value={probeArch} onChange={(e) => setProbeArch(e.target.value)}><option>X64</option><option>ARM64</option><option>UNIVERSAL</option></select></Field><button className="primary-button" disabled={busy === 'private-probe'}>Register Private Probe</button></form>
            </Panel>
            <Panel title="Private Probes" subtitle="Probes isolated to this organisation"><DataTable columns={['Name','Hostname','Platform','Arch','Status','Last heartbeat','Assignments','Action']} empty="No Private Probes are registered.">{privateProbes.map((p) => <tr key={p.id}><td>{p.name}</td><td>{p.hostname}</td><td>{p.platform}</td><td>{p.arch}</td><td><Status value={p.status} /></td><td>{when(p.lastSeenAt)}</td><td>{p._count?.assignments ?? 0}</td><td><button className="danger-link" onClick={() => void act('probe-revoke-' + p.id, () => RevokePrivateProbe(p.id), 'Private Probe revoked.')}>Revoke</button></td></tr>)}</DataTable></Panel>
          </>}

          {section === 'alerts' && <>
            <Panel title="Create alert policy" subtitle="Configure thresholds for network performance metrics">
              <form className="form-grid" onSubmit={createAlert}><Field label="Target (optional)"><select value={alertTarget} onChange={(e) => setAlertTarget(e.target.value)}><option value="">All targets</option>{targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field><Field label="Metric"><select value={alertMetric} onChange={(e) => setAlertMetric(e.target.value)}>{['LATENCY_MS','JITTER_MS','PACKET_LOSS_PCT','AVAILABILITY_PCT','DOWNLOAD_MBPS','UPLOAD_MBPS'].map((v) => <option key={v}>{v}</option>)}</select></Field><Field label="Condition"><select value={alertOperator} onChange={(e) => setAlertOperator(e.target.value)}>{['GT','GTE','LT','LTE','EQ'].map((v) => <option key={v}>{v}</option>)}</select></Field><Field label="Threshold"><input type="number" step="any" value={alertThreshold} onChange={(e) => setAlertThreshold(Number(e.target.value))} required /></Field><Field label="Duration (seconds)"><input type="number" min={0} max={86400} value={alertDuration} onChange={(e) => setAlertDuration(Number(e.target.value))} /></Field><button className="primary-button" disabled={busy === 'alert'}>Save alert policy</button></form>
            </Panel>
            <Panel title="Alert policies" subtitle="Enable or disable threshold evaluation"><DataTable columns={['Target','Metric','Condition','Threshold','Duration','Enabled','Action']} empty="No alert policies configured.">{policies.map((p) => <tr key={p.id}><td>{p.target?.name || 'All targets'}</td><td>{p.metric}</td><td>{p.operator}</td><td>{p.threshold}</td><td>{p.durationSeconds}s</td><td><Status value={p.enabled ? 'active' : 'disabled'} /></td><td><button className="quiet-button" onClick={() => void act('policy-' + p.id, () => SetAlertPolicyEnabled(p.id, !p.enabled), 'Alert policy updated.')}>{p.enabled ? 'Disable' : 'Enable'}</button></td></tr>)}</DataTable></Panel>
            <Panel title="Incidents" subtitle="Acknowledge or resolve organisation incidents"><DataTable columns={['Opened','Target','Metric','Condition','Status','Action']} empty="No alert incidents have been recorded.">{incidents.map((i) => <tr key={i.id}><td>{when(i.openedAt)}</td><td>{i.target?.name}</td><td>{i.policy?.metric}</td><td>{i.policy?.operator} {i.policy?.threshold}</td><td><Status value={i.status} /></td><td className="table-actions">{i.status === 'OPEN' && <button className="quiet-button" onClick={() => void act('ack-' + i.id, () => AcknowledgeIncident(i.id), 'Incident acknowledged.')}>Acknowledge</button>}{i.status !== 'RESOLVED' && <button className="danger-link" onClick={() => void act('resolve-' + i.id, () => ResolveIncident(i.id), 'Incident resolved.')}>Resolve</button>}</td></tr>)}</DataTable></Panel>
          </>}

          {section === 'sla' && <Panel title="Service-level reporting" subtitle="Availability is calculated from actual recorded samples. Missing measurements are reported as no data, not uptime.">
            <div className="inline-control"><label>Availability target (%)</label><input type="number" min={0} max={100} step="0.01" value={slaTarget} onChange={(e) => setSlaTarget(Number(e.target.value))} /><button className="secondary-button" onClick={() => void refresh()}>Recalculate</button></div>
            <div className="inline-control"><button className="primary-button" disabled={busy === "sla-report" || busy === "sla-download"} onClick={() => void generateSLAReport()}>Generate & download SLA PDF</button><span className="muted">Uses the selected report period and target filter below.</span></div>
            <div className="metrics-grid inner-metrics"><Metric label="TARGETS" value={show(slaData.summary?.targetCount ?? slaRows.length)} detail="Monitoring targets" state="neutral" icon="◎" /><Metric label="MEETING TARGET" value={show(slaData.summary?.meetingTarget ?? 0)} detail="Measured availability" state="good" icon="✓" /><Metric label="BELOW TARGET" value={show(slaData.summary?.belowTarget ?? 0)} detail="Requires investigation" state="bad" icon="!" /><Metric label="NO DATA" value={show(slaData.summary?.noData ?? 0)} detail="No availability samples" state="neutral" icon="—" /></div>
            <DataTable columns={['Target','Availability target','Measured availability','Samples','Compliance']} empty="No monitoring targets are available.">{slaRows.map((item) => <tr key={item.target?.id}><td>{item.target?.name}</td><td>{show(item.targetAvailability)}%</td><td>{item.measuredAvailability == null ? 'No data' : Number(item.measuredAvailability).toFixed(3) + '%'}</td><td>{item.sampleCount}</td><td><Status value={item.status} /></td></tr>)}</DataTable>
          </Panel>}

          {section === 'reports' && <>
            <Panel title="Generate monitoring PDF report" subtitle="Create a branded PDF from historical monitoring events and incidents"><form className="form-grid" onSubmit={generateReport}><Field label="From"><input type="datetime-local" value={reportFrom} onChange={(e) => setReportFrom(e.target.value)} /></Field><Field label="To"><input type="datetime-local" value={reportTo} onChange={(e) => setReportTo(e.target.value)} /></Field><Field label="Target filter"><select value={reportTarget} onChange={(e) => setReportTarget(e.target.value)}><option value="">All targets</option>{targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field><button className="primary-button" disabled={busy === 'report'}>Generate PDF report</button></form></Panel>
            <Panel title="Generated reports" subtitle="Short-lived signed download URLs are issued by the platform"><DataTable columns={['Report','Filename','Events','Created','Size','Download']} empty="No monitoring reports have been generated.">{reports.map((r) => <tr key={r.id}><td>{r.title}</td><td>{r.filename}</td><td>{r.eventCount}</td><td>{when(r.createdAt)}</td><td>{size(r.sizeBytes)}</td><td><button className="primary-button small" onClick={() => void act('report-download-' + r.id, () => DownloadReport(r.download?.url, r.filename), 'Report downloaded.', false)}>Download PDF</button></td></tr>)}</DataTable></Panel>
            <button className="quiet-button" onClick={() => void OpenDownloadFolder()}>Open StackPrime Downloads folder</button>
          </>}

          {section === 'downloads' && <><Panel title="Published product releases" subtitle="Entitled Agent and Desktop Manager packages. Downloads are entitlement-checked and logged.">
            {products.length === 0 && <div className="empty-state">No published releases are currently available to this account. Check product entitlement and release publication.</div>}
            {products.map((product) => <div className="release-block" key={product.slug}><h3>{product.name} <span className="pill pill-neutral">{product.slug}</span></h3>
              {(product.versions || []).map((version: Row) => <div className="version-block" key={product.slug + version.version}><div className="version-heading"><strong>Version {version.version}</strong><span>{when(version.publishedAt)}</span></div>{version.changelog && <p className="muted">{version.changelog}</p>}
                <DataTable columns={['Platform','Architecture','Filename','Size','SHA-256','Download']} empty="No package artifacts in this version.">{(version.files || []).map((f: Row) => <tr key={f.id}><td>{f.platform}</td><td>{f.arch}</td><td>{f.filename}</td><td>{size(f.sizeBytes)}</td><td><code className="hash">{f.sha256}</code></td><td><button className="primary-button small" onClick={() => void act('artifact-' + f.id, () => DownloadArtifact(f.id), 'Release artifact downloaded.', false)}>Download</button></td></tr>)}</DataTable>
              </div>)}
            </div>)}
            <button className="quiet-button" onClick={() => void OpenDownloadFolder()}>Open StackPrime Downloads folder</button>
          </Panel>
          <Panel title="Download history" subtitle="Recent product package downloads recorded by the platform">
            <DataTable columns={['Downloaded','Product','Version','File','Platform','Architecture','Size']} empty="No package downloads have been recorded for this account.">
              {downloadsHistory.map((d) => <tr key={d.id}><td>{when(d.createdAt)}</td><td>{d.product?.name}</td><td>{d.version}</td><td>{d.filename}</td><td>{d.platform}</td><td>{d.arch}</td><td>{size(d.sizeBytes)}</td></tr>)}
            </DataTable>
          </Panel></>}

          {section === 'audit' && <Panel title="Organisation audit trail" subtitle="Append-only records. Access is restricted by the audit-read permission.">
            {workspace.auditLogs?.error && <div className="banner warning">{workspace.auditLogs.error}</div>}
            <DataTable columns={['Timestamp','Actor','Action','Target type','Target ID','IP address']} empty="No audit records are available, or your role does not have audit-read permission.">{auditLogs.map((a) => <tr key={a.id}><td>{when(a.at)}</td><td>{show(a.actorId)}</td><td>{a.action}</td><td>{show(a.targetType)}</td><td>{show(a.targetId)}</td><td>{show(a.ip)}</td></tr>)}</DataTable>
          </Panel>}

          {section === 'diagnostics' && <>
            <Panel title="Local Agent diagnostics" subtitle="Service, IPC and platform heartbeat"><Detail label="Service state" value={status?.state} /><Detail label="Installed" value={status?.installed} /><Detail label="Running" value={status?.running} /><Detail label="IPC" value={status?.ipcMessage} /><Detail label="Device ID" value={status?.deviceId} /><Detail label="Agent version" value={status?.version} /><Detail label="Platform" value={status?.platformStatus} /><Detail label="Server" value={status?.server} /><Detail label="Last heartbeat" value={status?.lastHeartbeat} /><Detail label="Last error" value={status?.lastError} /><Detail label="Latest version" value={status?.latestVersion} /><Detail label="Minimum supported version" value={status?.minSupportedVersion} /><Detail label="Update available" value={status?.updateAvailable} /><Detail label="Update required" value={status?.updateRequired} /></Panel>
            <Panel title="Platform API connectivity" subtitle="Each status comes from the connected API, not sample data">{Object.entries(workspace).map(([key, value]) => <Detail key={key} label={key} value={value?.error ? 'Unavailable: ' + value.error : 'Connected'} />)}</Panel>
          </>}

          <footer className="page-footer"><span>STACKPRIME · SECURE SCALABLE CONNECTED</span><span>SP FAST ENTERPRISE DESKTOP MANAGER · 0.3.0</span></footer>
        </div>
      </main>
    </div>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>
}
function Panel({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return <section className="panel"><div className="panel-header"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div></div>{children}</section>
}
function Metric({ label, value, detail, state, icon }: { label: string; value: string; detail: string; state: string; icon: string }) {
  return <div className="metric-card"><div className="metric-top"><span>{label}</span><span className="metric-icon">{icon}</span></div><div className={'metric-value ' + (state === 'good' ? 'good-text' : state === 'bad' ? 'bad-text' : '')}>{value}</div><div className="metric-detail">{detail}</div></div>
}
function Detail({ label, value }: { label: string; value: any }) {
  return <div className="detail-row"><span>{label}</span><strong title={String(value)}>{show(value)}</strong></div>
}
function Status({ value }: { value: any }) {
  return <span className={'status-pill ' + tone(value)}>{show(value).replaceAll('_', ' ')}</span>
}
function DataTable({ columns, empty, children }: { columns: string[]; empty: string; children: ReactNode }) {
  const hasRows = Array.isArray(children) ? children.length > 0 : Boolean(children)
  return <div className="table-wrap"><table><thead><tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody>{hasRows ? children : <tr><td colSpan={columns.length} className="empty-cell">{empty}</td></tr>}</tbody></table></div>
}

function TrendChart({ items, metric, label, suffix }: { items: Row[]; metric: string; label: string; suffix: string }) {
  const samples = items.filter((item) => typeof item[metric] === 'number').slice(0, 40).reverse()
  if (samples.length === 0) {
    return <div className="trend-card"><div className="trend-title">{label}</div><div className="trend-empty">No recorded samples</div></div>
  }
  const values = samples.map((item) => Number(item[metric]))
  const low = Math.min(...values)
  const high = Math.max(...values)
  const span = high - low || 1
  const points = values.map((value, index) => {
    const x = samples.length === 1 ? 360 : 20 + index * (680 / (samples.length - 1))
    const y = 145 - ((value - low) / span) * 110
    return x.toFixed(1) + ',' + y.toFixed(1)
  }).join(' ')
  const latest = values[values.length - 1]
  const lastCoordinate = points.split(' ').slice(-1)[0].split(',')
  return <div className="trend-card">
    <div className="trend-heading"><div className="trend-title">{label}</div><strong>{latest.toFixed(2)}{suffix}</strong></div>
    <svg viewBox="0 0 720 170" role="img" aria-label={label + ' trend chart'}>
      <line x1="20" y1="45" x2="700" y2="45" className="chart-gridline" />
      <line x1="20" y1="95" x2="700" y2="95" className="chart-gridline" />
      <line x1="20" y1="145" x2="700" y2="145" className="chart-gridline" />
      <polyline points={points} className="chart-line" />
      {values.length > 0 && <circle cx={lastCoordinate[0]} cy={lastCoordinate[1]} r="5" className="chart-point" />}
    </svg>
    <div className="trend-foot"><span>{values.length} samples</span><span>Min {low.toFixed(2)}{suffix} · Max {high.toFixed(2)}{suffix}</span></div>
  </div>
}

function MeasurementTable({ items }: { items: Row[] }) {
  return <DataTable columns={['Observed','Target','Source','Region','Latency','Jitter','Loss','Availability','Download','Upload']} empty="No measurements have been recorded. Assign a check to an active Agent or Probe.">
    {items.map((m) => <tr key={m.id}><td>{when(m.observedAt)}</td><td>{m.target?.name}</td><td>{m.sourceType}</td><td>{show(m.regionCode)}</td><td>{m.latencyMs == null ? '—' : Number(m.latencyMs).toFixed(2) + ' ms'}</td><td>{m.jitterMs == null ? '—' : Number(m.jitterMs).toFixed(2) + ' ms'}</td><td>{m.packetLossPct == null ? '—' : m.packetLossPct + '%'}</td><td>{m.availabilityPct == null ? '—' : m.availabilityPct + '%'}</td><td>{m.downloadMbps == null ? '—' : m.downloadMbps + ' Mbps'}</td><td>{m.uploadMbps == null ? '—' : m.uploadMbps + ' Mbps'}</td></tr>)}
  </DataTable>
}
