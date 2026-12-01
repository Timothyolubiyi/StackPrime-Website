<#
.SYNOPSIS
  Builds the web app on this PC and publishes it to the droplet (and refreshes the nginx config).
  Run ship.ps1 first when the API changed; this script only touches the web app and nginx.

.EXAMPLE
  .\ship-web.ps1 -Server app.stackprimeconsulting.com.ng
#>
param(
  [Parameter(Mandatory = $true)][string]$Server,
  [string]$Key = "$HOME\.ssh\sp_saas_deploy"
)
$ErrorActionPreference = 'Stop'

function Run([string]$What, [scriptblock]$Block) {
  Write-Host "==> $What" -ForegroundColor Cyan
  & $Block
  if ($LASTEXITCODE -ne 0) { throw "Failed: $What (exit code $LASTEXITCODE)" }
}

$web    = (Resolve-Path (Join-Path $PSScriptRoot '..\web')).Path
$bundle = Join-Path $env:TEMP 'sp-web-dist.tgz'
$target = "deploy@$Server"
$opts   = @('-i', $Key, '-o', 'StrictHostKeyChecking=accept-new')

Run "Install web dependencies"        { npm --prefix $web install }
Run "Build the web app"               { npm --prefix $web run build }
Run "Pack the build"                  { tar -czf $bundle -C (Join-Path $web 'dist') . }
Run "Upload the build"                { scp @opts $bundle "${target}:/tmp/web-dist.tgz" }
Run "Upload the nginx config"         { ssh @opts $target 'mkdir -p /opt/sp-saas/deploy/nginx' ; scp @opts "$PSScriptRoot\nginx\app.conf" "${target}:/opt/sp-saas/deploy/nginx/app.conf" }

$remote = @'
set -euo pipefail
cd /opt/sp-saas/deploy
sed -i 's/\r$//' nginx/app.conf
mkdir -p web-dist
# Copy the new files over the old ones. Old hashed assets stay for 30 days, so a browser that still holds
# the previous index.html keeps working while the new one rolls out.
rm -rf /tmp/web-new && mkdir -p /tmp/web-new
tar -xzf /tmp/web-dist.tgz -C /tmp/web-new
cp -a /tmp/web-new/. web-dist/
rm -rf /tmp/web-new /tmp/web-dist.tgz
find web-dist/assets -type f -mtime +30 -delete 2>/dev/null || true
docker compose exec -T nginx nginx -t
docker compose exec -T nginx nginx -s reload
echo "web app published"
'@
$remote = $remote -replace "`r", ""
Run "Publish on the server"           { $remote | ssh @opts $target 'bash -s' }

Remove-Item $bundle -ErrorAction SilentlyContinue
$page = Invoke-WebRequest "https://$Server/" -UseBasicParsing
if ($page.Content -notmatch 'id="root"') { throw "The site answered, but it does not look like the web app." }
Write-Host "Done. https://$Server/ is serving the new web app." -ForegroundColor Green
