$ErrorActionPreference = 'Stop'
$appDir = Split-Path -Parent $PSScriptRoot
try {
  $health = Invoke-RestMethod 'http://127.0.0.1:3003/api/health' -TimeoutSec 5
  if ($health.ok -and $health.database -eq 'postgresql') { Write-Output 'Online API already running on 127.0.0.1:3003'; exit 0 }
} catch { }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$oldPort = $env:API_PORT
$oldSecure = $env:COOKIE_SECURE
try {
  $env:API_PORT = '3003'
  $env:COOKIE_SECURE = 'true'
  $apiProcess = Start-Process -FilePath (Get-Command node).Source -ArgumentList 'server/index.ts' -WorkingDirectory $appDir -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $appDir ".data/online-api-$stamp.log") `
    -RedirectStandardError (Join-Path $appDir ".data/online-api-$stamp.err.log")
  [pscustomobject]@{ pid = $apiProcess.Id; port = 3003; secureCookie = $true } |
    ConvertTo-Json | Set-Content -LiteralPath (Join-Path $appDir '.data/online-api-process.json') -Encoding utf8
  Write-Output "Started online API, PID $($apiProcess.Id), port 3003"
} finally {
  $env:API_PORT = $oldPort
  $env:COOKIE_SECURE = $oldSecure
}
