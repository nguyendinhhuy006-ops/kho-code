param(
  [string]$FrontendHost = 'quantrikpi-frontend.vercel.app',
  [int]$ApiPort = 3003
)
$ErrorActionPreference = 'Stop'
$appDir = Split-Path -Parent $PSScriptRoot
$binaryPath = Join-Path $appDir '.data/cloudflared-verified.exe'
if (-not (Test-Path -LiteralPath $binaryPath)) { throw 'Run node scripts/download-cloudflared.mjs first.' }
if ($FrontendHost -notmatch '^[a-zA-Z0-9.-]+$') { throw 'Invalid frontend hostname.' }
$health = Invoke-RestMethod "http://127.0.0.1:$ApiPort/api/health" -TimeoutSec 10
if (-not $health.ok -or $health.database -ne 'postgresql') { throw 'PostgreSQL API is not ready.' }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$outPath = Join-Path $appDir ".data/online-tunnel-$stamp.log"
$errPath = Join-Path $appDir ".data/online-tunnel-$stamp.err.log"
$tunnelProcess = Start-Process -FilePath $binaryPath -ArgumentList @(
  'tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', "http://127.0.0.1:$ApiPort",
  '--http-host-header', $FrontendHost
) -WorkingDirectory $appDir -WindowStyle Hidden -RedirectStandardOutput $outPath -RedirectStandardError $errPath -PassThru
[pscustomobject]@{ pid = $tunnelProcess.Id; apiPort = $ApiPort; frontendHost = $FrontendHost; stdout = $outPath; stderr = $errPath } |
  ConvertTo-Json | Set-Content -LiteralPath (Join-Path $appDir '.data/online-tunnel-process.json') -Encoding utf8
[pscustomobject]@{ ProcessId = $tunnelProcess.Id; Log = $errPath }
