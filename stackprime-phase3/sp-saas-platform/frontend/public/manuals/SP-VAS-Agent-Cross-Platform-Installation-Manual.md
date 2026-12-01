# SP VAS Premium Agent
## Cross-Platform Installation Manual

Version 1.0  
StackPrime Consulting Ltd

## 1. Purpose

This manual explains how to install and enrol the SP VAS Premium background agent on supported Windows, Linux and macOS computers.

The agent connects an enrolled computer to the StackPrime SaaS platform. Its current functions include device enrolment, periodic check-ins, reporting device status, responding to platform entitlement status and handling device removal.

IMPORTANT: The background agent's product-specific discovery and vulnerability scanning checks have not yet been implemented. Installing the agent does not itself execute a vulnerability assessment. Assessment creation, execution, findings review and PDF report generation are separate SP VAS SaaS functionality.

The SP VAS Desktop Manager is a separate Windows application. This manual covers the background agent, not the Desktop Manager.

## 2. Supported platforms

| Operating system | Supported versions | Architectures |
|---|---|---|
| Windows | Windows 10 and 11 | x64 and ARM64 |
| Windows Server | 2019 and later | x64 and ARM64 |
| Linux | Supported Linux distributions | x64 and ARM64 |
| macOS | macOS 12 and later | x64 and ARM64 |

Mobile operating systems are not supported.

## 3. Prerequisites

Before installation, ensure that you have:

- Access to the StackPrime SaaS platform.
- An organisation with the appropriate product entitlement.
- Administrator privileges on Windows, or root/sudo privileges on Linux and macOS.
- Network access for outbound HTTPS connections.
- A one-time enrolment code generated from the platform Devices page.
- The correct package for your operating system and processor architecture.

The agent does not require inbound firewall ports. It initiates outbound connections to the platform address supplied during enrolment.

## 4. Download the correct package

Download the SP VAS Premium agent package from the StackPrime platform release area.

The release naming convention is:

Windows:
- spvas-agent-VERSION-windows-x64.zip
- spvas-agent-VERSION-windows-arm64.zip

Linux:
- spvas-agent-VERSION-linux-tar-x64.tar.gz
- spvas-agent-VERSION-linux-tar-arm64.tar.gz

macOS:
- spvas-agent-VERSION-macos-x64.tar.gz
- spvas-agent-VERSION-macos-arm64.tar.gz

Replace VERSION with the published release version.

Do not install a package built for a different operating system or processor architecture.

Only use a release marked as published in the platform release area.

## 5. Windows installation

### 5.1 Extract the package

1. Download the Windows ZIP package matching your computer architecture.
2. Extract the ZIP archive into a working folder.
3. Confirm that the folder contains the SP VAS agent executable and install.ps1.

### 5.2 Install and enrol

1. Open Windows PowerShell as Administrator.
2. Change directory to the extracted package folder.
3. Run: `.\install.ps1 -Server https://app.stackprimeconsulting.com.ng -Token YOUR_ENROLMENT_CODE` 

4. Allow the installer to register the Windows service.

### 5.3 Verify the service

Run `Get-Service spvas-agent` to verify the service.

### 5.4 Manual service management

Use `.\spvas-agent.exe status` to check status, `.\spvas-agent.exe run` for interactive troubleshooting, and `.\spvas-agent.exe uninstall-service` to uninstall the service.

Do not enrol a computer that is already enrolled. Follow the platform device-removal procedure before attempting re-enrolment.

## 6. Linux installation

### 6.1 Extract the package

1. Download the Linux TAR.GZ package matching x64 or ARM64.
2. Transfer the archive to the target Linux computer.
3. Extract it using `tar -xzf PACKAGE_NAME.tar.gz`.
4. Open a terminal in the extracted directory.

### 6.2 Install and enrol

1. Ensure the install.sh script is executable using `chmod +x install.sh`.
2. Run the installer as root or with sudo, supplying the platform server and enrolment code:

`sudo ./install.sh --server https://app.stackprimeconsulting.com.ng --token YOUR_ENROLMENT_CODE`

3. Allow the installer to install and enrol the agent.

### 6.3 Linux data and permissions

The agent executable is installed under `/usr/local/bin`. Product configuration and service data are stored under `/etc/stackprime`. Installation and service management require root privileges.

Use `sudo spvas-agent status` to check the agent status.


## 7. macOS installation

### 7.1 Extract the package

