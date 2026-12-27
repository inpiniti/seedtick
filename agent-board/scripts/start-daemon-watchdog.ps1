#Requires -Version 5.1
<#
.SYNOPSIS
  Agent Board 로컬 러너 데몬을 상시 실행하고 비정상 종료 시 자동 재시작하는 워치독 스크립트.
  Windows 작업 스케줄러(SeedtickAgentBoardRunner) 또는 독립 백그라운드 프로세스로 실행한다.
#>
$ErrorActionPreference = 'Continue'

$AgentBoardRoot = Split-Path -Parent $PSScriptRoot
$StateDir = Join-Path $AgentBoardRoot '.agent-board'
if (-not (Test-Path -LiteralPath $StateDir)) {
    New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
}

$WatchdogLogPath = Join-Path $StateDir 'watchdog.log'
$OutLogPath = Join-Path $StateDir 'daemon.out.log'
$ErrLogPath = Join-Path $StateDir 'daemon.err.log'
$RunnerLockPath = Join-Path $StateDir 'runner.lock'
$WatchdogLockPath = Join-Path $StateDir 'watchdog.lock'
$StopFlagPath = Join-Path $StateDir 'runner.stop'

# 작업 스케줄러 비대화형 환경에서도 bun, claude, git, node 경로를 찾을 수 있도록 보강
$extraPaths = @(
    (Join-Path $env:USERPROFILE '.bun\bin'),
    (Join-Path $env:USERPROFILE '.local\bin'),
    (Join-Path $env:APPDATA 'npm'),
    'C:\Program Files\Git\cmd',
    'C:\Program Files\nodejs'
)
foreach ($p in $extraPaths) {
    if ((Test-Path -LiteralPath $p) -and ($env:PATH -notlike "*$p*")) {
        $env:PATH = "$p;$env:PATH"
    }
}

function Write-WatchdogLog([string]$Message) {
    $ts = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
    $escaped = $Message.Replace('\', '\\').Replace('"', '\"')
    $line = "{`"ts`":`"$ts`",`"level`":`"info`",`"component`":`"watchdog`",`"msg`":`"$escaped`"}"
    Add-Content -LiteralPath $WatchdogLogPath -Value $line -Encoding UTF8
}

function Test-DaemonHealth([string]$HostAddr = '127.0.0.1', [int]$Port = 4100) {
    try {
        $res = Invoke-RestMethod -Uri "http://${HostAddr}:${Port}/health" -TimeoutSec 2 -ErrorAction Stop
        return ($res.ok -eq $true -and $res.service -eq 'agent-board-daemon')
    } catch {
        return $false
    }
}

function Get-LockPid([string]$LockPath) {
    if (-not (Test-Path -LiteralPath $LockPath)) {
        return 0
    }
    $raw = (Get-Content -LiteralPath $LockPath -ErrorAction SilentlyContinue | Select-Object -First 1)
    $parsed = 0
    if ([int]::TryParse(($raw -as [string]), [ref]$parsed) -and $parsed -gt 0) {
        return $parsed
    }
    return 0
}

# 이미 다른 워치독이 살아 있으면 중복 실행하지 않고 조용히 종료
$prevPid = Get-LockPid $WatchdogLockPath
if ($prevPid -gt 0 -and $prevPid -ne $PID) {
    $prevProc = Get-Process -Id $prevPid -ErrorAction SilentlyContinue
    if ($prevProc -and $prevProc.ProcessName -match '^(powershell|pwsh)$') {
        exit 0
    }
}

if (Test-Path -LiteralPath $StopFlagPath) {
    Remove-Item -LiteralPath $StopFlagPath -Force -ErrorAction SilentlyContinue
}

Set-Content -LiteralPath $WatchdogLockPath -Value $PID -Encoding UTF8
Write-WatchdogLog "Agent Board 상시 워치독 시작 (PID=$PID, root=$AgentBoardRoot)"

