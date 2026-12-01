import { useCallback, useEffect, useMemo, useState } from 'react'
import './App.css'
import { GetStatus } from '../bindings/stackprime/desktop-manager/agentservice'
import * as Assessment from '../bindings/stackprime/desktop-manager/assessmentservice'

type Data = Record<string, any>
type Section = 'overview' | 'assets' | 'assessments' | 'findings' | 'reports' | 'agents' | 'settings'

const sections: { id: Section; label: string; icon: string }[] = [
  { id: 'overview', label: 'Overview', icon: '◫' },
  { id: 'assets', label: 'Assets', icon: '▦' },
  { id: 'assessments', label: 'Assessments', icon: '⌕' },
  { id: 'findings', label: 'Findings', icon: '⚑' },
  { id: 'reports', label: 'Reports', icon: '▤' },
  { id: 'agents', label: 'Agents', icon: '⌘' },
]

const record = (value: any): Data =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {}

const rows = (value: any): Data[] => Array.isArray(value) ? value.map(record) : []

const collection = (value: any, key: string): Data[] => {
  if (Array.isArray(value)) return rows(value)
  const data = record(value)
  if (Array.isArray(data[key])) return rows(data[key])
  if (Array.isArray(data.data)) return rows(data.data)
  if (Array.isArray(data.items)) return rows(data.items)
  return []
}

const statusClass = (status: string) =>
  ['COMPLETED', 'SUCCEEDED', 'SUCCESS', 'AUTHORIZED'].includes(status?.toUpperCase())
    ? 'success'
    : ['FAILED', 'CANCELLED', 'REJECTED'].includes(status?.toUpperCase())
      ? 'danger'
      : ['RUNNING', 'QUEUED'].includes(status?.toUpperCase())
        ? 'active'
        : 'pending'

const pretty = (value: any) =>
  String(value ?? '—').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase())

const dateText = (value: any) => {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString()
}

