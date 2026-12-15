<#
.SYNOPSIS
  Measures start time, idle memory and idle CPU of WispCode or VS Code on one folder.

.DESCRIPTION
  Each run launches the editor on -Repo with -File open, waits until the window title
  shows the file, samples CPU once a second while it settles (language server indexing),
  then samples idle memory and CPU of the whole process tree it started
  (WebView2, helpers and language servers included). The first run is a warm-up and is
  not recorded. Only processes this script started are closed.

  WispCode has no command-line folder argument, so for WispCode the script backs up
  session.json, trust.json and settings.json, points them at -Repo, and restores the
  originals when it finishes. Its open tabs are remembered per folder, so the warm-up
  run asks you to open -File once by hand.

.EXAMPLE
  ./bench.ps1 -Editor WispCode -Exe ..\..\src-tauri\target\release\wispcode.exe -Repo C:\bench\excalidraw -File packages/excalidraw/scene/Renderer.ts -LanguageServers Off
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('WispCode', 'VSCode')][string]$Editor,
  [Parameter(Mandatory)][string]$Exe,
  [Parameter(Mandatory)][string]$Repo,
  [Parameter(Mandatory)][string]$File,
  [Parameter(Mandatory)][ValidateSet('On', 'Off')][string]$LanguageServers,
  [int]$Runs = 5,
  [int]$SettleSeconds = 90,
  [int]$IdleSeconds = 30,
  [int]$TimeoutSeconds = 90,
  # A one-second sample above this share of the machine counts as busy, e.g. indexing.
  [double]$BusyPercent = 1.0,
  # Prepended to PATH for the editor only, e.g. a folder holding typescript-language-server.
  [string]$ServerPath = '',
  [string]$Out = ''
)

$ErrorActionPreference = 'Stop'
if (-not $Out) { $Out = Join-Path $PSScriptRoot 'results.csv' }
Set-StrictMode -Version Latest

$Exe = (Resolve-Path $Exe).Path
$Repo = (Resolve-Path $Repo).Path
$target = Join-Path $Repo $File
if (-not (Test-Path $target -PathType Leaf)) { throw "File not found: $target" }
$fileName = Split-Path $target -Leaf
$folderName = Split-Path $Repo -Leaf
$version = (Get-Item $Exe).VersionInfo.ProductVersion

function Get-Tree([int]$RootId) {
  $all = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId
  $ids = [System.Collections.Generic.HashSet[int]]::new()
  [void]$ids.Add($RootId)
  do {
    $added = $false
    foreach ($p in $all) {
      if ($ids.Contains([int]$p.ParentProcessId) -and $ids.Add([int]$p.ProcessId)) { $added = $true }
    }
  } while ($added)
  @($ids | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
}

# Samples the tree's CPU once a second for $Seconds; per-process deltas, so processes started mid-window count from their start.
function Measure-Settle([int]$RootId, [int]$Seconds) {
  $last = @{}
  foreach ($id in Get-Tree $RootId) { $last[$id] = Get-CpuSeconds @($id) }
  $clock = [System.Diagnostics.Stopwatch]::StartNew()
  $prev = 0.0
  $total = 0.0
  $peak = 0.0
  $settledAt = 0.0
  while ($clock.Elapsed.TotalSeconds -lt $Seconds) {
    Start-Sleep -Milliseconds 1000
    $delta = 0.0
    foreach ($id in Get-Tree $RootId) {
      $now = Get-CpuSeconds @($id)
      $delta += $now - $(if ($last.ContainsKey($id)) { $last[$id] } else { 0.0 })
      $last[$id] = $now
    }
    $elapsed = $clock.Elapsed.TotalSeconds
    $percent = 100 * $delta / (($elapsed - $prev) * [Environment]::ProcessorCount)
    $prev = $elapsed
    $total += $delta
    if ($percent -gt $peak) { $peak = $percent }
    if ($percent -ge $BusyPercent) { $settledAt = $elapsed }
  }
  [pscustomobject]@{
    busyCpuPercent = [math]::Round(100 * $total / ($clock.Elapsed.TotalSeconds * [Environment]::ProcessorCount), 2)
    peakCpuPercent = [math]::Round($peak, 1)
    settledS       = [math]::Round($settledAt, 0)
  }
}

function Get-CpuSeconds([int[]]$Ids) {
  $total = 0.0
  foreach ($id in $Ids) {
    $p = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($p -and $p.TotalProcessorTime) { $total += $p.TotalProcessorTime.TotalSeconds }
  }
  $total
}

# Private working set is the "Memory" column in Task Manager; shared pages are not double-counted.
function Get-PrivateMB([int[]]$Ids) {
  $set = [System.Collections.Generic.HashSet[int]]::new([int[]]$Ids)
  $sum = 0
  foreach ($p in Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Property IDProcess, WorkingSetPrivate) {
    if ($set.Contains([int]$p.IDProcess)) { $sum += [int64]$p.WorkingSetPrivate }
  }
  [math]::Round($sum / 1MB, 1)
}

$script:lastTitles = ''
function Get-ReadyTitle([int]$RootId) {
  $titles = @(Get-Process -Id (Get-Tree $RootId) -ErrorAction SilentlyContinue | ForEach-Object { $_.MainWindowTitle } | Where-Object { $_ })
  $script:lastTitles = $titles -join ' | '
  foreach ($title in $titles) {
    if ($title -and $title.StartsWith("$fileName ") -and $title.Contains($folderName)) { return $title }
  }
  $null
}

function Stop-Tree([System.Diagnostics.Process]$Root) {
  $ids = Get-Tree $Root.Id
  if (-not $Root.HasExited) { [void]$Root.CloseMainWindow() }
  if (-not $Root.HasExited -and -not $Root.WaitForExit(15000)) { Stop-Process -Id $Root.Id -Force -ErrorAction SilentlyContinue }
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline -and ($ids | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })) { Start-Sleep -Milliseconds 250 }
  foreach ($id in $ids) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
}

