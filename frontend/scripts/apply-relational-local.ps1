$ErrorActionPreference = 'Stop'
$appDir = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $appDir
$listeners = @(Get-NetTCPConnection -State Listen -LocalPort 3001,3003 -ErrorAction SilentlyContinue)
foreach ($listener in $listeners) {
  if ($listener.OwningProcess -notin @(18464,2412)) { throw "Unexpected backend PID $($listener.OwningProcess); inspect before migration." }
  $backendProcess = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
  if ($backendProcess.Name -ne 'node.exe' -or $backendProcess.CommandLine -notmatch 'server[/\\]index\.ts') {
    throw 'Listener is not the expected Node API.'
  }
}
$oldPort = $env:API_PORT
$oldSecure = $env:COOKIE_SECURE
try {
  foreach ($processId in ($listeners.OwningProcess | Select-Object -Unique)) { Stop-Process -Id $processId -ErrorAction Stop }
  if (Get-NetTCPConnection -State Listen -LocalPort 3001,3003 -ErrorAction SilentlyContinue) { throw 'Backend still listening; aborting migration.' }
  & node scripts/migrate-relational.mjs --apply
  if ($LASTEXITCODE -ne 0) { throw "Migration exited $LASTEXITCODE; inspect logs. Source should be unchanged if transaction rolled back." }
} finally {
  if (-not (Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue)) {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $env:API_PORT = '3001'
    $env:COOKIE_SECURE = 'false'
    $localApi = Start-Process -FilePath (Get-Command node).Source -ArgumentList 'server/index.ts' -WorkingDirectory $appDir -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput (Join-Path $appDir ".data/relational-api-$stamp.log") `
      -RedirectStandardError (Join-Path $appDir ".data/relational-api-$stamp.err.log")
    Write-Output "Local API PID $($localApi.Id)"
  }
  $env:API_PORT = $oldPort
  $env:COOKIE_SECURE = $oldSecure
  & (Join-Path $PSScriptRoot 'start-online-api.ps1')
}
