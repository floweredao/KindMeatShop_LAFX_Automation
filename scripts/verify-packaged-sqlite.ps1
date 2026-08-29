param(
  [Parameter(Mandatory = $true)]
  [string]$ExecutablePath,
  [string]$EvidenceDirectory = "release/sqlite-smoke"
)

$ErrorActionPreference = "Stop"

function Invoke-ElectronLedgerSmoke {
  param(
    [string]$RuntimePath,
    [string]$Scenario
  )

  $startInfo = [System.Diagnostics.ProcessStartInfo]::new()
  $startInfo.FileName = $RuntimePath
  $startInfo.UseShellExecute = $false
  foreach ($argument in @(
    "apps/desktop/qa/provenance-ledger-smoke.mjs"
    "--scenario"
    $Scenario
  )) {
    $startInfo.ArgumentList.Add($argument)
  }
  $process = [System.Diagnostics.Process]::Start($startInfo)
  $process.WaitForExit()
  if ($process.ExitCode -ne 0) {
    throw "Electron SQLite smoke failed: $Scenario"
  }
}

function Start-PackagedApp {
  param(
    [string]$Path,
    [string]$UserDataPath,
    [System.Diagnostics.Process]$LedgerWatcher = $null
  )

  $ledgerName = "label-provenance.sqlite3"
  $watcher = [System.IO.FileSystemWatcher]::new($UserDataPath, $ledgerName)
  $watcher.IncludeSubdirectories = $true
  $watcher.EnableRaisingEvents = $true
  $argument = "--user-data-dir=`"$UserDataPath`""
  $process = Start-Process -FilePath $Path -ArgumentList $argument -PassThru
  try {
    $databases = @(Get-ChildItem $UserDataPath -Recurse -File -Filter $ledgerName)
    if ($databases.Count -eq 0) {
      $change = $watcher.WaitForChanged(
        [System.IO.WatcherChangeTypes]::Created,
        15000
      )
      if ($change.TimedOut) {
        throw "Packaged application did not create the provenance database"
      }
      $databases = @(Get-ChildItem $UserDataPath -Recurse -File -Filter $ledgerName)
    }
    if ($databases.Count -ne 1 -or $databases[0].Length -le 0) {
      throw "Packaged application did not open exactly one non-empty provenance database"
    }
    if (-not $process.WaitForInputIdle(15000) -or $process.HasExited) {
      throw "Packaged application did not reach an interactive message loop"
    }
    if ($null -ne $LedgerWatcher) {
      if (-not $LedgerWatcher.WaitForExit(15000)) {
        $LedgerWatcher.Kill($true)
        throw "Timed out waiting for packaged ledger state transition"
      }
      $watchOutput = $LedgerWatcher.StandardOutput.ReadToEnd()
      $watchError = $LedgerWatcher.StandardError.ReadToEnd()
      if ($LedgerWatcher.ExitCode -ne 0) {
        throw "Packaged ledger state watcher failed: $watchError"
      }
      Write-Host $watchOutput
    }
    return $databases[0]
  }
  finally {
    $watcher.Dispose()
    if ($null -ne $LedgerWatcher -and -not $LedgerWatcher.HasExited) {
      $LedgerWatcher.Kill($true)
      $LedgerWatcher.WaitForExit()
    }
    if (-not $process.HasExited) {
      Stop-Process -Id $process.Id -Force
      $process.WaitForExit()
    }
  }
}

$originalAppData = $env:APPDATA
$originalElectronRunAsNode = $env:ELECTRON_RUN_AS_NODE
$originalTemp = $env:TEMP
$originalTmp = $env:TMP
$smokeRoot = Join-Path $env:RUNNER_TEMP "친절정육점-sqlite-smoke"
$appDataRoot = Join-Path $smokeRoot "한글 사용자 데이터"
$tempRoot = Join-Path $smokeRoot "한글 임시 폴더"
$evidenceRoot = [System.IO.Path]::GetFullPath($EvidenceDirectory)

Remove-Item $smokeRoot -Recurse -Force -ErrorAction SilentlyContinue
New-Item $appDataRoot -ItemType Directory -Force | Out-Null
New-Item $tempRoot -ItemType Directory -Force | Out-Null
New-Item $evidenceRoot -ItemType Directory -Force | Out-Null

try {
  $env:APPDATA = $appDataRoot
  $env:TEMP = $tempRoot
  $env:TMP = $tempRoot

  $firstDatabase = Start-PackagedApp `
    -Path $ExecutablePath `
    -UserDataPath $appDataRoot
  & node `
    "apps/desktop/qa/packaged-ledger-probe.mjs" `
    "seed" `
    $firstDatabase.FullName
  if ($LASTEXITCODE -ne 0) {
    throw "Packaged ledger pending-run seed failed"
  }
  $watcherInfo = [System.Diagnostics.ProcessStartInfo]::new()
  $watcherInfo.FileName = "node"
  $watcherInfo.UseShellExecute = $false
  $watcherInfo.RedirectStandardOutput = $true
  $watcherInfo.RedirectStandardError = $true
  foreach ($argument in @(
    "apps/desktop/qa/packaged-ledger-probe.mjs"
    "watch"
    $firstDatabase.FullName
    (Join-Path $evidenceRoot "packaged-startup.json")
  )) {
    $watcherInfo.ArgumentList.Add($argument)
  }
  $ledgerWatcher = [System.Diagnostics.Process]::Start($watcherInfo)
  $watcherReady = $ledgerWatcher.StandardOutput.ReadLine()
  if ($watcherReady -ne "PACKAGED_LEDGER_WATCH_READY") {
    if (-not $ledgerWatcher.HasExited) {
      $ledgerWatcher.Kill($true)
      $ledgerWatcher.WaitForExit()
    }
    throw "Packaged ledger state watcher did not become ready"
  }
  $secondDatabase = Start-PackagedApp `
    -Path $ExecutablePath `
    -UserDataPath $appDataRoot `
    -LedgerWatcher $ledgerWatcher
  if ($firstDatabase.FullName -ne $secondDatabase.FullName) {
    throw "Packaged application reopen used a different provenance database"
  }
  & node `
    "apps/desktop/qa/packaged-ledger-probe.mjs" `
    "verify" `
    $secondDatabase.FullName `
    (Join-Path $evidenceRoot "packaged-startup.json")
  if ($LASTEXITCODE -ne 0) {
    throw "Packaged ledger reopen proof failed"
  }

  $databases = @(Get-ChildItem $appDataRoot -Recurse -File -Filter "label-provenance.sqlite3")
  if ($databases.Count -ne 1) {
    throw "Expected exactly one packaged provenance database, found $($databases.Count)"
  }
  $database = $databases[0]
  if ($database.Length -le 0) {
    throw "Packaged provenance database is empty"
  }
  if ($database.FullName.StartsWith((Resolve-Path "release/win-unpacked").Path)) {
    throw "Packaged provenance database was created inside the application bundle"
  }
  if (-not $database.FullName.Contains("한글 사용자 데이터")) {
    throw "Packaged provenance database did not use the non-ASCII user-data root"
  }

  $sourceRuntimeRoot = (Resolve-Path (Split-Path $ExecutablePath -Parent)).Path
  $smokeRuntimeRoot = Join-Path $tempRoot "electron-smoke-runtime"
  New-Item $smokeRuntimeRoot -ItemType Directory -Force | Out-Null
  Copy-Item `
    (Join-Path $sourceRuntimeRoot "*") `
    $smokeRuntimeRoot `
    -Recurse `
    -Force
  $smokeRuntime = Join-Path $smokeRuntimeRoot (Split-Path $ExecutablePath -Leaf)
  & bun `
    "scripts/prepare-electron-smoke-runtime.mjs" `
    (Resolve-Path $ExecutablePath).Path `
    $smokeRuntime
  if ($LASTEXITCODE -ne 0) {
    throw "Isolated Electron smoke runtime preparation failed"
  }
  $env:ELECTRON_RUN_AS_NODE = "1"
  $env:KINDMEAT_LEDGER_EVIDENCE_DIR = $evidenceRoot
  Invoke-ElectronLedgerSmoke -RuntimePath $smokeRuntime -Scenario "fresh-and-reopen"
  Invoke-ElectronLedgerSmoke -RuntimePath $smokeRuntime -Scenario "corruption-and-recovery"

  $fresh = Get-Content (Join-Path $evidenceRoot "fresh-and-reopen.json") -Raw |
    ConvertFrom-Json
  $recovery = Get-Content (Join-Path $evidenceRoot "corruption-and-recovery.json") -Raw |
    ConvertFrom-Json
  foreach ($report in @($fresh, $recovery)) {
    if (
      $report.result -ne "PASS" -or
      $report.runtime.platform -ne "win32" -or
      $report.runtime.arch -ne "x64" -or
      -not $report.cleanup.rootRemoved
    ) {
      throw "Electron SQLite smoke report did not satisfy the Windows package contract"
    }
  }
  $freshChecks = @{}
  foreach ($check in @($fresh.checks)) {
    $freshChecks[$check.label] = [bool]$check.passed
  }

  $summary = [ordered]@{
    status = "PASS"
    executable = (Resolve-Path $ExecutablePath).Path
    packagedLaunches = 2
    packagedDatabase = [ordered]@{
      path = $database.FullName
      size = $database.Length
      sha256 = (Get-FileHash $database.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
      nonAsciiUserData = $true
      outsideApplicationBundle = $true
    }
    runtime = $fresh.runtime
    freshAndReopenChecks = @($fresh.checks).Count
    corruptionAndRecoveryChecks = @($recovery.checks).Count
    transactionCommit = [bool]$freshChecks["baseline_points_at_committed_run"]
    transactionRollback = [bool]$freshChecks["transaction_batch_rolled_back"]
    migrationReopen = [bool]$freshChecks["reopen_without_recovery"]
    backupIntegrity = [bool]$freshChecks["backup_integrity_ok"]
    cleanup = "smoke roots removed in finally"
  }
  $summary | ConvertTo-Json -Depth 8 |
    Set-Content (Join-Path $evidenceRoot "windows-package.json") -Encoding utf8
}
finally {
  Remove-Item Env:KINDMEAT_LEDGER_EVIDENCE_DIR -ErrorAction SilentlyContinue
  if ($null -eq $originalElectronRunAsNode) {
    Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  } else {
    $env:ELECTRON_RUN_AS_NODE = $originalElectronRunAsNode
  }
  $env:APPDATA = $originalAppData
  $env:TEMP = $originalTemp
  $env:TMP = $originalTmp
  Remove-Item $smokeRoot -Recurse -Force -ErrorAction SilentlyContinue
}
