<#
.SYNOPSIS
  Tests, builds and packages both agents (SP VAS and SP Fast Enterprise) for every supported system.
  Needs Go: winget install GoLang.Go   (then open a new PowerShell window)

.EXAMPLE
  .\build.ps1 -Version 1.0.0
#>
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$Out = (Join-Path $PSScriptRoot '..\dist'),
  [ValidateSet('both', 'spfast', 'spvas')][string]$Product = 'both'
)
$ErrorActionPreference = 'Stop'

if ($Version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') { throw "The version should look like 1.0.0 or 1.0.0-rc.1." }
if (-not (Get-Command go -ErrorAction SilentlyContinue)) { throw "Go is not installed. Run: winget install GoLang.Go  (then open a new PowerShell window)" }

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Out  = [IO.Path]::GetFullPath($Out)

if (Test-Path $Out) {
  $existing = Get-ChildItem -LiteralPath $Out -Force | Select-Object -First 1
  if ($existing) {
    throw "Output directory is not empty. Choose a new -Out directory to protect existing release artifacts: $Out"
  }
} else {
  New-Item -ItemType Directory -Path $Out -Force | Out-Null
}

New-Item -ItemType Directory -Path (Join-Path $Out 'stage') | Out-Null

$products = @(
  @{ name = 'spvas';  slug = 'sp-vas'  },
  @{ name = 'spfast'; slug = 'sp-fast' }
)

if ($Product -ne 'both') {
  $products = @($products | Where-Object { $_.name -eq $Product })
}
# platform / arch are the names the platform uses (Admin > Releases)
$targets = @(
  @{ goos = 'windows'; goarch = 'amd64'; platform = 'windows';   arch = 'x64';   ext = '.exe'; zip = $true  },
  @{ goos = 'windows'; goarch = 'arm64'; platform = 'windows';   arch = 'arm64'; ext = '.exe'; zip = $true  },
  @{ goos = 'linux';   goarch = 'amd64'; platform = 'linux-tar'; arch = 'x64';   ext = '';     zip = $false },
  @{ goos = 'linux';   goarch = 'arm64'; platform = 'linux-tar'; arch = 'arm64'; ext = '';     zip = $false },
  @{ goos = 'darwin';  goarch = 'amd64'; platform = 'macos';     arch = 'x64';   ext = '';     zip = $false },
  @{ goos = 'darwin';  goarch = 'arm64'; platform = 'macos';     arch = 'arm64'; ext = '';     zip = $false }
)

Push-Location $root
try {
  Write-Host "==> Checking the code (go vet, go test)" -ForegroundColor Cyan
  go vet ./...
  if ($LASTEXITCODE -ne 0) { throw "go vet found problems." }
  go test ./...
  if ($LASTEXITCODE -ne 0) { throw "The tests failed." }

  $rows = @()
  foreach ($p in $products) {
    foreach ($t in $targets) {
      $agent = "$($p.name)-agent"
      $pkg   = "$agent-$Version-$($t.platform)-$($t.arch)"
      $stage = Join-Path $Out "stage\$pkg"
      New-Item -ItemType Directory -Path $stage -Force | Out-Null

      Write-Host "==> Building $pkg" -ForegroundColor Cyan
      $env:GOOS = $t.goos; $env:GOARCH = $t.goarch; $env:CGO_ENABLED = '0'
      $ld = "-s -w -X main.version=$Version -X main.productName=$($p.name) -X main.productSlug=$($p.slug)"
      go build -trimpath -ldflags $ld -o (Join-Path $stage "$agent$($t.ext)") ./cmd/agent
      if ($LASTEXITCODE -ne 0) { throw "Build failed for $pkg." }

      $script = if ($t.goos -eq 'windows') { 'install.ps1' } else { 'install.sh' }
      Copy-Item (Join-Path $PSScriptRoot $script) $stage

      if ($t.zip) {
        $file = "$pkg.zip"
        Compress-Archive -Path (Join-Path $stage '*') -DestinationPath (Join-Path $Out $file)
      } else {
        $file = "$pkg.tar.gz"
        tar -czf (Join-Path $Out $file) -C (Join-Path $Out 'stage') $pkg
        if ($LASTEXITCODE -ne 0) { throw "Could not pack $file." }
      }
      $path = Join-Path $Out $file
      $rows += [pscustomobject]@{
        Product = $p.slug; System = $t.platform; Processor = $t.arch; File = $file
        Size = (Get-Item $path).Length; SHA256 = (Get-FileHash $path -Algorithm SHA256).Hash.ToLower()
      }
    }
  }
}
finally {
  Pop-Location
  Remove-Item Env:GOOS, Env:GOARCH, Env:CGO_ENABLED -ErrorAction SilentlyContinue
}
Remove-Item (Join-Path $Out 'stage') -Recurse -Force

$rows | Format-Table -AutoSize
$rows | Export-Csv (Join-Path $Out 'RELEASE.csv') -NoTypeInformation
Write-Host "Done. $($rows.Count) packages are in $Out" -ForegroundColor Green
Write-Host "Next: upload each with deploy\upload-artifact.ps1, then add and publish them in Admin > Releases."
