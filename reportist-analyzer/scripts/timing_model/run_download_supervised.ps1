#Requires -Version 5.1
<#
.SYNOPSIS
  다운로드 감독자(supervisor). 에이전트 세션 셸과 분리된 프로세스로 실행해
  세션 이동/턴 종료로 작업 셸이 죽어도 다운로드가 자동으로 재개되게 한다.

  동작:
  - download_state.txt의 진행(수정시각)을 주기적으로 확인한다.
  - 일정 시간 새 배치가 안 쌓이면(stale) download_history.py를 재실행한다.
    다운로드는 배치 단위 resume라 완료 배치는 건너뛰고 이어서 받는다.
  - 완료 배치 수에 도달하면 종료한다. 5분마다 하트비트를 supervisor.log에 남긴다.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/timing_model/run_download_supervised.ps1
  Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','<script>'
#>
[CmdletBinding()]
param(
    [string]$DataDir = "",
    [int]$ExpectedBatches = 0,
    [int]$CheckSeconds = 20,
    [int]$HeartbeatSeconds = 300,
    [int]$StaleSeconds = 240
)

$ErrorActionPreference = 'Continue'
$AnalyzerRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $DataDir) { $DataDir = Join-Path $AnalyzerRoot 'data\timing_model' }
$StatePath = Join-Path $DataDir 'download_state.txt'
$SupervisorLog = Join-Path $DataDir 'supervisor.log'
$DownloadLog = Join-Path $DataDir 'download.log'
$DownloadScript = Join-Path $PSScriptRoot 'download_history.py'

function Write-SupLog([string]$Msg) {
    $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Msg
    Write-Host $line
    Add-Content -LiteralPath $SupervisorLog -Value $line -Encoding UTF8
}

function Get-DoneCount {
    if (-not (Test-Path -LiteralPath $StatePath)) { return 0 }
    $lines = @(Get-Content -LiteralPath $StatePath)
    return $lines.Count
}

if ($ExpectedBatches -le 0) {
    $Universe = Join-Path $DataDir 'universe.parquet'
    $ExpectedBatches = [int](& python -c "import pandas as pd, math, sys; u = pd.read_parquet(sys.argv[1]); print(sum(math.ceil(n/100) for n in u.groupby('market').size()))" $Universe)
}
Write-SupLog "supervisor start: expected_batches=$ExpectedBatches data_dir=$DataDir"

$sinceHeartbeat = 0
while ($true) {
    $done = Get-DoneCount
    if ($done -ge $ExpectedBatches) {
        Write-SupLog "complete: $done/$ExpectedBatches batches"
        break
    }
    $stateAge = 99999
    if (Test-Path -LiteralPath $StatePath) {
        $stateAge = ((Get-Date) - (Get-Item -LiteralPath $StatePath).LastWriteTime).TotalSeconds
    }
    if ($stateAge -lt $StaleSeconds) {
        # 누군가(기존 실행 포함) 진행 중 - 충돌 방지 위해 관찰만 한다.
        $sinceHeartbeat += $CheckSeconds
        if ($sinceHeartbeat -ge $HeartbeatSeconds) {
            Write-SupLog "heartbeat: $done/$ExpectedBatches batches done, state age ${stateAge}s"
            $sinceHeartbeat = 0
        }
        Start-Sleep -Seconds $CheckSeconds
        continue
    }
    Write-SupLog "stale (${stateAge}s no progress at $done/$ExpectedBatches) - restarting download (resume)"
    & python $DownloadScript --data-dir $DataDir *>> $DownloadLog
    Write-SupLog "download process exited with code $LASTEXITCODE, done=$(Get-DoneCount)/$ExpectedBatches"
    Start-Sleep -Seconds 15
}