function App() {
  const [activeSection, setActiveSection] = useState<Section>('overview')
  const [agentStatus, setAgentStatus] = useState<Data | null>(null)

  const [authenticated, setAuthenticated] = useState(false)
  const [user, setUser] = useState<Data | null>(null)
  const [authChecking, setAuthChecking] = useState(true)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [mfaCode, setMfaCode] = useState('')
  const [recoveryCode, setRecoveryCode] = useState('')
  const [useRecoveryCode, setUseRecoveryCode] = useState(false)

  const [apiURL, setApiURL] = useState('https://app.stackprimeconsulting.com.ng')
  const [apiURLInput, setApiURLInput] = useState('https://app.stackprimeconsulting.com.ng')

  const [assessments, setAssessments] = useState<Data[]>([])
  const [selectedAssessment, setSelectedAssessment] = useState<Data | null>(null)
  const [assets, setAssets] = useState<Data[]>([])
  const [findings, setFindings] = useState<Data[]>([])
  const [globalFindings, setGlobalFindings] = useState<Data[]>([])
  const [globalReports, setGlobalReports] = useState<Data[]>([])

  const [showCreate, setShowCreate] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newDescription, setNewDescription] = useState('')
  const [newTargets, setNewTargets] = useState('')
  const [newExclusions, setNewExclusions] = useState('')
  const [newNotes, setNewNotes] = useState('')

  const [authorizationReference, setAuthorizationReference] = useState('')
  const [authorizationConfirmed, setAuthorizationConfirmed] = useState(false)
  const [showAuthorization, setShowAuthorization] = useState(false)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const activeLabel = sections.find(s => s.id === activeSection)?.label ?? 'Settings'

  const refreshAgentStatus = useCallback(async () => {
    try {
      const status = await GetStatus()
      setAgentStatus(record(status))
    } catch {
      setAgentStatus({
        installed: false, running: false, state: 'error',
        message: 'Unable to retrieve agent status.',
        ipcConnected: false, connection: 'unknown',
        ipcMessage: 'Status unavailable.', enrolled: false,
      })
    }
  }, [])

  const refreshAssessments = useCallback(async () => {
    const result = await Assessment.ListAssessments()
    const list = collection(result, 'assessments')
    setAssessments(list)
    return list
  }, [])

  const refreshGlobalData = useCallback(async () => {
    const [findingsResult, reportsResult] = await Promise.all([
      Assessment.ListFindings(),
      Assessment.ListReports(),
    ])

    setGlobalFindings(collection(findingsResult, 'findings'))
    setGlobalReports(collection(reportsResult, 'reports'))
  }, [])

  const loadAssessment = useCallback(async (id: string) => {
    const result = record(await Assessment.GetAssessment(id))
    const item = record(result.assessment ?? result)
    setSelectedAssessment(item)
    setAssets(rows(item.assets ?? result.assets))
    setFindings(rows(item.findings ?? result.findings))
    return item
  }, [])

  const loadWorkspace = useCallback(async () => {
    const [list] = await Promise.all([
      refreshAssessments(),
      refreshGlobalData(),
    ])
    if (selectedAssessment?.id) {
      const updated = list.find(a => a.id === selectedAssessment.id)
      if (updated) await loadAssessment(String(updated.id))
    }
  }, [refreshAssessments, refreshGlobalData, selectedAssessment, loadAssessment])

  useEffect(() => {
    let mounted = true
    const checkSession = async () => {
      try {
        const [baseURL, session] = await Promise.all([
          Assessment.APIBaseURL(),
          Assessment.Session(),
        ])
        if (!mounted) return
        setApiURL(baseURL)
        setApiURLInput(baseURL)
        const current = record(session)
        if (current.authenticated) {
          setAuthenticated(true)
          setUser(record(current.user))
        }
      } catch (e) {
        if (mounted) setError(String(e))
      } finally {
        if (mounted) setAuthChecking(false)
      }
    }
    void checkSession()
    void refreshAgentStatus()
    const timer = window.setInterval(() => void refreshAgentStatus(), 5000)
    return () => {
      mounted = false
      window.clearInterval(timer)
    }
  }, [refreshAgentStatus])

  useEffect(() => {
    if (!authenticated) return
    let mounted = true
    const refresh = async () => {
      try {
        const [list] = await Promise.all([
          refreshAssessments(),
          refreshGlobalData(),
        ])
        if (!mounted) return
        if (selectedAssessment?.id) {
          const updated = list.find(a => a.id === selectedAssessment.id)
          if (updated) {
            const result = record(await Assessment.GetAssessment(String(updated.id)))
            const item = record(result.assessment ?? result)
            if (mounted) {
              setSelectedAssessment(item)
              setAssets(rows(item.assets ?? result.assets))
              setFindings(rows(item.findings ?? result.findings))
            }
          }
        }
      } catch (e) {
        if (mounted) setError(String(e))
      }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 5000)
    return () => {
      mounted = false
      window.clearInterval(timer)
    }
  }, [authenticated, selectedAssessment?.id, refreshAssessments, refreshGlobalData])

  const allAssets = useMemo(() => {
    if (selectedAssessment) return assets
    return assessments.flatMap(a => rows(a.assets))
  }, [selectedAssessment, assets, assessments])

  const allFindings = useMemo(() => {
    if (selectedAssessment) return findings
    return globalFindings
  }, [selectedAssessment, findings, globalFindings])

  const totalAssets = assessments.reduce((sum, a) => sum + Number(a._count?.assets ?? a.assetCount ?? 0), 0)
  const totalFindings = assessments.reduce((sum, a) => sum + Number(a._count?.findings ?? a.findingCount ?? 0), 0)
  const activeJobs = assessments.filter(a => ['QUEUED', 'RUNNING'].includes(String(a.status).toUpperCase())).length

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = record(await Assessment.Login(
        email.trim(), password, useRecoveryCode ? '' : mfaCode.trim(),
        useRecoveryCode ? recoveryCode.trim() : '',
      ))
      setUser(record(result.user))
      setAuthenticated(true)
      setPassword('')
      setMfaCode('')
      setRecoveryCode('')
      setNotice('Signed in successfully.')
      await refreshAssessments()
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const handleLogout = async () => {
    setBusy(true)
    try {
      await Assessment.Logout()
      setAuthenticated(false)
      setUser(null)
      setAssessments([])
      setSelectedAssessment(null)
      setAssets([])
      setFindings([])
      setGlobalFindings([])
      setGlobalReports([])
      setNotice('You have signed out.')
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const handleGenerateReport = async () => {
    if (!selectedAssessment?.id) {
      return setError('Open an assessment before generating its report.')
    }

    setBusy(true)
    setError('')
    setNotice('')

    try {
      await Assessment.GenerateAssessmentReport(String(selectedAssessment.id))
      await Promise.all([
        refreshGlobalData(),
        loadAssessment(String(selectedAssessment.id)),
      ])
      setNotice('Assessment PDF report generated successfully.')
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const handleDownloadReport = async (report: Data) => {
    const assessmentId = String(report.assessmentId || report.assessment?.id || '')
    const reportId = String(report.id || '')

    if (!assessmentId || !reportId) {
      return setError('The report is missing its assessment or report ID.')
    }

    setBusy(true)
    setError('')

    try {
      const result = record(
        await Assessment.GetAssessmentReportDownload(assessmentId, reportId),
      )
      const downloadURL = String(result.url || '')

      if (!downloadURL) {
        throw new Error('The API did not return a report download URL.')
      }

      window.open(downloadURL, '_blank', 'noopener,noreferrer')
      setNotice('The report download has been opened.')
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    const targets = newTargets.split(/\r?\n/).map(v => v.trim()).filter(Boolean)
    const exclusions = newExclusions.split(/\r?\n/).map(v => v.trim()).filter(Boolean)
    if (!newTitle.trim()) return setError('Enter an assessment title.')
    if (targets.length < 1 || targets.length > 100) return setError('Enter between 1 and 100 targets, one per line.')
    setBusy(true)
    setError('')
    try {
      const result = record(await Assessment.CreateAssessment(
        newTitle.trim(), newDescription.trim(), targets, exclusions, newNotes.trim(),
      ))
      const created = record(result.assessment ?? result)
      setShowCreate(false)
      setNewTitle('')
      setNewDescription('')
      setNewTargets('')
      setNewExclusions('')
      setNewNotes('')
      await refreshAssessments()
      if (created.id) {
        await loadAssessment(String(created.id))
        setActiveSection('assessments')
      }
      setNotice('Assessment scope created as DRAFT. It has not been authorised or queued.')
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const handleAuthorize = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selectedAssessment?.id) return
    if (!authorizationConfirmed) return setError('Confirm that you have authority to assess every target in this scope.')
    if (authorizationReference.trim().length < 3) return setError('Enter a valid authorisation reference.')
    setBusy(true)
    setError('')
    try {
      await Assessment.AuthorizeAssessment(String(selectedAssessment.id), authorizationReference.trim(), true)
      await loadAssessment(String(selectedAssessment.id))
      await refreshAssessments()
      setShowAuthorization(false)
      setAuthorizationReference('')
      setAuthorizationConfirmed(false)
      setNotice('Assessment scope authorised.')
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const handleQueue = async () => {
    if (!selectedAssessment?.id) return
    setBusy(true)
    setError('')
    try {
      await Assessment.QueueAssessment(String(selectedAssessment.id))
      await loadAssessment(String(selectedAssessment.id))
      await refreshAssessments()
      setNotice('Assessment queued. The platform will enforce the active SP VAS entitlement and agent availability.')
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const handleCancel = async () => {
    if (!selectedAssessment?.id) return
    if (!window.confirm('Cancel this assessment? This action cannot be undone.')) return
    setBusy(true)
    setError('')
    try {
      await Assessment.CancelAssessment(String(selectedAssessment.id))
      await loadAssessment(String(selectedAssessment.id))
      await refreshAssessments()
      setNotice('Assessment cancelled.')
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const saveAPIURL = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await Assessment.ConfigureAPI(apiURLInput.trim())
      const configured = await Assessment.APIBaseURL()
      setApiURL(configured)
      setAuthenticated(false)
      setUser(null)
      setAssessments([])
      setSelectedAssessment(null)
      setAssets([])
      setFindings([])
      setGlobalFindings([])
      setGlobalReports([])
      setNotice('API endpoint updated. Sign in again to continue.')
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const openAssessment = async (item: Data) => {
    if (!item.id) return
    setBusy(true)
    setError('')
    try {
      await loadAssessment(String(item.id))
      setActiveSection('assessments')
      setShowCreate(false)
      setShowAuthorization(false)
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const assessmentStatus = String(selectedAssessment?.status ?? '').toUpperCase()
  const jobs = rows(selectedAssessment?.jobs)
  const latestJob = jobs[0]
  const canAuthorize = assessmentStatus === 'DRAFT'
  const canQueue = assessmentStatus === 'AUTHORIZED'
  const canCancel = ['DRAFT', 'AUTHORIZED', 'QUEUED'].includes(assessmentStatus)

  if (authChecking) {
    return <div className="auth-screen"><div className="auth-card"><div className="brand-symbol">SP</div><h1>StackPrime Desktop Manager</h1><p>Checking your session...</p></div></div>
  }

  if (!authenticated) {
    return (
      <div className="auth-screen">
        <form className="auth-card" onSubmit={handleLogin}>
          <div className="brand-symbol">SP</div>
          <div className="eyebrow">STACKPRIME VAS</div>
          <h1>Sign in to your workspace</h1>
          <p>Use your StackPrime account to manage authorised assessments.</p>
          {error && <div className="alert error">{error}</div>}
          <label>Email address</label>
          <input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@company.com" />
          <label>Password</label>
          <input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} placeholder="Your password" />
          <div className="form-toggle">
            <label><input type="checkbox" checked={useRecoveryCode} onChange={e => setUseRecoveryCode(e.target.checked)} /> Use recovery code instead of authenticator code</label>
          </div>
          {useRecoveryCode ? (
            <>
              <label>Recovery code</label>
              <input value={recoveryCode} onChange={e => setRecoveryCode(e.target.value)} autoComplete="one-time-code" />
            </>
          ) : (
            <>
              <label>Authenticator code (if enabled)</label>
              <input value={mfaCode} onChange={e => setMfaCode(e.target.value)} autoComplete="one-time-code" placeholder="6-digit code" />
            </>
          )}
          <button className="primary-button full-width" disabled={busy}>{busy ? 'Signing in...' : 'Sign in securely'}</button>
          <div className="auth-endpoint">API: {apiURL}</div>
        </form>
      </div>
    )
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-symbol">SP</div>
          <div><div className="brand-name">STACKPRIME</div><div className="brand-product">VULNERABILITY ASSESSMENT</div></div>
        </div>
        <div className="workspace-label">WORKSPACE</div>
        <nav className="navigation" aria-label="Main navigation">
          {sections.map(section => (
            <button key={section.id} className={`nav-item ${activeSection === section.id ? 'active' : ''}`} onClick={() => { setActiveSection(section.id); setShowCreate(false) }}>
              <span className="nav-icon">{section.icon}</span><span>{section.label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-divider" />
          <button className={`nav-item ${activeSection === 'settings' ? 'active' : ''}`} onClick={() => setActiveSection('settings')}><span className="nav-icon">⚙</span><span>Settings</span></button>
          <div className="sidebar-version"><span className="version-dot" />Desktop Manager<span className="version-number">0.1.0</span></div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb"><span>SP VAS</span><span className="breadcrumb-separator">/</span><strong>{activeLabel}</strong></div>
          <div className="topbar-right">
            <span className={`connection-indicator ${agentStatus?.ipcConnected ? 'online' : ''}`} />
            <span className="connection-label">{agentStatus?.ipcConnected ? 'Agent connected' : 'Agent status unavailable'}</span>
            <span className="user-label">{user?.name || user?.email || 'Signed in'}</span>
            <button className="secondary-button compact" onClick={() => void handleLogout()} disabled={busy}>Sign out</button>
          </div>
        </header>

        <div className="page-content">
          {error && <div className="alert error"><span>{error}</span><button onClick={() => setError('')}>Dismiss</button></div>}
          {notice && <div className="alert success"><span>{notice}</span><button onClick={() => setNotice('')}>Dismiss</button></div>}

          {activeSection === 'overview' && (
            <>
              <div className="page-heading">
                <div><div className="eyebrow">SECURITY OPERATIONS</div><h1>Security overview</h1><p className="page-description">Monitor your organisation's assets, assessments and security findings.</p></div>
                <button className="primary-button" onClick={() => { setActiveSection('assessments'); setShowCreate(true); setSelectedAssessment(null) }}>＋ New assessment</button>
              </div>
              <section className="integration-banner">
                <div className="banner-icon">⌘</div>
                <div className="banner-copy"><strong>Desktop Agent status</strong><p>Local Windows service and platform connectivity are monitored independently from your user session.</p></div>
                <button className="secondary-button" onClick={() => setActiveSection('agents')}>Manage agents →</button>
              </section>
              <div className="section-heading"><div><h2>Workspace summary</h2><p>Live organisation assessment data.</p></div><span className="data-label">API CONNECTED</span></div>
              <section className="metric-grid">
                <article className="metric-card"><div className="metric-top"><span>Registered assets</span><span className="metric-icon">▦</span></div><div className="metric-value">{totalAssets}</div><div className="metric-foot">Across loaded assessments</div></article>
                <article className="metric-card"><div className="metric-top"><span>Assessments</span><span className="metric-icon">⌕</span></div><div className="metric-value">{assessments.length}</div><div className="metric-foot">{activeJobs} queued or running</div></article>
                <article className="metric-card"><div className="metric-top"><span>Findings</span><span className="metric-icon">⚑</span></div><div className="metric-value">{totalFindings}</div><div className="metric-foot">Reported across loaded assessments</div></article>
                <article className="metric-card"><div className="metric-top"><span>Connected agents</span><span className="metric-icon">⌘</span></div><div className="metric-value">{agentStatus?.ipcConnected && agentStatus.connection === 'online' && agentStatus.enrolled ? '1' : '0'}</div><div className="metric-foot">{agentStatus?.connection || 'Agent status pending'}</div></article>
              </section>
              <div className="content-grid">
                <section className="panel assessment-panel"><div className="panel-heading"><div><h2>Recent assessments</h2><p>Latest assessment activity</p></div><button className="text-button" onClick={() => setActiveSection('assessments')}>View all →</button></div>
                  {assessments.length ? <div className="table-wrap"><table><thead><tr><th>Assessment</th><th>Status</th><th>Updated</th></tr></thead><tbody>{assessments.slice(0, 6).map(a => <tr key={a.id} onClick={() => void openAssessment(a)}><td>{a.title || a.name || a.id}</td><td><span className={`status-pill ${statusClass(a.status)}`}>{pretty(a.status)}</span></td><td>{dateText(a.updatedAt || a.createdAt)}</td></tr>)}</tbody></table></div> : <div className="empty-state"><strong>No assessments yet</strong><p>Create an assessment scope to begin.</p></div>}
                </section>
                <section className="panel agent-panel"><div className="panel-heading"><div><h2>Agent status</h2><p>Local Windows service and runtime</p></div><span className={`status-pill ${agentStatus?.running ? 'success' : 'pending'}`}>{agentStatus?.running ? 'Running' : 'Unavailable'}</span></div>
                  <div className="agent-placeholder"><div className="agent-symbol">⌘</div><strong>{agentStatus?.message || 'Checking SP VAS agent...'}</strong><p>{agentStatus?.ipcMessage || 'Retrieving live agent status.'}</p><button className="text-button" onClick={() => setActiveSection('agents')}>Open agent management →</button></div>
                </section>
              </div>
            </>
          )}

          {activeSection === 'assessments' && (
            <>
              <div className="page-heading"><div><div className="eyebrow">ASSESSMENT OPERATIONS</div><h1>{selectedAssessment ? selectedAssessment.title || 'Assessment details' : 'Assessments'}</h1><p className="page-description">{selectedAssessment ? 'Review scope, authorisation, job progress and assessment results.' : 'Create scopes, confirm authorisation and queue assessment jobs.'}</p></div>
                {selectedAssessment ? <button className="secondary-button" onClick={() => { setSelectedAssessment(null); setShowAuthorization(false) }}>← All assessments</button> : <button className="primary-button" onClick={() => setShowCreate(v => !v)}>＋ New assessment</button>}
              </div>

              {showCreate && !selectedAssessment && (
                <form className="panel workflow-form" onSubmit={handleCreate}>
                  <h2>Create assessment scope</h2>
                  <p>Creating a scope does not authorise or start a scan.</p>
                  <label>Assessment title</label><input required minLength={3} maxLength={150} value={newTitle} onChange={e => setNewTitle(e.target.value)} placeholder="e.g. Corporate network security assessment" />
                  <label>Description</label><textarea maxLength={2000} value={newDescription} onChange={e => setNewDescription(e.target.value)} placeholder="Purpose and context for this assessment" />
                  <label>Targets <span>One hostname, IP address or CIDR range per line (1–100)</span></label><textarea required value={newTargets} onChange={e => setNewTargets(e.target.value)} placeholder={'192.168.1.10\n192.168.2.0/24\nserver.example.com'} />
                  <label>Exclusions <span>Optional; one target per line</span></label><textarea value={newExclusions} onChange={e => setNewExclusions(e.target.value)} placeholder="Targets that must not be assessed" />
                  <label>Scope notes</label><textarea maxLength={2000} value={newNotes} onChange={e => setNewNotes(e.target.value)} placeholder="Approved boundaries, timing or other scope instructions" />
                  <div className="form-actions"><button type="button" className="secondary-button" onClick={() => setShowCreate(false)}>Close</button><button className="primary-button" disabled={busy}>{busy ? 'Creating...' : 'Create draft scope'}</button></div>
                </form>
              )}

              {selectedAssessment && (
                <>
                  <section className="panel detail-panel">
                    <div className="detail-header"><div><span className={`status-pill ${statusClass(assessmentStatus)}`}>{pretty(assessmentStatus)}</span><p className="muted">Assessment ID: {selectedAssessment.id}</p></div><div className="form-actions">
                      {canAuthorize && <button type="button" className="primary-button" onClick={() => { setError(""); setShowAuthorization(true) }}>Authorise scope</button>}
                      {canQueue && <button className="primary-button" disabled={busy} onClick={() => void handleQueue()}>{busy ? 'Queueing...' : 'Queue assessment'}</button>}
                      {canCancel && <button className="secondary-button danger-button" disabled={busy} onClick={() => void handleCancel()}>Cancel</button>}
                    </div></div>
                    <div className="detail-grid">
                      <div><span>Profile</span><strong>{pretty(selectedAssessment.profile)}</strong></div>
                      <div><span>Created</span><strong>{dateText(selectedAssessment.createdAt)}</strong></div>
                      <div><span>Updated</span><strong>{dateText(selectedAssessment.updatedAt)}</strong></div>
                      <div><span>Assets discovered</span><strong>{assets.length}</strong></div>
                      <div><span>Findings recorded</span><strong>{findings.length}</strong></div>
                      <div><span>Jobs</span><strong>{jobs.length}</strong></div>
                    </div>
                    <h3>Authorised scope</h3>
                    <p>{selectedAssessment.description || 'No description supplied.'}</p>
                    <div className="scope-block"><strong>Targets</strong><pre>{JSON.stringify(selectedAssessment.scope?.targets ?? selectedAssessment.targets ?? [], null, 2)}</pre></div>
                    <div className="scope-block"><strong>Exclusions</strong><pre>{JSON.stringify(selectedAssessment.scope?.exclusions ?? [], null, 2)}</pre></div>
                    {selectedAssessment.scope?.notes && <p>Scope notes: {selectedAssessment.scope.notes}</p>}
                    {selectedAssessment.authorizationReference && <p>Authorisation reference: <strong>{selectedAssessment.authorizationReference}</strong></p>}
                  </section>

                  {showAuthorization && (
                    <form className="panel workflow-form" onSubmit={handleAuthorize}>
                      <h2>Confirm assessment authorisation</h2>
                      <p>Authorisation confirms that your organisation has permission to assess every included target. Ensure the scope and exclusions are correct before proceeding.</p>
                      <label>Authorisation reference</label><input required minLength={3} maxLength={200} value={authorizationReference} onChange={e => setAuthorizationReference(e.target.value)} placeholder="Approval ticket, signed consent or internal reference" />
                      <label className="confirm-line"><input type="checkbox" checked={authorizationConfirmed} onChange={e => setAuthorizationConfirmed(e.target.checked)} /> I confirm that I am authorised to assess all targets in this scope.</label>
                      <div className="form-actions"><button type="button" className="secondary-button" onClick={() => setShowAuthorization(false)}>Back</button><button className="primary-button" disabled={busy || !authorizationConfirmed}>{busy ? 'Authorising...' : 'Confirm authorisation'}</button></div>
                    </form>
                  )}

                  <section className="panel detail-panel">
                    <h2>Execution progress</h2>
                    {latestJob ? <><div className="job-status"><span className={`status-pill ${statusClass(latestJob.status)}`}>{pretty(latestJob.status)}</span><span>Attempts: {latestJob.attempts ?? 0}</span></div><div className="detail-grid">
                      <div><span>Claimed</span><strong>{dateText(latestJob.claimedAt)}</strong></div><div><span>Started</span><strong>{dateText(latestJob.startedAt)}</strong></div><div><span>Completed</span><strong>{dateText(latestJob.completedAt)}</strong></div>
                    </div>{latestJob.error && <div className="alert error">{latestJob.error}</div>}</> : <p className="muted">No execution job has been created. An authorised assessment can be queued when the organisation's SP VAS entitlement permits it.</p>}
                    <p className="muted">Progress is based on actual job status and returned results. A percentage is not shown because the API does not currently report a verified completion percentage.</p>
                  </section>

                  <section className="panel detail-panel"><h2>Discovered assets ({assets.length})</h2>
                    {assets.length ? <div className="table-wrap"><table><thead><tr><th>Asset</th><th>Type</th><th>Address</th><th>Status</th></tr></thead><tbody>{allAssets.map((a, i) => <tr key={a.id || i}><td>{a.hostname || a.name || a.address || a.ip || '—'}</td><td>{pretty(a.type || a.assetType)}</td><td>{a.ip || a.address || '—'}</td><td>{pretty(a.status || a.state)}</td></tr>)}</tbody></table></div> : <p className="muted">No asset records have been returned for this assessment.</p>}
                  </section>
                  <section className="panel detail-panel"><h2>Findings ({findings.length})</h2>
                    {findings.length ? <div className="finding-list">{allFindings.map((f, i) => <article className="finding-item" key={f.id || i}><div><strong>{f.title || f.name || f.type || 'Assessment finding'}</strong><span className={`status-pill ${statusClass(f.severity || f.status)}`}>{pretty(f.severity || f.status)}</span></div><p>{f.description || f.summary || 'No description supplied.'}</p>{f.evidence && <p><strong>Evidence:</strong> {typeof f.evidence === 'string' ? f.evidence : JSON.stringify(f.evidence)}</p>}{f.remediation && <p><strong>Remediation:</strong> {f.remediation}</p>}</article>)}</div> : <p className="muted">No findings have been returned for this assessment.</p>}
                  </section>
                </>
              )}

              {!selectedAssessment && !showCreate && (
                <section className="panel detail-panel">
                  <div className="panel-heading"><div><h2>Assessment register</h2><p>Organisation-scoped records returned by the StackPrime API.</p></div><button className="text-button" onClick={() => void loadWorkspace()}>Refresh ↻</button></div>
                  {assessments.length ? <div className="table-wrap"><table><thead><tr><th>Assessment</th><th>Status</th><th>Profile</th><th>Assets</th><th>Findings</th><th>Last updated</th><th></th></tr></thead><tbody>{assessments.map(a => <tr key={a.id}><td>{a.title || a.name || a.id}</td><td><span className={`status-pill ${statusClass(a.status)}`}>{pretty(a.status)}</span></td><td>{pretty(a.profile)}</td><td>{a._count?.assets ?? a.assetCount ?? '—'}</td><td>{a._count?.findings ?? a.findingCount ?? '—'}</td><td>{dateText(a.updatedAt || a.createdAt)}</td><td><button className="text-button" onClick={() => void openAssessment(a)}>Open →</button></td></tr>)}</tbody></table></div> : <div className="empty-state"><strong>No assessments found</strong><p>Create your first assessment scope to get started.</p><button className="primary-button" onClick={() => setShowCreate(true)}>Create assessment</button></div>}
                </section>
              )}
            </>
          )}

          {activeSection === 'assets' && <section className="panel detail-panel"><h1>Asset register</h1><p className="page-description">{selectedAssessment ? 'Assets from the selected assessment.' : 'Open an assessment to inspect its discovered assets.'}</p>{allAssets.length ? <div className="table-wrap"><table><thead><tr><th>Asset</th><th>Address</th><th>Type</th><th>Status</th></tr></thead><tbody>{allAssets.map((a, i) => <tr key={a.id || i}><td>{a.hostname || a.name || '—'}</td><td>{a.ip || a.address || '—'}</td><td>{pretty(a.type)}</td><td>{pretty(a.status)}</td></tr>)}</tbody></table></div> : <p className="muted">Select an assessment to view its asset records.</p>}</section>}

          {activeSection === 'findings' && <section className="panel detail-panel">
            <div className="panel-heading">
              <div><h1>Security findings</h1><p className="page-description">Organisation-wide findings returned and persisted by the assessment engine.</p></div>
              <button className="text-button" disabled={busy} onClick={() => void refreshGlobalData()}>Refresh ↻</button>
            </div>
            {globalFindings.length ? <div className="finding-list">
              {globalFindings.map((f, i) => <article className="finding-item" key={f.id || i}>
                <div><strong>{f.title || f.name || f.type || 'Finding'}</strong><span className={`status-pill ${statusClass(f.severity || f.status)}`}>{pretty(f.severity || f.status || 'Unclassified')}</span></div>
                <p>{f.description || f.summary || 'No description supplied.'}</p>
                <p><strong>Assessment:</strong> {f.assessment?.title || f.assessmentId || '—'}</p>
                <p><strong>Asset:</strong> {f.asset?.hostname || f.asset?.identifier || f.asset?.ipAddress || '—'}</p>
                {f.cve && <p><strong>CVE:</strong> {f.cve}</p>}
                {f.cvssScore != null && <p><strong>CVSS score:</strong> {f.cvssScore}</p>}
                {f.evidence != null && <p><strong>Evidence:</strong> {typeof f.evidence === 'string' ? f.evidence : JSON.stringify(f.evidence)}</p>}
                {f.remediation && <p><strong>Remediation:</strong> {f.remediation}</p>}
                <p className="muted"><strong>Recorded:</strong> {dateText(f.createdAt)}</p>
              </article>)}
            </div> : <p className="muted">No findings have been recorded for this organisation yet.</p>}
          </section>}

          {activeSection === 'reports' && <section className="panel detail-panel">
            <div className="panel-heading">
              <div><h1>Assessment reports</h1><p className="page-description">Generated PDF reports across all assessments in your organisation.</p></div>
              <button className="text-button" disabled={busy} onClick={() => void refreshGlobalData()}>Refresh ↻</button>
            </div>
            {selectedAssessment?.id && <div className="form-actions">
              <button className="primary-button" disabled={busy} onClick={() => void handleGenerateReport()}>
                {busy ? 'Please wait...' : `Generate PDF for ${selectedAssessment.title || 'selected assessment'}`}
              </button>
            </div>}
            {globalReports.length ? <div className="table-wrap"><table>
              <thead><tr><th>Assessment</th><th>PDF file</th><th>Created</th><th>Size</th><th>Action</th></tr></thead>
              <tbody>{globalReports.map((r, i) => <tr key={r.id || i}>
                <td>{r.assessment?.title || r.assessmentId || '—'}</td>
                <td>{r.filename || r.title || r.id || 'Assessment report'}</td>
                <td>{dateText(r.createdAt)}</td>
                <td>{r.sizeBytes != null ? `${(Number(r.sizeBytes) / 1024).toFixed(1)} KB` : '—'}</td>
                <td><button className="text-button" disabled={busy} onClick={() => void handleDownloadReport(r)}>Download PDF ↓</button></td>
              </tr>)}</tbody>
            </table></div> : <p className="muted">{selectedAssessment ? 'No reports have been generated yet. Use Generate PDF above to create the first report for this assessment.' : 'No reports are available yet. Open an assessment, then use Generate PDF to create its report.'}</p>}
          </section>}

          {activeSection === 'agents' && <section className="section-placeholder"><div className="eyebrow">SP VAS MANAGEMENT</div><h1>Agent management</h1><p>Local Windows service and runtime status.</p><div className="agent-runtime-details">
            <p>Service: <strong>{agentStatus?.serviceName || 'spvas-agent'}</strong></p><p>Installed: <strong>{agentStatus ? (agentStatus.installed ? 'Yes' : 'No') : 'Checking'}</strong></p><p>Running: <strong>{agentStatus ? (agentStatus.running ? 'Yes' : 'No') : 'Checking'}</strong></p><p>Service state: <strong>{agentStatus?.state || 'Unknown'}</strong></p><p>Message: <strong>{agentStatus?.message || '—'}</strong></p><p>IPC connection: <strong>{agentStatus?.ipcConnected ? 'Connected' : 'Unavailable'}</strong></p><p>Product: <strong>{agentStatus?.product || '—'}</strong></p><p>Version: <strong>{agentStatus?.version || '—'}</strong></p><p>Device ID: <strong>{agentStatus?.deviceId || '—'}</strong></p><p>Enrolled: <strong>{agentStatus?.enrolled ? 'Yes' : 'No'}</strong></p><p>Platform: <strong>{agentStatus?.server || '—'}</strong></p><p>Connection: <strong>{agentStatus?.connection || '—'}</strong></p><p>Last heartbeat: <strong>{dateText(agentStatus?.lastHeartbeat)}</strong></p><p>IPC message: <strong>{agentStatus?.ipcMessage || '—'}</strong></p>{agentStatus?.lastError && <p>Last error: {agentStatus.lastError}</p>}
            </div><div className="placeholder-note"><span className="version-dot" />Agent status refreshes every five seconds.</div></section>}

          {activeSection === 'settings' && <section className="panel detail-panel"><div className="eyebrow">APPLICATION SETTINGS</div><h1>Settings</h1><p className="page-description">Configure the StackPrime API endpoint used by this desktop application.</p><form className="workflow-form embedded" onSubmit={saveAPIURL}><label>API base URL</label><input type="url" required value={apiURLInput} onChange={e => setApiURLInput(e.target.value)} placeholder="https://app.stackprimeconsulting.com.ng" /><p className="muted">Remote endpoints must use HTTPS. HTTP is accepted only for localhost development. Changing the endpoint clears the current in-memory session.</p><div className="form-actions"><button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Save API endpoint'}</button></div></form><div className="settings-meta"><p>Current endpoint: <strong>{apiURL}</strong></p><p>Signed in as: <strong>{user?.email || '—'}</strong></p><p>Organisation context is derived from your authenticated account by the API.</p></div></section>}

          <footer className="page-footer"><span>STACKPRIME CONSULTING</span><span>SECURE. SCALABLE. CONNECTED.</span></footer>
        </div>
      </main>
    </div>
  )
}

export default App








