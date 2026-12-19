# Starts the Chotu Talk relay + a temporary Cloudflare tunnel and prints a link to open on your phone.
#   .\start-phone.ps1 -Persona QuestGiver
# Ctrl+C (or closing the window) stops both. The link works only while this is running, and only with its token.
param([string]$Persona = '', [int]$Port = 8787)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) { throw 'cloudflared is not installed (winget install Cloudflare.cloudflared).' }

$token = -join ((48..57) + (97..102) | Get-Random -Count 18 | ForEach-Object { [char]$_ })
$env:RELAY_TOKEN = $token; $env:PORT = "$Port"
$relayLog = Join-Path $env:TEMP 'chotu-relay.log'; $cfLog = Join-Path $env:TEMP 'chotu-cloudflared.log'
Remove-Item $relayLog, $cfLog, "$relayLog.err" -ErrorAction SilentlyContinue
$relay = Start-Process node -ArgumentList "`"$here\relay.mjs`"" -PassThru -WindowStyle Hidden -RedirectStandardOutput $relayLog -RedirectStandardError "$relayLog.err"
$cf = $null
try {
  Start-Sleep 2
  if ($relay.HasExited) { throw "relay failed to start: $(Get-Content "$relayLog.err" -Raw)" }
  $cf = Start-Process cloudflared -ArgumentList "tunnel --no-autoupdate --url http://localhost:$Port" -PassThru -WindowStyle Hidden -RedirectStandardError $cfLog
  $url = $null
  for ($i = 0; $i -lt 60 -and -not $url; $i++) {
    Start-Sleep 1
    if (Test-Path $cfLog) { $m = Select-String -Path $cfLog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1; if ($m) { $url = $m.Matches[0].Value } }
  }
  if (-not $url) { throw "no tunnel URL after 60 s; see $cfLog" }
  # a brand-new trycloudflare hostname takes a few seconds to resolve; don't hand out the link before it does
  $hostName = ([uri]$url).Host
  for ($i = 0; $i -lt 45; $i++) { try { Resolve-DnsName $hostName -Type A -DnsOnly -ErrorAction Stop | Out-Null; break } catch { Start-Sleep 2 } }
  $link = "$url/#t=$token" + $(if ($Persona) { "&persona=$([uri]::EscapeDataString($Persona))" } else { '' })
  Write-Host ''
  Write-Host 'Open this on your phone (it carries the token, so do not share it):' -ForegroundColor Cyan
  Write-Host $link -ForegroundColor Green
  Write-Host ''
  Write-Host 'Running. Press Ctrl+C to stop the relay and the tunnel.'
  Wait-Process -Id $relay.Id
} finally {
  foreach ($p in @($cf, $relay)) { if ($p -and -not $p.HasExited) { Stop-Process -Id $p.Id -Force } }
}
