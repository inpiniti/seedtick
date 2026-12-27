#Requires -Version 5.1
<#
.SYNOPSIS
  Windows 작업 스케줄러에 Agent Board 로컬 러너 상시 실행(로그인 시 자동 시작 + 5분 생존 감시)을 등록하고 즉시 시작한다.
#>
$ErrorActionPreference = 'Stop'

$TaskName = 'SeedtickAgentBoardRunner'
$AgentBoardRoot = Split-Path -Parent $PSScriptRoot
$WatchdogScript = Join-Path $PSScriptRoot 'start-daemon-watchdog.ps1'
$LauncherVbs = Join-Path $PSScriptRoot 'run-watchdog-hidden.vbs'
$WscriptExe = Join-Path $env:SystemRoot 'System32\wscript.exe'
$StateDir = Join-Path $AgentBoardRoot '.agent-board'
$StopFlagPath = Join-Path $StateDir 'runner.stop'

if (-not (Test-Path -LiteralPath (Join-Path $AgentBoardRoot '.env'))) {
    throw "agent-board/.env 파일이 없습니다. 먼저 .env.example을 복사해 Supabase 설정을 입력해 주세요."
}

if (-not (Test-Path -LiteralPath $WatchdogScript)) {
    throw "워치독 스크립트를 찾을 수 없습니다: $WatchdogScript"
}

if (-not (Test-Path -LiteralPath $LauncherVbs)) {
    throw "백그라운드 숨김 런처(.vbs)를 찾을 수 없습니다: $LauncherVbs"
}

if (Test-Path -LiteralPath $StopFlagPath) {
    Remove-Item -LiteralPath $StopFlagPath -Force -ErrorAction SilentlyContinue
}

# 기존 등록 작업이 실행 중이라면 새 숨김 런처 액션으로 전환되도록 먼저 중지한다.
$existingTask = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existingTask -and $existingTask.State -eq 'Running') {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 500
}

# 콘솔(CUI)인 powershell.exe를 직접 호출하면 작업 스케줄러 실행 시 CLI 창이 깜빡이므로
# GUI 서브시스템인 wscript.exe 래퍼를 통해 창 생성 없이(SW_HIDE) 워치독을 실행한다.
$action = New-ScheduledTaskAction `
    -Execute $WscriptExe `
    -Argument "//B //NoLogo `"$LauncherVbs`"" `
    -WorkingDirectory $AgentBoardRoot

$triggerLogon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$triggerWatch = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)

$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Seconds 0) `
    -MultipleInstances IgnoreNew `
    -RestartCount 999 `
    -RestartInterval (New-TimeSpan -Minutes 1)

$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $action `
    -Trigger @($triggerLogon, $triggerWatch) `
    -Settings $settings `
    -Principal $principal `
    -Description 'Agent Board 로컬 러너 데몬 상시 실행 및 자동 복구 워치독 (PM 실시간 게시판 소통용)' `
    -Force | Out-Null

Start-ScheduledTask -TaskName $TaskName
Write-Host "[agent-board] 작업 스케줄러 '$TaskName' 등록 및 기동 요청 완료."

# 최대 15초 동안 제어 서버(/health) 기동 확인
$healthy = $false
for ($i = 0; $i -lt 15; $i++) {
    Start-Sleep -Seconds 1
    try {
        $res = Invoke-RestMethod -Uri 'http://127.0.0.1:4100/health' -TimeoutSec 2 -ErrorAction Stop
        if ($res.ok -eq $true) {
            $healthy = $true
            Write-Host "[agent-board] 상시 러너 정상 기동 확인: runnerKey=$($res.runnerKey), activeRuns=$($res.activeRuns)"
            break
        }
    } catch {
        # 기동 대기
    }
}

if (-not $healthy) {
    Write-Warning "[agent-board] 아직 /health 응답을 확인하지 못했습니다. 잠시 후 'bun run daemon:status'로 로그를 확인해 주세요."
}
