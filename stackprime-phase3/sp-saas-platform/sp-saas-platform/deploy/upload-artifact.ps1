<#
.SYNOPSIS
  Copies one installer to the droplet and prints exactly what to enter in Admin > Releases.
  The file never goes through the web app: it is copied straight to the server over SSH, then checked there.

.EXAMPLE
  .\upload-artifact.ps1 -Server app.stackprimeconsulting.com.ng -Slug sp-fast -Version 1.0.0 -File .\spfast-agent-1.0.0.msi
#>
param(
  [Parameter(Mandatory = $true)][string]$Server,
  [Parameter(Mandatory = $true)][string]$Slug,
  [Parameter(Mandatory = $true)][string]$Version,
  [Parameter(Mandatory = $true)][string]$File,
  [string]$Key = "$HOME\.ssh\sp_saas_deploy"
)
$ErrorActionPreference = 'Stop'

if (-not (Test-Path $File)) { throw "File not found: $File" }
$name = Split-Path $File -Leaf
if ($name -notmatch '^[A-Za-z0-9._-]{1,200}$') { throw "Rename the file to use only letters, numbers, dots, dashes and underscores (no spaces)." }
if ($Slug -notmatch '^[a-z0-9-]{1,100}$') { throw "The product slug should look like sp-fast." }
if ($Version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') { throw "The version should look like 1.4.0 or 1.4.0-rc.1." }

$hash   = (Get-FileHash $File -Algorithm SHA256).Hash.ToLower()
$size   = (Get-Item $File).Length
$dir    = "/opt/sp-saas/artifacts/$Slug/$Version"
$target = "deploy@$Server"
$opts   = @('-i', $Key, '-o', 'StrictHostKeyChecking=accept-new')

Write-Host "==> Copying $name ($([math]::Round($size / 1MB, 1)) MB)" -ForegroundColor Cyan
ssh @opts $target "mkdir -p '$dir'"
if ($LASTEXITCODE -ne 0) { throw "Could not create the folder on the server." }
scp @opts $File "${target}:$dir/$name"
if ($LASTEXITCODE -ne 0) { throw "The copy failed." }

Write-Host "==> Checking the copy on the server" -ForegroundColor Cyan
$remote = (ssh @opts $target "sha256sum '$dir/$name'") -split '\s+' | Select-Object -First 1
if ($remote -ne $hash) { throw "The checksum on the server ($remote) does not match your file ($hash). Try again." }

Write-Host ""
Write-Host "Done. In Admin > Releases, add a file to version $Version with:" -ForegroundColor Green
Write-Host "  File name : $name"
Write-Host "  Size      : $size"
Write-Host "  SHA-256   : $hash"
Write-Host "  Stored at : $Slug/$Version/$name"
