# StackPrime agents

One small program, built twice: `spvas-agent` (SP VAS Premium) and `spfast-agent` (SP Fast Enterprise). It runs in the background on a customer's computer and:

1. **Enrols** with the platform using a one-time code from the web app's Devices page.
2. **Checks in** every few minutes (a "heartbeat"), so the dashboard shows the computer online, its version, and whether an update is available or required.
3. **Stays quiet** when the organisation's plan lapses, and **stops for good** when the device is removed in the web app.
4. Will **run each product's checks** (speed measurements, scans) through a plug-in point (`runner.Probe`). Those checks are not written yet because what they should do is still an open decision (scope section 10). Until then the agent proves the whole enrol, check-in, update and removal path.

Supported: Windows 10/11 and Server 2019+, macOS 12+, Linux; Intel/AMD (x64) and ARM64. Mobile is Phase 4.

## Safety choices

- Talks only to the platform address given at enrolment, and only over **https** (plain http is allowed only for a platform running on the same computer, while testing).
- The device credential is a long random secret the platform stores only as a hash. On the computer it lives in a folder readable only by administrators (`C:\ProgramData\StackPrime\<product>`, `/etc/stackprime/<product>`, or `/Library/Application Support/StackPrime/<product>`). It is not kept in the per-user keychain because the agent runs as a system service, where a user keychain is not available. Anyone with administrator rights on that computer can read it; removing the device in the web app invalidates it at once.
- Failed check-ins back off (30 seconds doubling up to 15 minutes) with a little randomness, so a platform outage is not followed by every agent calling at the same second.
- No inbound ports. The agent only makes outbound requests.
- The packages are **not signed yet** (open decision: code-signing certificates). Windows SmartScreen and macOS Gatekeeper will warn. `install.sh` clears the macOS quarantine flag; on Windows choose "More info, Run anyway". Signing is the fix.

## Commands

```
spfast-agent enrol --server https://app.stackprimeconsulting.com.ng --token spe_...
spfast-agent install-service      # runs in the background and starts at boot
spfast-agent status               # enrolment details, and what the platform says
spfast-agent run                  # run in this window (the service does this for you)
spfast-agent uninstall-service
```

Enrolling and installing need administrator (Windows) or root (macOS, Linux) rights.

## Build and test

Install Go once: `winget install GoLang.Go` (then open a new PowerShell window).

```powershell
cd sp-saas-platform\agent
go mod tidy      # downloads the one dependency and writes go.sum (needs internet, first time only)
go test ./...
.\scripts\build.ps1 -Version 1.0.0
```

`build.ps1` runs `go vet` and the tests, builds both agents for Windows, Linux and macOS (x64 and ARM64), packs them (`.zip` for Windows, `.tar.gz` for the rest, each with an install script), and prints a table of file names, sizes and checksums. 12 packages are written to `agent\dist`.

## Publish

For each package: `deploy\upload-artifact.ps1` copies it to the server and prints the values to enter. Then in the web app: **Admin, Releases**, create a draft version, add each file, and publish. The platform names are `windows`, `linux-tar` and `macos`, with `x64` or `arm64`.

## Not done yet

Windows `.msi`, Linux `.deb` and `.rpm`, and macOS `.pkg` installers (they need WiX, nfpm and a Mac build machine, plus signing certificates), automatic self-update, and the product checks themselves.





## SP Fast Regional and Private Probes

SP Fast supports two independent monitoring probe services:

- **Regional Probe:** Shared regional monitoring infrastructure.
- **Private Probe:** Organisation-scoped monitoring infrastructure.

Both use dedicated probe credentials and separate configuration files. They do not require Device enrolment and do not interfere with SP VAS assessment execution or SP Fast Device monitoring.

### Probe commands

```powershell
# Configure a Regional Probe (credential is read from standard input)
.\spfast-agent.exe probe-configure --kind regional --server https://app.stackprimeconsulting.com.ng

# Configure a Private Probe
.\spfast-agent.exe probe-configure --kind private --server https://app.stackprimeconsulting.com.ng

# Install the corresponding Windows service
.\spfast-agent.exe probe-install-service --kind regional
.\spfast-agent.exe probe-install-service --kind private

# Remove a probe service (configuration is retained)
.\spfast-agent.exe probe-uninstall-service --kind regional
.\spfast-agent.exe probe-uninstall-service --kind private