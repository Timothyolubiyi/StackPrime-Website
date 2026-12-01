# StackPrime SP VAS Premium
## Windows User Installation Manual

**Publisher:** StackPrime Consulting Ltd  
**Product:** SP VAS Premium  
**Application:** SP VAS Desktop Manager  
**Installer version:** 0.1.0  
**Platform:** Windows 10/11, 64-bit

### 1. Purpose

This guide explains how to install and start using SP VAS Premium on a Windows workstation. SP VAS provides controlled asset and service discovery, assessment findings, and downloadable PDF reports.

Use the Desktop Manager for the supported user workflow. Do not attempt to operate the agent by manually editing its internal files unless directed by StackPrime Support.

### 2. Before installation

Confirm that:

- The computer runs a supported 64-bit Windows version.
- You have permission to install software and approve the Windows service installation.
- You have a working internet connection.
- You have an active SP VAS entitlement associated with your StackPrime account.
- You have the authority to assess every asset you intend to include.

Close older SP VAS Desktop Manager instances before installing an update.

### 3. Obtain the installer

Download the SP VAS Desktop Manager installer from the StackPrime SaaS product/download area when the release is available to your account.

The installer currently identified for version 0.1.0 is:

`stackprimedesktopmanager-amd64-installer.exe`

Before running an installer, verify that it came from the official StackPrime distribution channel. Do not install executable files received from untrusted sources.

### 4. Install the Desktop Manager

1. Locate the downloaded installer in Windows File Explorer.
2. Double-click the installer.
3. Approve the Windows installation prompt if displayed.
4. Follow the installer screens to complete installation.
5. Launch **SP VAS Desktop Manager** from the installed application shortcut or Windows application list.

The installer is configured for a per-user installation scope. Windows may still request permission for operations that install or manage the background agent service.

### 5. Sign in and connect

1. Open SP VAS Desktop Manager.
2. Sign in using the StackPrime account associated with your SP VAS entitlement.
3. Allow the application to connect to the StackPrime SaaS service.
4. Confirm that the application displays the expected signed-in account and product access.
5. If access is denied, confirm the account and entitlement with your organisation administrator.

The Desktop Manager uses the StackPrime SaaS endpoint:

`https://app.stackprimeconsulting.com.ng`

Do not replace this endpoint with an untrusted address.

### 6. Background agent

SP VAS uses a Windows background agent for supported discovery operations.

The installed service is identified as:

- Windows service: `spvas-agent`
- Service executable: `spvas-agent.exe`
- Service mode: automatic startup
- Service account: LocalSystem
- Configuration and log directory: `C:\ProgramData\StackPrime\spvas\`

The agent's status interface uses the local named pipe:

`\\.\pipe\StackPrime\SPVAS\Status`

These are implementation details for support and troubleshooting. Do not delete the ProgramData directory or manually alter the agent configuration while an assessment is running.

### 7. Create an authorised assessment

1. Open the assessment area in SP VAS Desktop Manager.
2. Create a new assessment draft.
3. Enter only the assets and address ranges explicitly approved by the asset owner.
4. Review the proposed scope carefully.
5. Supply the required authorisation reference.
6. Confirm that you have permission to perform the requested discovery.
7. Submit or queue the assessment only after the application accepts the scope and confirms the required entitlement.

SP VAS uses SAFE_DISCOVERY controls. Scope validation rejects unsupported or unrestricted scope patterns, including URLs, wildcards, unrestricted ranges and duplicate entries.

Never attempt to bypass scope validation.

### 8. Review findings

When an assessment completes:

1. Open the assessment findings view.
2. Review discovered assets and exposed services.
3. Examine the evidence associated with each finding.
4. Review severity and vulnerability information where available.
5. Read the remediation guidance.
6. Record ownership and remediation actions through your organisation's normal change process.

A finding is a prompt for verification and remediation, not automatic proof that a system is exploitable.

### 9. Generate and download a PDF report

1. Open the completed assessment.
2. Select the report-generation action.
3. Wait for report generation to complete.
4. Open the reports area.
5. Select the generated report and use the available download action.
6. Store the PDF in an access-controlled location.

Reports may contain sensitive infrastructure details. Share them only with authorised recipients.

### 10. Troubleshooting

**Cannot sign in**
- Confirm internet access.
- Confirm that the account is registered and verified.
- Check that the account has the required product entitlement.
- Contact your organisation administrator if access remains unavailable.

**Application cannot connect**
- Confirm that the workstation can reach `https://app.stackprimeconsulting.com.ng`.
- Check corporate proxy, DNS and outbound firewall policies.
- Retry after connectivity is restored.

**Agent is unavailable**
- Check Windows Services for `spvas-agent`.
- If the service is stopped, use the supported application or your administrator's service-management procedure.
- Review `C:\ProgramData\StackPrime\spvas\agent.log` if accessible.
- Do not delete agent files or configuration to try to repair the service.

**Assessment cannot be queued**
- Check the assessment scope for unsupported entries.
- Confirm the authorisation reference and explicit confirmation.
- Confirm that the organisation has an active SP VAS entitlement.
- Ask an administrator to review the account's access.

**Report is not available**
- Confirm that the assessment has completed.
- Retry report generation if the application offers that action.
- Check the reports list again.
- Provide the assessment reference to StackPrime Support if the issue persists.

### 11. Updates and removal

Install updates only from the official StackPrime SaaS distribution channel. Follow the release-specific update instructions.

Before uninstalling, allow active assessments to finish and download any reports you need. Use Windows Installed Apps or the supplied uninstaller. Do not manually remove service or ProgramData files unless StackPrime Support instructs you to do so.

### 12. Security and responsible use

- Assess only assets for which you have documented permission.
- Keep account credentials private.
- Do not share reports publicly.
- Protect local logs and downloaded reports.
- Do not disable endpoint protection or Windows security controls to force an installation.
- Stop and contact the asset owner if the approved scope is unclear.

### 13. Support

StackPrime Consulting Ltd  
Website: https://stackprimeconsulting.com.ng  
SaaS: https://app.stackprimeconsulting.com.ng  
Support: support@stackprimeconsulting.com.ng

**Document:** SP VAS Premium Windows User Installation Manual  
**Version:** 1.0
