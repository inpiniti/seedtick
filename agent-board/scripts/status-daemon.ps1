#Requires -Version 5.1
<#
.SYNOPSIS
  Agent Board 상시 로컬 러너의 작업 스케줄러 상태, /health 응답, 최근 로그를 확인한다.
#>
$ErrorActionPreference = 'Continue'

$TaskName = 'SeedtickAgentBoardRunner'
$AgentBoardRoot = Split-Path -Parent $PSScriptRoot
$StateDir = Join-Path $AgentBoardRoot '.agent-board'
$OutLogPath = Join-Path $StateDir 'daemon.out.log'
$ErrLogPath = Join-Path $StateDir 'daemon.err.log'
$WatchdogLogPath = Join-Path $StateDir 'watchdog.log'
$WatchdogLockPath = Join-Path $StateDir 'watchdog.lock'

$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($task) {
    $info = Get-ScheduledTaskInfo -TaskName $TaskName -ErrorAction SilentlyContinue
    $exec = ($task.Actions | Select-Object -First 1).Execute
    Write-Host "ScheduledTask: $($task.TaskName) | State=$($task.State) | Execute=$exec | LastRun=$($info.LastRunTime)"
} else {
    Write-Host "ScheduledTask: 미등록 (bun run daemon:install 로 상시 실행을 등록할 수 있습니다)"
}

if (Test-Path -LiteralPath $WatchdogLockPath) {
    $wdPidRaw = (Get-Content -LiteralPath $WatchdogLockPath -ErrorAction SilentlyContinue | Select-Object -First 1)
    $wdPid = 0
    if ([int]::TryParse(($wdPidRaw -as [string]), [ref]$wdPid) -and (Get-Process -Id $wdPid -ErrorAction SilentlyContinue)) {
        Write-Host "Watchdog: RUNNING (PID=$wdPid)"
    } else {
        Write-Host "Watchdog: STOPPED (stale lock PID=$wdPidRaw)"
    }
} else {
    Write-Host 'Watchdog: STOPPED'
}

try {
    $res = Invoke-RestMethod -Uri 'http://127.0.0.1:4100/health' -TimeoutSec 2 -ErrorAction Stop
    Write-Host ("Health: ONLINE (" + ($res | ConvertTo-Json -Compress) + ")")
} catch {
    Write-Host 'Health: OFFLINE (http://127.0.0.1:4100 응답 없음)'
}

if (Test-Path -LiteralPath $WatchdogLogPath) {
    Write-Host '--- watchdog.log (last 5 lines) ---'
    Get-Content -LiteralPath $WatchdogLogPath -Encoding UTF8 -Tail 5
}
if (Test-Path -LiteralPath $OutLogPath) {
    Write-Host '--- daemon.out.log (last 15 lines) ---'
    Get-Content -LiteralPath $OutLogPath -Encoding UTF8 -Tail 15
}
if ((Test-Path -LiteralPath $ErrLogPath) -and ((Get-Item -LiteralPath $ErrLogPath).Length -gt 0)) {
    Write-Host '--- daemon.err.log (last 10 lines) ---'
    Get-Content -LiteralPath $ErrLogPath -Encoding UTF8 -Tail 10
}