1. Download the macOS TAR.GZ package matching Intel x64 or Apple Silicon ARM64.
2. Open Terminal and change to the downloaded package directory.
3. Extract the archive using `tar -xzf PACKAGE_NAME.tar.gz`.

### 7.2 Install and enrol

1. Make the installer executable using `chmod +x install.sh`.
2. Run the installer with administrator privileges and your enrolment code:

`sudo ./install.sh --server https://app.stackprimeconsulting.com.ng --token YOUR_ENROLMENT_CODE`

3. Follow the installer output and allow the service installation to complete.

### 7.3 macOS security and data

The agent is installed under `/usr/local/bin`. Product configuration and service data are stored under `/Library/Application Support/StackPrime`. The installer attempts to clear the macOS quarantine attribute. Packages are currently unsigned, so macOS may still display security warnings.

Use `sudo spvas-agent status` to check the agent status.


## 8. Device enrolment and platform connectivity

1. Sign in to the StackPrime SaaS platform.
2. Open the organisation's Devices page.
3. Generate a one-time enrolment code for the SP VAS Premium agent.
4. Install and enrol the target computer using the platform URL and generated code.
5. Confirm that the computer appears in the Devices page.
6. Allow the agent to check in periodically so the platform can report its current status.

Protect enrolment codes. Do not publish them in scripts, screenshots, tickets or source repositories. Use each code only for its intended device and follow platform expiry rules where applicable.

## 9. Network and security requirements

- Permit outbound HTTPS connectivity to `app.stackprimeconsulting.com.ng`.
- No inbound firewall ports are required by the agent.
- Protect local agent installation and configuration directories with operating-system permissions.
- Do not share device credentials or enrolment tokens.
- Keep operating systems and endpoint security software updated.
- Use only authorised organisation devices and approved product entitlements.

## 10. Agent status and operational behaviour

The agent periodically checks in with the StackPrime platform. Temporary connectivity failures trigger retry backoff, beginning at approximately 30 seconds and increasing up to approximately 15 minutes with jitter.

The platform can report device connectivity, agent version, update availability or required updates. The agent observes the organisation's entitlement state and device-removal status.


## 11. Troubleshooting

### Agent does not appear online

- Confirm that the computer has internet access.
- Confirm outbound HTTPS access to the StackPrime platform.
- Check that the agent service or process is running.
- Verify that the computer appears under the correct organisation in the Devices page.
- Check local operating-system logs and agent output for errors.

### Enrolment reports that the computer is already enrolled

Do not repeatedly enrol the same computer. Locate its existing registration under Devices. If re-enrolment is genuinely required, follow the supported device-removal and local uninstall procedure first.

### Permission denied during installation

- Windows: open PowerShell using Run as administrator.
- Linux: run installation and service-management commands with sudo or as root.
- macOS: use sudo for installation and service-management commands.

### Operating-system security warning

Current agent packages are unsigned. Windows SmartScreen or macOS Gatekeeper may display warnings. Verify that the package came from the official StackPrime release area before proceeding. Do not disable operating-system security protections globally.

## 12. Uninstallation and device removal

Before removing an enrolled computer, open the StackPrime platform Devices page and follow the organisation's device-removal procedure.

Use the agent's supported `uninstall-service` command with the required administrator or root privileges. Remove remaining product data only when instructed by the official removal procedure or StackPrime Support.

Windows: `spvas-agent.exe uninstall-service`.

Linux and macOS: `sudo spvas-agent uninstall-service`.

Do not manually delete service files or configuration while the service is running.

## 13. Current product limitations

- The background agent currently supports enrolment, periodic check-ins, device status and device-removal handling.
- Product-specific discovery and vulnerability scanning checks are not yet implemented in the agent.
- Automatic self-update is not yet implemented.
- Windows MSI, Linux DEB/RPM and macOS PKG installers are not currently provided by this package workflow.
- Mobile operating systems are not supported.
- The SP VAS Desktop Manager is a separate Windows application.
- Assessment execution, findings and PDF reports are separate SaaS functionality; installing this agent does not itself perform an assessment.

## 14. Responsible use

Only enrol devices belonging to your organisation or devices for which you have explicit permission. Protect enrolment codes and device credentials. Follow your organisation's security policies and StackPrime's authorised-use requirements.

## 15. Support

For installation and operational assistance, contact StackPrime Support:

support@stackprimeconsulting.com.ng

StackPrime Consulting Ltd
Secure Scalable Connected

