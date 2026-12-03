param([ValidateSet('codex', 'claude', 'agy')][string]$WorkbenchStartup, [string]$WorkbenchExecutable, [string]$WorkbenchResumeId, [switch]$WorkbenchLogin, [switch]$WorkbenchNewSession, [string]$WorkbenchHookSettings)

# Windows PowerShell 5.1의 기본 콘솔 코드 페이지(949 등)를 UTF-8로 바꾼다.
# git·codex 같은 외부 명령의 한글 출력과, 파이프로 외부 명령에 넘기는 한글이 깨지지 않게 한다.
# 입력 인코딩은 5.1 PSReadLine의 한글 입력 문제를 피하려고 그대로 둔다.
$utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $utf8
$global:OutputEncoding = $utf8
Remove-Variable utf8

$global:WorkbenchOriginalPrompt = $Function:prompt
$global:WorkbenchLastHistoryId = $null

function global:prompt {
    # Capturing $? in a parameter default leaves it intact for the user's own prompt,
    # which may colour itself by the last command's success.
    param($WorkbenchSucceeded = $?)
    $rendered = & $global:WorkbenchOriginalPrompt
    $historyEntry = Get-History -Count 1
    $marker = "$([char]27)]777;workbench-prompt"
    if ($null -ne $global:WorkbenchLastHistoryId -and $historyEntry -and
        $historyEntry.Id -ne $global:WorkbenchLastHistoryId) {
        $bytes = [Text.Encoding]::UTF8.GetBytes($historyEntry.CommandLine)
        $marker += ';' + [Convert]::ToBase64String($bytes)
        $elapsed = 0
        try { $elapsed = [int][Math]::Round(($historyEntry.EndExecutionTime - $historyEntry.StartExecutionTime).TotalMilliseconds) } catch {}
        $marker += ';' + $(if ($WorkbenchSucceeded) { '1' } else { '0' }) + ';' + $elapsed
    }
    $global:WorkbenchLastHistoryId = if ($historyEntry) { $historyEntry.Id } else { 0 }
    $directory = if ((Get-Location).Provider.Name -eq 'FileSystem') { (Get-Location).ProviderPath } else { '' }
    $cwdMarker = "$([char]27)]777;workbench-directory;" + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($directory)) + [char]7
    # 직접 친 에이전트 CLI가 끝나 프롬프트로 돌아왔다(아래 PreCommandLookupAction이 started를 알렸다).
    # 끝난 실행의 ID는 지운다(다음 CLI의 훅이 지난 실행 ID를 싣지 않게). 종료 코드를 함께 알린다.
    $returnedMarker = ''
    if ($global:WorkbenchManualAgent) {
        $global:WorkbenchManualAgent = $null
        Remove-Item Env:HERMIT_RUN_ID -ErrorAction SilentlyContinue
        $returnedMarker = "$([char]27)]777;workbench-agent;returned;$LASTEXITCODE$([char]7)"
    }
    $returnedMarker + $cwdMarker + $marker + [char]7 + ($rendered -join '')
}

# 프롬프트에서 claude·codex·agy를 직접 쳐도 앱에 알린다. 실행마다 실행 ID를 정해 마커와 HERMIT_RUN_ID에 싣는다
# (에이전트 훅이 이 값을 그대로 돌려줘, 같은 터미널에서 이어 실행한 CLI를 구별한다). 앱은 그동안 단축키(Ctrl+T·Ctrl+N·Ctrl+F 등)를
# 가로채지 않고 CLI에 넘기며, Shift+Enter를 줄바꿈으로 보낸다. 사용자가 친 명령(CommandOrigin Runspace)만 보고,
# 다른 PreCommandLookupAction이 이미 있으면 이어서 부른다.
$global:WorkbenchManualAgent = $null
$global:WorkbenchPreviousLookup = $ExecutionContext.InvokeCommand.PreCommandLookupAction
$ExecutionContext.InvokeCommand.PreCommandLookupAction = {
    param($CommandName, $LookupArgs)
    if (-not $global:WorkbenchManualAgent -and $LookupArgs.CommandOrigin -eq 'Runspace') {
        $base = ''
        try { $base = [IO.Path]::GetFileNameWithoutExtension($CommandName).ToLowerInvariant() } catch {}
        if ($base -eq 'claude' -or $base -eq 'codex' -or $base -eq 'agy') {
            $global:WorkbenchManualAgent = $base
            $env:HERMIT_RUN_ID = [guid]::NewGuid().ToString()
            [Console]::Write("$([char]27)]777;workbench-agent;started;$base;$env:HERMIT_RUN_ID$([char]7)")
        }
    }
    if ($global:WorkbenchPreviousLookup) { & $global:WorkbenchPreviousLookup $CommandName $LookupArgs }
}


