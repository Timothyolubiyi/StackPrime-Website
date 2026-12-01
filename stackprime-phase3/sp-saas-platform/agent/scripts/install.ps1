<#
.SYNOPSIS
  Installs the StackPrime agent on this Windows computer. Open PowerShell as Administrator first.

.EXAMPLE
  .\install.ps1 -Server https://app.stackprimeconsulting.com.ng -Token spe_xxxxxxxx
#>
param(
  [string]$Server,
  [string]$Token
)
$ErrorActionPreference = 'Stop'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Run this in a PowerShell window opened as Administrator."
}

$exe = Get-ChildItem -Path $PSScriptRoot -Filter '*-agent.exe' | Select-Object -First 1
if (-not $exe) { throw "The agent program was not found next to this script." }
$name = [IO.Path]::GetFileNameWithoutExtension($exe.Name)

$dest = Join-Path $env:ProgramFiles "StackPrime\$name"
New-Item -ItemType Directory -Path $dest -Force | Out-Null
$target = Join-Path $dest $exe.Name

# Upgrading: a running program cannot be replaced, so stop the service first and start it again afterwards.
$existing = Get-Service -Name $name -ErrorAction SilentlyContinue
if ($existing -and $existing.Status -eq 'Running') { Stop-Service -Name $name -Force }
Copy-Item $exe.FullName $target -Force
if ($existing) { Start-Service -Name $name }
Write-Host "Installed $target"

if ($Server -and $Token) {
  & $target enrol --server $Server --token $Token
  if ($LASTEXITCODE -ne 0) { throw "Enrolment failed (see the message above)." }
  & $target install-service
  if ($LASTEXITCODE -ne 0) { throw "Installing the service failed (see the message above)." }
  Write-Host "Done. This computer will appear under Devices in the web app within a few minutes."
} elseif (-not $existing) {
  Write-Host ""
  Write-Host "Next, in the web app open Devices, create an enrolment code, then run:"
  Write-Host "  & '$target' enrol --server https://app.stackprimeconsulting.com.ng --token <code>"
  Write-Host "  & '$target' install-service"
}