$backups = @{}
$dataDir = Join-Path $env:APPDATA 'app.wispcode.desktop'

function Write-Json([string]$Path, $Value) {
  [System.IO.File]::WriteAllText($Path, ($Value | ConvertTo-Json -Depth 10), [System.Text.UTF8Encoding]::new($false))
}

function Set-WispCodeState {
  if (Get-Process wispcode -ErrorAction SilentlyContinue) { throw 'Close WispCode first: it shares the files this script changes.' }
  New-Item -ItemType Directory -Force $dataDir | Out-Null
  foreach ($name in 'session.json', 'trust.json', 'settings.json') {
    $path = Join-Path $dataDir $name
    $backups[$path] = if (Test-Path $path) { [System.IO.File]::ReadAllBytes($path) } else { $null }
  }
  Write-Json (Join-Path $dataDir 'session.json') ([ordered]@{ version = 1; recent = @($Repo) })

  $trustPath = Join-Path $dataDir 'trust.json'
  $folders = @()
  if ($backups[$trustPath]) { $folders = @((Get-Content $trustPath -Raw | ConvertFrom-Json).folders) }
  if ($folders -notcontains $Repo) { $folders += $Repo }
  Write-Json $trustPath ([ordered]@{ version = 1; folders = $folders })

  $settingsPath = Join-Path $dataDir 'settings.json'
  $settings = [ordered]@{}
  if ($backups[$settingsPath]) {
    (Get-Content $settingsPath -Raw | ConvertFrom-Json).settings.PSObject.Properties | ForEach-Object { $settings[$_.Name] = $_.Value }
  }
  $settings['editor.languageServers'] = ($LanguageServers -eq 'On')
  Write-Json $settingsPath ([ordered]@{ version = 1; settings = $settings })
}

function Restore-WispCodeState {
  foreach ($path in $backups.Keys) {
    if ($null -eq $backups[$path]) { Remove-Item $path -Force -ErrorAction SilentlyContinue }
    else { [System.IO.File]::WriteAllBytes($path, $backups[$path]) }
  }
}

# A throwaway VS Code profile: no personal extensions or settings, no update checks.
$profileDir = Join-Path ([System.IO.Path]::GetTempPath()) 'wispcode-bench-vscode'
function Get-VSCodeArgs {
  $user = Join-Path $profileDir 'data\User'
  New-Item -ItemType Directory -Force $user | Out-Null
  Write-Json (Join-Path $user 'settings.json') ([ordered]@{
      'workbench.startupEditor'           = 'none'
      'security.workspace.trust.enabled'  = $false
      'telemetry.telemetryLevel'          = 'off'
      'update.mode'                       = 'none'
      'extensions.autoCheckUpdates'       = $false
      'extensions.autoUpdate'             = $false
      'workbench.enableExperiments'       = $false
      'workbench.tips.enabled'            = $false
    })
  $list = @('--new-window', '--user-data-dir', (Join-Path $profileDir 'data'), '--extensions-dir', (Join-Path $profileDir 'extensions'))
  if ($LanguageServers -eq 'Off') { $list += @('--disable-extension', 'vscode.typescript-language-features') }
  $list + @($Repo, $target)
}