if ($WorkbenchStartup) {
    $launcher = if ($WorkbenchExecutable) { Get-Command -Name $WorkbenchExecutable -ErrorAction SilentlyContinue } else { Get-Command -Name $WorkbenchStartup -ErrorAction SilentlyContinue }
    if (!$launcher -and $WorkbenchStartup -eq 'agy' -and $env:LOCALAPPDATA) {
        $candidate = Join-Path $env:LOCALAPPDATA 'agy\bin\agy.exe'
        if (Test-Path -LiteralPath $candidate -PathType Leaf) { $launcher = Get-Command $candidate }
    }
    if ($launcher) {
        # 앱이 띄운 에이전트 터미널이면 상태 알림을 붙인다(작업 폴더의 설정 파일은 건드리지 않는다).
        # Claude Code: --settings로 hooks, Codex: -c notify=[...]. 큰따옴표는 5.1이 외부 명령에 넘길 때 깨지므로 TOML 작은따옴표를 쓴다.
        $agentArgs = @()
        if ($env:WORKBENCH_HOOK_PIPE -and -not $WorkbenchLogin) {
            if ($WorkbenchStartup -eq 'claude' -and $WorkbenchHookSettings) { $agentArgs = @('--settings', $WorkbenchHookSettings) }
            if ($WorkbenchStartup -eq 'codex') {
                $hook = (Join-Path $PSScriptRoot 'agent-hook.ps1') -replace '\\', '/'
                # TOML 작은따옴표 문자열은 작은따옴표를 담을 수 없다. 경로에 있으면 상태 알림 없이 실행한다.
                if ($hook -notmatch "'") {
                    $agentArgs = @('-c', "notify=['powershell.exe','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File','$hook','codex-turn']")
                }
            }
        }
        if ($WorkbenchLogin) {
            Write-Host "$([char]27)]777;workbench-agent;started$([char]7)" -NoNewline
            & $launcher auth login
            exit $LASTEXITCODE
        }
        $env:HERMIT_RUN_ID = [guid]::NewGuid().ToString()
        Write-Host "$([char]27)]777;workbench-agent;started;$WorkbenchStartup;$env:HERMIT_RUN_ID$([char]7)" -NoNewline
        # 작업 세션: Codex는 codex resume <id>, Claude Code는 --resume <id>(이어 열기) 또는 --session-id <id>(새 대화에 ID 지정).
        # 에이전트가 끝나도 PowerShell은 남겨 같은 worktree에서 계속 쓸 수 있게 하고, 돌아왔다고 앱에 알린다.
        if ($WorkbenchResumeId) {
            if ($WorkbenchStartup -eq 'claude' -and $WorkbenchNewSession) { & $launcher @agentArgs --session-id $WorkbenchResumeId }
            elseif ($WorkbenchStartup -eq 'claude') { & $launcher @agentArgs --resume $WorkbenchResumeId } else { & $launcher @agentArgs resume $WorkbenchResumeId }
        } else { & $launcher @agentArgs }
        $agentExit = $LASTEXITCODE
        Remove-Item Env:HERMIT_RUN_ID -ErrorAction SilentlyContinue
        Write-Host "$([char]27)]777;workbench-agent;returned;$agentExit$([char]7)" -NoNewline
    } else {
        Write-Host "$([char]27)]777;workbench-agent;missing$([char]7)" -NoNewline
        Write-Warning "$WorkbenchStartup was not found in this PowerShell session."
        if ($WorkbenchLogin) { exit 1 }
    }
}
