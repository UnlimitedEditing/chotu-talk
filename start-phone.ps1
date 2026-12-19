# Starts the Chotu Talk relay + a temporary Cloudflare tunnel and prints a link to open on your phone.
#   .\start-phone.ps1 -Persona QuestGiver
# Ctrl+C (or closing the window) stops both. The link works only while this is running, and only with its token.
param([string]$Persona = '', [int]$Port = 8787, [switch]$NoKokoro)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) { throw 'cloudflared is not installed (winget install Cloudflare.cloudflared).' }

$token = -join ((48..57) + (97..102) | Get-Random -Count 18 | ForEach-Object { [char]$_ })
$env:RELAY_TOKEN = $token; $env:PORT = "$Port"
# Optional Kokoro voice server (tts_server.py). Needs a Python with torch + kokoro; set CHOTU_TTS_PY to override.
$ttsPy = if ($env:CHOTU_TTS_PY) { $env:CHOTU_TTS_PY } else { 'D:\chotu-kokoro-venv\Scripts\python.exe' }
$useKokoro = (-not $NoKokoro) -and (Test-Path $ttsPy)
$tts = $null; $ownTts = $false
function Test-Tts { try { (Invoke-WebRequest 'http://127.0.0.1:8788/health' -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { $false } }
if ($useKokoro -and -not (Test-Tts)) {
  $env:PYTHONIOENCODING = 'utf-8'; if (-not $env:HF_HOME) { $env:HF_HOME = 'D:\hf-cache' }
  $tts = Start-Process $ttsPy -ArgumentList "`"$here\tts_server.py`"" -PassThru -WindowStyle Hidden -RedirectStandardOutput (Join-Path $env:TEMP 'chotu-tts.log') -RedirectStandardError (Join-Path $env:TEMP 'chotu-tts.err')
  $ownTts = $true
  Write-Host 'Starting the Kokoro voice (first run downloads ~330 MB)...'
  for ($i = 0; $i -lt 120 -and -not (Test-Tts); $i++) { Start-Sleep 3 }
  if (-not (Test-Tts)) { Write-Host 'Kokoro did not come up; continuing without it (see %TEMP%\chotu-tts.err).' -ForegroundColor Yellow; $useKokoro = $false }
}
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
  $link = "$url/#t=$token" + $(if ($useKokoro) { '&engine=kokoro' } else { '' }) + $(if ($Persona) { "&persona=$([uri]::EscapeDataString($Persona))" } else { '' })
  Write-Host ''
  Write-Host 'Open this on your phone (it carries the token, so do not share it):' -ForegroundColor Cyan
  Write-Host $link -ForegroundColor Green
  Write-Host ''
  Write-Host 'Running. Press Ctrl+C to stop the relay and the tunnel.'
  Wait-Process -Id $relay.Id
} finally {
  foreach ($p in @($cf, $relay) + $(if ($ownTts) { @($tts) } else { @() })) { if ($p -and -not $p.HasExited) { Stop-Process -Id $p.Id -Force } }
}