function Format-Arg([string]$Value) { if ($Value -match '\s') { '"' + $Value + '"' } else { $Value } }

function Invoke-Run([int]$Index) {
  $info = [System.Diagnostics.ProcessStartInfo]::new($Exe)
  $info.UseShellExecute = $false
  $info.WorkingDirectory = $Repo
  if ($ServerPath) { $info.EnvironmentVariables['PATH'] = (Resolve-Path $ServerPath).Path + ';' + $env:PATH }
  if ($Editor -eq 'VSCode') { $info.Arguments = (Get-VSCodeArgs | ForEach-Object { Format-Arg $_ }) -join ' ' }

  $clock = [System.Diagnostics.Stopwatch]::StartNew()
  $root = [System.Diagnostics.Process]::Start($info)
  try {
    $title = $null
    $primed = $false
    while (-not $title) {
      if ($clock.Elapsed.TotalSeconds -gt $TimeoutSeconds + $(if ($Index -eq 0) { 120 } else { 0 })) { throw "No window titled with $fileName after $TimeoutSeconds s. Last titles: $script:lastTitles" }
      if ($root.HasExited) { throw "$Editor closed before the file was shown." }
      $title = Get-ReadyTitle $root.Id
      if (-not $title -and $Index -eq 0 -and $Editor -eq 'WispCode' -and -not $primed -and $clock.Elapsed.TotalSeconds -gt 8) {
        Write-Host "Open $File in the WispCode window (Ctrl+P), once."
        $primed = $true
      }
      if (-not $title) { Start-Sleep -Milliseconds 50 }
    }
    $startMs = [int]$clock.Elapsed.TotalMilliseconds
    if ($Index -eq 0) {
      Start-Sleep -Seconds 10
      return [pscustomobject]@{ startMs = $startMs }
    }

    $settle = Measure-Settle $root.Id $SettleSeconds
    $before = Get-CpuSeconds (Get-Tree $root.Id)
    $window = [System.Diagnostics.Stopwatch]::StartNew()
    Start-Sleep -Seconds $IdleSeconds
    $ids = Get-Tree $root.Id
    $cpu = (Get-CpuSeconds $ids) - $before
    $cpuPercent = [math]::Round(100 * $cpu / ($window.Elapsed.TotalSeconds * [Environment]::ProcessorCount), 2)

    [pscustomobject]@{
      editor          = $Editor
      version         = $version
      languageServers = $LanguageServers
      run             = $Index
      startMs         = $startMs
      privateMB       = Get-PrivateMB $ids
      cpuPercent      = $cpuPercent
      busyCpuPercent  = $settle.busyCpuPercent
      peakCpuPercent  = $settle.peakCpuPercent
      settledS        = $settle.settledS
      processes       = $ids.Count
      names           = ((Get-Process -Id $ids -ErrorAction SilentlyContinue | ForEach-Object { $_.ProcessName } | Sort-Object -Unique) -join ' ')
    }
  }
  finally {
    Stop-Tree $root
    Start-Sleep -Seconds 3
  }
}

if ($Editor -eq 'WispCode') { Set-WispCodeState }
try {
  $results = @()
  for ($i = 0; $i -le $Runs; $i++) {
    $row = Invoke-Run $i
    if ($i -eq 0) { Write-Host "warm-up: $($row.startMs) ms"; continue }
    Write-Host ("run {0}: {1} ms, {2} MB, {3}% idle CPU, {4}% settle CPU (peak {5}%, quiet after {6} s), {7} processes" -f $i, $row.startMs, $row.privateMB, $row.cpuPercent, $row.busyCpuPercent, $row.peakCpuPercent, $row.settledS, $row.processes)
    $results += $row
  }
  $results | Export-Csv $Out -Append -NoTypeInformation -Encoding utf8
}
finally {
  if ($Editor -eq 'WispCode') { Restore-WispCodeState }
}

function Get-Median([double[]]$Values) {
  $sorted = @($Values | Sort-Object)
  $mid = [math]::Floor($sorted.Count / 2)
  if ($sorted.Count % 2) { $sorted[$mid] } else { ($sorted[$mid - 1] + $sorted[$mid]) / 2 }
}
Write-Host ("median: {0} ms start, {1} MB, {2}% idle CPU, {3}% settle CPU (peak {4}%, quiet after {5} s) ({6} {7}, language servers {8})" -f `
  (Get-Median $results.startMs), (Get-Median $results.privateMB), (Get-Median $results.cpuPercent), (Get-Median $results.busyCpuPercent), `
  (Get-Median $results.peakCpuPercent), (Get-Median $results.settledS), $Editor, $version, $LanguageServers)
