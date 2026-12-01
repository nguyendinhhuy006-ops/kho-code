param([switch]$Once)
$ErrorActionPreference = 'Stop'
$appDir = Split-Path -Parent $PSScriptRoot
$deployDir = Join-Path (Split-Path -Parent $appDir) 'vercel-frontend-20261110'
$logPath = Join-Path $appDir '.data/auto-online.log'
$mutex = New-Object System.Threading.Mutex($false, 'Local\QuanTriKPI-Online')
if (-not $mutex.WaitOne(0)) { exit 0 }
function Write-OnlineLog([string]$message) {
  Add-Content -LiteralPath $logPath -Encoding utf8 -Value "$(Get-Date -Format o) $message"
}
try {
  do {
    try {
      $health = $null
      try { $health = Invoke-RestMethod 'http://127.0.0.1:3003/api/health' -TimeoutSec 10 } catch { }
      if (-not $health.ok) {
        & powershell.exe -NoProfile -File (Join-Path $PSScriptRoot 'start-online-api.ps1') | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'API startup failed; will retry.' }
        Start-Sleep -Seconds 10
        $health = Invoke-RestMethod 'http://127.0.0.1:3003/api/health' -TimeoutSec 10
      }
      if (-not $health.ok -or $health.database -ne 'postgresql') { throw 'PostgreSQL API not ready.' }
      $statePath = Join-Path $appDir '.data/online-tunnel-process.json'
      $tunnel = $null
      if (Test-Path -LiteralPath $statePath) { $tunnel = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json }
      $process = $null
      if ($tunnel) { $process = Get-Process -Id $tunnel.pid -ErrorAction SilentlyContinue }
      if (-not $process -or $process.ProcessName -ne 'cloudflared-verified') {
        & powershell.exe -NoProfile -File (Join-Path $PSScriptRoot 'start-online-tunnel.ps1') | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Tunnel startup failed; will retry.' }
        $tunnel = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
      }
      $tunnelUrl = $null
      for ($attempt = 0; $attempt -lt 30; $attempt++) {
        $tunnelLog = Get-Content -LiteralPath $tunnel.stderr -Raw -ErrorAction SilentlyContinue
        if ($tunnelLog -match 'https://[a-z0-9-]+\.trycloudflare\.com') { $tunnelUrl = $Matches[0]; break }
        Start-Sleep -Seconds 2
      }
      if (-not $tunnelUrl) { throw 'Waiting for tunnel URL.' }
      $remoteHealth = Invoke-RestMethod "$tunnelUrl/api/health" -TimeoutSec 30
      if (-not $remoteHealth.ok) { throw 'Tunnel API not ready.' }
      $markerPath = Join-Path $appDir '.data/online-deployed-tunnel.txt'
      $deployedUrl = if (Test-Path -LiteralPath $markerPath) { (Get-Content -LiteralPath $markerPath -Raw).Trim() } else { '' }
      if ($deployedUrl -ne $tunnelUrl) {
        $configPath = Join-Path $deployDir 'vercel.json'
        $config = [System.IO.File]::ReadAllText($configPath)
        $updated = $config -replace 'https://[a-z0-9-]+\.trycloudflare\.com', $tunnelUrl
        [System.IO.File]::WriteAllText($configPath, $updated)
        Write-OnlineLog "Deploying new tunnel $tunnelUrl"
        Push-Location $deployDir
        try {
          & npx.cmd --no-install vercel --prod --yes *>> $logPath
          if ($LASTEXITCODE -ne 0) { throw 'Vercel deployment failed; will retry.' }
        } finally { Pop-Location }
        $onlineHealth = Invoke-RestMethod 'https://quantrikpi-frontend.vercel.app/api/health' -TimeoutSec 30
        if (-not $onlineHealth.ok) { throw 'Vercel API check failed; will retry.' }
        Set-Content -LiteralPath $markerPath -Value $tunnelUrl -Encoding utf8
      }
      Write-OnlineLog 'Online API and tunnel healthy.'
    } catch {
      Write-OnlineLog $_.Exception.Message
      if ($Once) { throw }
    }
    if (-not $Once) { Start-Sleep -Seconds 60 }
  } while (-not $Once)
} finally { $mutex.ReleaseMutex(); $mutex.Dispose() }
