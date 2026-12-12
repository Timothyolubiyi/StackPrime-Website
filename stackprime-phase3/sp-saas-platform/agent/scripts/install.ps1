<#
.SYNOPSIS
  Installs or upgrades the StackPrime Agent.
  Preserves existing Device and Probe service configurations and running states.
#>
param(
  [string]$Server,
  [string]$Token
)

$ErrorActionPreference = 'Stop'

$principal = New-Object Security.Principal.WindowsPrincipal(
  [Security.Principal.WindowsIdentity]::GetCurrent()
)

if (-not $principal.IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator
)) {
  throw "Run this in PowerShell as Administrator."
}

$exe = Get-ChildItem -Path $PSScriptRoot -Filter '*-agent.exe' |
  Select-Object -First 1

if (-not $exe) {
  throw "The agent program was not found next to this script."
}

$name = [IO.Path]::GetFileNameWithoutExtension($exe.Name)
$dest = Join-Path $env:ProgramFiles "StackPrime\$name"
New-Item -ItemType Directory -Path $dest -Force | Out-Null
$target = Join-Path $dest $exe.Name

$serviceNames = @($name)

if ($name -eq 'spfast-agent') {
  $serviceNames += @(
    'spfast-regional-probe',
    'spfast-private-probe'
  )
}

# Detect existing Device service before stopping anything.
$existing = Get-Service -Name $name -ErrorAction SilentlyContinue

$runningServices = @()

foreach ($serviceName in $serviceNames) {
  $service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue

  if ($service -and $service.Status -eq 'Running') {
    $runningServices += $serviceName
  }
}

try {
  foreach ($serviceName in $runningServices) {
    Stop-Service -Name $serviceName -Force
  }

  Copy-Item -Path $exe.FullName -Destination $target -Force
  Write-Host "Installed $target"

  if ($Server -and $Token) {
    if ($existing) {
      Write-Host "Existing Device registration preserved; enrolment skipped."
    }
    else {
      & $target enrol --server $Server --token $Token

      if ($LASTEXITCODE -ne 0) {
        throw "Enrolment failed."
      }

      & $target install-service

      if ($LASTEXITCODE -ne 0) {
        throw "Installing the Device service failed."
      }
    }

    Write-Host "Device Agent installation completed."
  }
  elseif (-not $existing) {
    Write-Host ""
    Write-Host "Next, open Devices in the web app and create an enrolment code."
    Write-Host "Then run:"
    Write-Host "  & '$target' enrol --server https://app.stackprimeconsulting.com.ng --token <code>"
    Write-Host "  & '$target' install-service"
  }

  if ($name -eq 'spfast-agent') {
    Write-Host ""
    Write-Host "SP Fast Probe configurations and services are preserved."
  }
}
finally {
  foreach ($serviceName in $runningServices) {
    Start-Service -Name $serviceName -ErrorAction Continue
  }
}