try {
    $bunCmd = (Get-Command bun -ErrorAction SilentlyContinue).Source
    if (-not $bunCmd) {
        $fallbackBun = Join-Path $env:USERPROFILE '.bun\bin\bun.exe'
        if (Test-Path -LiteralPath $fallbackBun) { $bunCmd = $fallbackBun }
    }
    if (-not $bunCmd) {
        Write-WatchdogLog '오류: bun 실행 파일을 찾을 수 없습니다.'
        exit 1
    }

    while ($true) {
        if (Test-Path -LiteralPath $StopFlagPath) {
            Write-WatchdogLog '중지 요청 플래그(runner.stop) 감지 — 워치독을 정상 종료합니다.'
            break
        }

        # 워치독만 종료되고 데몬이 살아 있던 경우 중복 기동하지 않고 기존 데몬을 이어서 감시한다.
        if (Test-DaemonHealth) {
            $adoptedPid = Get-LockPid $RunnerLockPath
            $adoptedProc = if ($adoptedPid -gt 0) { Get-Process -Id $adoptedPid -ErrorAction SilentlyContinue } else { $null }
            if ($adoptedProc -and $adoptedProc.ProcessName -eq 'bun') {
                Write-WatchdogLog "기존 실행 중인 로컬 러너 데몬을 감지해 감시 모드로 연결합니다 (PID=$adoptedPid)"
                while (Get-Process -Id $adoptedPid -ErrorAction SilentlyContinue) {
                    if (Test-Path -LiteralPath $StopFlagPath) {
                        Write-WatchdogLog "중지 요청 플래그 감지 — 기존 데몬(PID=$adoptedPid)을 종료합니다."
                        try { Stop-Process -Id $adoptedPid -Force -ErrorAction SilentlyContinue } catch {}
                        break
                    }
                    Start-Sleep -Seconds 2
                }
            } else {
                Write-WatchdogLog '기존 실행 중인 로컬 러너 데몬(/health)을 감지해 감시 모드로 대기합니다.'
                while (Test-DaemonHealth) {
                    if (Test-Path -LiteralPath $StopFlagPath) {
                        break
                    }
                    Start-Sleep -Seconds 5
                }
            }

            if (Test-Path -LiteralPath $StopFlagPath) {
                Write-WatchdogLog '중지 요청 플래그(runner.stop) 감지 — 워치독을 정상 종료합니다.'
                break
            }

            Write-WatchdogLog '기존 데몬이 종료되었습니다. 5초 뒤 자동으로 재기동합니다.'
            Start-Sleep -Seconds 5
            continue
        }

        if ((Test-Path -LiteralPath $WatchdogLogPath) -and ((Get-Item -LiteralPath $WatchdogLogPath).Length -gt 5MB)) {
            Move-Item -LiteralPath $WatchdogLogPath -Destination "$WatchdogLogPath.1" -Force -ErrorAction SilentlyContinue
        }

        # 직전 비정상 종료 로그가 재시작 시 덮어써져 유실되지 않도록 백업한다.
        if ((Test-Path -LiteralPath $ErrLogPath) -and ((Get-Item -LiteralPath $ErrLogPath).Length -gt 0)) {
            Copy-Item -LiteralPath $ErrLogPath -Destination "$StateDir\daemon.err.prev.log" -Force -ErrorAction SilentlyContinue
        }
        if ((Test-Path -LiteralPath $OutLogPath) -and ((Get-Item -LiteralPath $OutLogPath).Length -gt 0)) {
            Copy-Item -LiteralPath $OutLogPath -Destination "$StateDir\daemon.out.prev.log" -Force -ErrorAction SilentlyContinue
        }

        Write-WatchdogLog '로컬 러너 데몬(bun src/index.ts) 실행 시작'
        $proc = Start-Process `
            -FilePath $bunCmd `
            -ArgumentList @('src/index.ts') `
            -WorkingDirectory $AgentBoardRoot `
            -WindowStyle Hidden `
            -RedirectStandardOutput $OutLogPath `
            -RedirectStandardError $ErrLogPath `
            -PassThru

        while (-not $proc.HasExited) {
            if (Test-Path -LiteralPath $StopFlagPath) {
                Write-WatchdogLog "중지 요청 플래그 감지 — 데몬(PID=$($proc.Id))을 종료합니다."
                try { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue } catch {}
                break
            }
            Start-Sleep -Seconds 2
        }

        $proc.WaitForExit()

        if (Test-Path -LiteralPath $StopFlagPath) {
            break
        }

        Write-WatchdogLog "데몬이 종료되었습니다 (exitCode=$($proc.ExitCode)). 5초 뒤 자동으로 재기동합니다."
        Start-Sleep -Seconds 5
    }
} finally {
    if ((Test-Path -LiteralPath $WatchdogLockPath) -and ((Get-Content -LiteralPath $WatchdogLockPath -ErrorAction SilentlyContinue | Select-Object -First 1) -eq "$PID")) {
        Remove-Item -LiteralPath $WatchdogLockPath -Force -ErrorAction SilentlyContinue
    }
}
