# 외부 PowerShell 연결(설계 §3.7): $PROFILE에 이 파일을 점 소싱(. "<경로>\hermit-profile.ps1")하면
#  - hermit 명령을 쓸 수 있고,
#  - 이 셸에서 직접 친 claude·codex·agy 실행이 Hermit 실행 기록에 '외부 셸' 실행으로 올라간다.
#    실행 ID(HERMIT_RUN_ID)와 셸 pid로 등록하고, 같은 셸에서 아직 끝나지 않은 실행이 있으면 다시 등록하지 않는다(앱이 확인).
#    Hermit이 꺼져 있으면 아무것도 보내지 않고 CLI만 실행한다.
# Hermit 터미널 안(prompt.ps1이 이미 상태를 알린다)에서는 hermit 명령만 두고 실행 등록은 하지 않는다.
$global:HermitScript = Join-Path $PSScriptRoot 'hermit.ps1'
function global:hermit { & $global:HermitScript @args }
# H4 자동 완성(명령·실행 ID·토큰 이름). 없거나 실패해도 hermit 명령은 그대로 쓴다.
try { . (Join-Path $PSScriptRoot 'hermit-completion.ps1') } catch {}

if ($env:WORKBENCH_PANE -or $global:WorkbenchScriptRoot) { return }

function global:Invoke-HermitExternalRun([string]$Agent, [object[]]$Arguments) {
    $exe = Get-Command $Agent -CommandType Application, ExternalScript -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $exe) { Write-Error "$Agent 를 찾지 못했습니다."; return }
    $runId = [guid]::NewGuid().ToString()
    $started = [DateTimeOffset]::new((Get-Process -Id $PID).StartTime).ToUnixTimeMilliseconds()
    $answer = $null
    try {
        $answer = & $global:HermitScript '__pipe' -Json -Target (@{ op = 'run-start'; runId = $runId; agent = $Agent; cwd = (Get-Location).ProviderPath; shellPid = $PID; shellStartedAt = $started } | ConvertTo-Json -Compress)
    } catch { }
    $previous = $env:HERMIT_RUN_ID
    $env:HERMIT_RUN_ID = $runId
    $code = $null
    try {
        & $exe.Source @Arguments
        $code = $LASTEXITCODE
    } finally {
        if ($previous) { $env:HERMIT_RUN_ID = $previous } else { Remove-Item Env:HERMIT_RUN_ID -ErrorAction Ignore }
        # 이 호출이 새로 등록한 실행만 끝낸다(중복으로 돌려받은 실행은 먼저 시작한 쪽이 끝낸다).
        if ($answer -and $answer.ok -and -not $answer.duplicate) {
            try { & $global:HermitScript '__pipe' -Json -Target (@{ op = 'run-end'; runId = $answer.runId; exitCode = $code } | ConvertTo-Json -Compress) | Out-Null } catch { }
        }
    }
}
function global:claude { Invoke-HermitExternalRun 'claude' $args }
function global:codex { Invoke-HermitExternalRun 'codex' $args }
function global:agy { Invoke-HermitExternalRun 'agy' $args }
