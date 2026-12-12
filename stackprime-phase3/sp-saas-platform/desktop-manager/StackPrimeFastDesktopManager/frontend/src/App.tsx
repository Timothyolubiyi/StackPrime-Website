import { useCallback, useEffect, useState } from 'react'
import { GetStatus } from '../bindings/stackprime/spfast-desktop-manager/agentservice'
import type { AgentStatus } from '../bindings/stackprime/spfast-desktop-manager/models'
import './App.css'

type Section = 'overview' | 'endpoint' | 'monitoring' | 'intelligence' | 'diagnostics'

const navigation: { id: Section; label: string; icon: string }[] = [
  { id: 'overview', label: 'Overview', icon: '◫' },
  { id: 'endpoint', label: 'Endpoint', icon: '▣' },
  { id: 'monitoring', label: 'Monitoring', icon: '⌁' },
  { id: 'intelligence', label: 'Intelligence', icon: '✧' },
  { id: 'diagnostics', label: 'Diagnostics', icon: '⌘' },
]

function App() {
  const [section, setSection] = useState<Section>('overview')
  const [status, setStatus] = useState<AgentStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      const result = await GetStatus()
      setStatus(result)
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), 5000)
    return () => window.clearInterval(timer)
  }, [refresh])

  const running = status?.running === true
  const connected = status?.ipcConnected === true
  const enrolled = status?.enrolled === true
  const serviceLabel = loading ? 'Checking' : running ? 'Running' : status?.state || 'Unavailable'

  const pageTitle = navigation.find(item => item.id === section)?.label || 'Overview'

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">SP</div>
          <div>
            <div className="brand-name">STACKPRIME</div>
            <div className="brand-product">SP FAST ENTERPRISE</div>
          </div>
        </div>

        <div className="workspace-label">WORKSPACE</div>
        <nav className="navigation">
          {navigation.map(item => (
            <button
              key={item.id}
              className={`nav-item ${section === item.id ? 'active' : ''}`}
              onClick={() => setSection(item.id)}
            >
              <span className="nav-icon">{item.icon}</span>
              {item.label}
              {item.id === 'overview' && <span className="nav-indicator" />}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="agent-mini">
            <div className={`mini-indicator ${running ? 'online' : 'offline'}`} />
            <div>
              <strong>SP Fast Agent</strong>
              <span>{serviceLabel}</span>
            </div>
          </div>
          <div className="sidebar-version">DESKTOP MANAGER · 0.1.0</div>
          <div className="sidebar-copyright">© StackPrime Consulting Ltd</div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb">
            <span>SP FAST</span><span className="crumb-separator">/</span><strong>{pageTitle}</strong>
          </div>
          <div className="topbar-right">
            <span className="local-badge"><span /> LOCAL MANAGER</span>
            <button className="refresh-button" onClick={() => void refresh()} disabled={refreshing}>
              <span className={refreshing ? 'spin' : ''}>↻</span>
              Refresh
            </button>
          </div>
        </header>

        <div className="page-content">
          <div className="page-heading">
            <div>
              <div className="eyebrow">NETWORK PERFORMANCE OPERATIONS</div>
              <h1>{pageTitle}</h1>
              <p>Manage your SP Fast Enterprise monitoring environment.</p>
            </div>
            <div className="live-status">
              <span className={`status-dot ${running ? 'green' : 'red'}`} />
              {running ? 'Agent service active' : 'Agent service inactive'}
            </div>
          </div>

          {error && (
            <div className="error-banner">
              <strong>Unable to retrieve Agent status</strong>
              <span>{error}</span>
            </div>
          )}

          {section === 'overview' && (
            <>
              <div className="metrics-grid">
                <Metric label="AGENT SERVICE" value={serviceLabel} detail={status?.serviceName || 'spfast-agent'} state={running ? 'good' : 'bad'} icon="◈" />
                <Metric label="LOCAL IPC" value={connected ? 'Connected' : 'Disconnected'} detail={status?.ipcMessage || 'Waiting for Agent status'} state={connected ? 'good' : 'bad'} icon="⌁" />
                <Metric label="DEVICE ENROLMENT" value={enrolled ? 'Enrolled' : 'Not enrolled'} detail={status?.deviceId || 'No device identity available'} state={enrolled ? 'good' : 'neutral'} icon="▣" />
                <Metric label="PLATFORM CONNECTION" value={status?.connection || 'Unknown'} detail={status?.platformStatus || 'Awaiting Agent status'} state={status?.connection?.toLowerCase() === 'connected' ? 'good' : 'neutral'} icon="◎" />
              </div>

              <div className="section-heading">
                <div><h2>Agent operations</h2><p>Live status reported by the local Windows Agent.</p></div>
                <span className="subtle-label">AUTO-REFRESH · 5 SECONDS</span>
              </div>

              <div className="content-grid">
                <div className="panel agent-panel">
                  <div className="panel-header">
                    <div><h3>Local Agent</h3><p>Windows service integration</p></div>
                    <span className={`pill ${running ? 'pill-green' : 'pill-red'}`}>{serviceLabel}</span>
                  </div>
                  <div className="agent-visual">
                    <div className={`agent-orbit ${running ? 'orbit-active' : ''}`}>
                      <div className="agent-core">SP</div>
                    </div>
                    <div className="agent-visual-copy">
                      <strong>{running ? 'Agent is operational' : 'Agent is not running'}</strong>
                      <span>{status?.message || 'Waiting for the local Agent service.'}</span>
                    </div>
                  </div>
                  <div className="detail-list">
                    <Detail label="Windows service" value={status?.serviceName || 'spfast-agent'} />
                    <Detail label="Installation" value={status?.installed ? 'Installed' : 'Not detected'} />
                    <Detail label="Product identity" value={status?.product || 'sp-fast'} />
                    <Detail label="Agent version" value={status?.version || 'Not reported'} />
                  </div>
                </div>

                <div className="panel connection-panel">
                  <div className="panel-header">
                    <div><h3>Connectivity</h3><p>Agent communication channels</p></div>
                    <span className="connection-icon">⌁</span>
                  </div>
                  <div className="connection-row">
                    <div className="connection-symbol">▣</div>
                    <div className="connection-copy"><strong>Desktop Manager ↔ Agent</strong><span>Local Windows named pipe</span></div>
                    <span className={`connection-state ${connected ? 'good-text' : 'bad-text'}`}>{connected ? 'Connected' : 'Offline'}</span>
                  </div>
                  <div className="connection-row">
                    <div className="connection-symbol">◎</div>
                    <div className="connection-copy"><strong>Agent ↔ SaaS Platform</strong><span>{status?.server || 'Platform endpoint not reported'}</span></div>
                    <span className="connection-state">{status?.connection || 'Unknown'}</span>
                  </div>
                  <div className="connection-note">
                    <span className="info-icon">i</span>
                    Local IPC status and SaaS connectivity are independent signals.
                  </div>
                </div>
              </div>

              <div className="panel platform-panel">
                <div className="panel-header">
                  <div><h3>Enterprise monitoring platform</h3><p>Capabilities planned for the connected SP Fast SaaS workspace</p></div>
                  <span className="pill pill-neutral">SaaS integration pending</span>
                </div>
                <div className="capability-grid">
                  <Capability icon="▤" title="Endpoint fleet" description="Manage monitoring Agents across organisational locations." />
                  <Capability icon="⌁" title="Network intelligence" description="Correlate performance measurements across endpoints." />
                  <Capability icon="◷" title="Historical trends" description="Investigate performance history and emerging patterns." />
                  <Capability icon="✧" title="Recommendations" description="Surface optimisation advice and root-cause guidance." />
                </div>
              </div>
            </>
          )}

          {section === 'endpoint' && (
            <div className="panel">
              <div className="panel-header"><div><h3>Local endpoint identity</h3><p>Identity and enrolment information reported by the Agent</p></div><span className="pill pill-neutral">Local device</span></div>
              <div className="detail-list spacious">
                <Detail label="Device ID" value={status?.deviceId || 'Not available'} />
                <Detail label="Product" value={status?.product || 'sp-fast'} />
                <Detail label="Enrolment" value={enrolled ? 'Enrolled' : 'Not enrolled'} />
                <Detail label="Agent service" value={status?.serviceName || 'spfast-agent'} />
                <Detail label="Operating platform" value={status?.platformStatus || 'Not reported'} />
                <Detail label="Server" value={status?.server || 'Not configured or not reported'} />
              </div>
              <div className="notice">Organisation-wide endpoint enrolment and management require the SP Fast SaaS device-management API integration.</div>
            </div>
          )}

          {section === 'monitoring' && (
            <div className="panel">
              <div className="panel-header"><div><h3>Monitoring operations</h3><p>Local Agent reporting and monitoring readiness</p></div><span className="pill pill-neutral">Agent telemetry integration pending</span></div>
              <div className="metrics-grid inner-metrics">
                <Metric label="LAST HEARTBEAT" value={status?.lastHeartbeat || 'Not reported'} detail="Agent-reported timestamp" state="neutral" icon="◷" />
                <Metric label="LAST STATUS CHECK" value={status?.lastCheck || 'Not reported'} detail="Local Agent status" state="neutral" icon="↻" />
              </div>
              <div className="notice">Live network measurements, multi-region probes, historical time series, SLA tracking and alert configuration will appear here after the Enterprise telemetry pipeline is connected.</div>
            </div>
          )}

          {section === 'intelligence' && (
            <div className="panel">
              <div className="panel-header"><div><h3>Network intelligence</h3><p>Enterprise-wide analysis and operational recommendations</p></div><span className="pill pill-neutral">SaaS integration pending</span></div>
              <div className="capability-grid intelligence-grid">
                <Capability icon="⌁" title="Cross-endpoint correlation" description="Identify shared network degradation across branches, offices and remote endpoints." />
                <Capability icon="◷" title="Performance history" description="Analyse latency, packet loss, jitter, throughput and availability over time." />
                <Capability icon="✧" title="Root-cause guidance" description="Connect network symptoms with likely causes and investigation steps." />
                <Capability icon="⌃" title="Capacity intelligence" description="Identify capacity constraints, recurring bottlenecks and optimisation opportunities." />
                <Capability icon="◎" title="Regional comparison" description="Compare customer endpoint performance against regional measurement nodes." />
                <Capability icon="▤" title="SLA intelligence" description="Track service objectives, availability and provider performance." />
              </div>
            </div>
          )}

          {section === 'diagnostics' && (
            <div className="panel">
              <div className="panel-header"><div><h3>Agent diagnostics</h3><p>Service, communication and update diagnostics</p></div><button className="refresh-button" onClick={() => void refresh()}>↻ Recheck</button></div>
              <div className="detail-list spacious">
                <Detail label="Service state" value={status?.state || 'Unknown'} />
                <Detail label="Service message" value={status?.message || 'No message reported'} />
                <Detail label="IPC connection" value={status?.ipcMessage || 'Not available'} />
                <Detail label="Last heartbeat" value={status?.lastHeartbeat || 'Not reported'} />
                <Detail label="Last check" value={status?.lastCheck || 'Not reported'} />
                <Detail label="Last error" value={status?.lastError || 'None reported'} />
                <Detail label="Update available" value={status?.updateAvailable ? 'Yes' : 'No'} />
                <Detail label="Update required" value={status?.updateRequired ? 'Yes' : 'No'} />
                <Detail label="Latest version" value={status?.latestVersion || 'Not reported'} />
                <Detail label="Minimum supported version" value={status?.minSupportedVersion || 'Not reported'} />
                <Detail label="Diagnostic reason" value={status?.reason || 'None reported'} />
              </div>
            </div>
          )}

          <footer className="page-footer">
            <span>STACKPRIME · SECURE SCALABLE CONNECTED</span>
            <span>SP FAST ENTERPRISE DESKTOP MANAGER</span>
          </footer>
        </div>
      </main>
    </div>
  )
}

function Metric({ label, value, detail, state, icon }: { label: string; value: string; detail: string; state: string; icon: string }) {
  return <div className="metric-card"><div className="metric-top"><span>{label}</span><span className="metric-icon">{icon}</span></div><div className={`metric-value ${state === 'good' ? 'good-text' : state === 'bad' ? 'bad-text' : ''}`}>{value}</div><div className="metric-detail">{detail}</div></div>
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div className="detail-row"><span>{label}</span><strong title={value}>{value}</strong></div>
}

function Capability({ icon, title, description }: { icon: string; title: string; description: string }) {
  return <div className="capability"><span className="capability-icon">{icon}</span><div><strong>{title}</strong><p>{description}</p></div></div>
}

export default App
