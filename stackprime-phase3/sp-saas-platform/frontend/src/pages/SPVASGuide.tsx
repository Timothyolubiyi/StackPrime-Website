import { Link } from 'react-router-dom';
import { Page, Panel, Notice } from '../ui';

const manuals = [
  {
    title: 'Windows User Installation Manual',
    description: 'Install SP VAS Desktop Manager, connect your account, understand the Windows agent, and generate your first report.',
    pdf: '/manuals/SP-VAS-Windows-Installation-Manual-v3.pdf',
    source: '/manuals/SP-VAS-Windows-Installation-Manual.md'
  },
  {
    title: 'SAFE_DISCOVERY & Service Discovery Guide',
    description: 'Prepare authorised scope, submit an assessment, interpret service and vulnerability observations, and handle findings responsibly.',
    pdf: '/manuals/SP-VAS-Service-Discovery-Guide-v3.pdf',
    source: '/manuals/SP-VAS-Service-Discovery-Guide.md'
  },
  {
    title: 'Cross-Platform Agent Installation Manual',
    description: 'Install and enrol the SP VAS Premium background agent on Windows, Linux and macOS, including platform prerequisites, security, troubleshooting and removal.',
    pdf: '/manuals/SP-VAS-Agent-Cross-Platform-Installation-Manual-v1.pdf',
    source: '/manuals/SP-VAS-Agent-Cross-Platform-Installation-Manual.md'
  }
];

export function SPVASGuide() {
  return (
    <Page
      title="SP VAS User Guide"
      intro="Installation, authorised discovery operations, findings review and report handling."
    >
      <Notice kind="info">
        SP VAS is for authorised assessment of explicitly approved assets. Always obtain
        written permission and use the approved scope before submitting discovery work.
      </Notice>

      <Panel title="Product documentation" note="Download a PDF for offline use, or open the Markdown source.">
        <div className="guide-manual-list">
          {manuals.map((manual) => (
            <article className="guide-manual" key={manual.pdf}>
              <div>
                <h3>{manual.title}</h3>
                <p>{manual.description}</p>
                <div className="row">
                  <a className="btn btn-primary btn-small" href={manual.pdf} download>
                    Download PDF manual
                  </a>
                  <a className="btn btn-quiet btn-small" href={manual.source} target="_blank" rel="noreferrer">
                    Read text version
                  </a>
                </div>
              </div>
            </article>
          ))}
        </div>
      </Panel>

      <Panel title="Installation at a glance">
        <ol className="guide-steps">
          <li>On Windows, download and install the SP VAS Desktop Manager from the StackPrime product release area. Desktop Manager is a separate Windows application.</li>
          <li>Launch Desktop Manager and sign in with the account holding the SP VAS entitlement.</li>
          <li>Confirm Desktop Manager connects to the StackPrime SaaS service.</li>
          <li>For background device monitoring on Windows, Linux or macOS, install the separate SP VAS Premium agent using the Cross-Platform Agent Installation Manual.</li>
          <li>Generate a device enrolment code from the platform Devices page, enrol the agent and confirm the device appears in the organisation.</li>
          <li>Prepare an explicitly authorised assessment scope and provide its authorisation reference.</li>
          <li>Review assessment findings and generate the PDF report after the assessment completes. Agent installation alone does not perform vulnerability scanning.</li>
        </ol>
      </Panel>

      <Panel title="SAFE_DISCOVERY workflow">
        <ol className="guide-steps">
          <li><strong>Authorise:</strong> obtain written approval from the asset owner.</li>
          <li><strong>Scope:</strong> include only approved assets and supported address ranges.</li>
          <li><strong>Validate:</strong> resolve scope errors; do not bypass validation safeguards.</li>
          <li><strong>Confirm:</strong> provide the authorisation reference and explicit confirmation.</li>
          <li><strong>Review:</strong> inspect assets, services, evidence, vulnerability references and remediation guidance.</li>
          <li><strong>Report:</strong> generate and securely store the assessment PDF.</li>
        </ol>
      </Panel>

      <Panel title="Important service details">
        <p>The Windows background agent is registered as <code>spvas-agent</code>.</p>
        <p>Agent support logs are located under <code>C:\ProgramData\StackPrime\spvas\</code>.</p>
        <p>The local status interface uses <code>\\.\pipe\StackPrime\SPVAS\Status</code>.</p>
        <p className="muted small">These are support details. Do not manually edit agent configuration or remove service files unless instructed by StackPrime Support.</p>
      </Panel>

      <Panel title="Need help?">
        <p>Contact StackPrime Support at <a href="mailto:support@stackprimeconsulting.com.ng">support@stackprimeconsulting.com.ng</a>.</p>
        <p><Link to="/">Return to products</Link></p>
      </Panel>
    </Page>
  );
}





