#Requires -Version 5.1
<#
.SYNOPSIS
  Agent Board 상시 로컬 러너 및 Windows 작업 스케줄러 등록을 안전하게 중지·해제한다.
#>
$ErrorActionPreference = 'Continue'

$TaskName = 'SeedtickAgentBoardRunner'
$AgentBoardRoot = Split-Path -Parent $PSScriptRoot
$StateDir = Join-Path $AgentBoardRoot '.agent-board'
$StopFlagPath = Join-Path $StateDir 'runner.stop'
$RunnerLockPath = Join-Path $StateDir 'runner.lock'
$WatchdogLockPath = Join-Path $StateDir 'watchdog.lock'

if (-not (Test-Path -LiteralPath $StateDir)) {
    New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
}

Set-Content -LiteralPath $StopFlagPath -Value (Get-Date -Format o) -Encoding UTF8

try { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue } catch {}
try { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue } catch {}

foreach ($lockFile in @($RunnerLockPath, $WatchdogLockPath)) {
    if (Test-Path -LiteralPath $lockFile) {
        $pidRaw = (Get-Content -LiteralPath $lockFile -ErrorAction SilentlyContinue | Select-Object -First 1)
        $targetPid = 0
        if ([int]::TryParse(($pidRaw -as [string]), [ref]$targetPid)) {
            Stop-Process -Id $targetPid -Force -ErrorAction SilentlyContinue
        }
        Remove-Item -LiteralPath $lockFile -Force -ErrorAction SilentlyContinue
    }
}

Write-Host "[agent-board] 상시 러너 중지 및 작업 스케줄러('$TaskName') 해제 완료."
