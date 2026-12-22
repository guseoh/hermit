param([ValidateSet('codex', 'claude', 'agy')][string]$WorkbenchStartup, [string]$WorkbenchExecutable, [string]$WorkbenchResumeId, [switch]$WorkbenchLogin, [switch]$WorkbenchNewSession, [string]$WorkbenchHookSettings, [string]$WorkbenchModel, [string]$WorkbenchEffort, [string]$WorkbenchPermission)

# Windows PowerShell 5.1의 기본 콘솔 코드 페이지(949 등)를 UTF-8로 바꾼다.
# git·codex 같은 외부 명령의 한글 출력과, 파이프로 외부 명령에 넘기는 한글이 깨지지 않게 한다.
# 입력 인코딩은 5.1 PSReadLine의 한글 입력 문제를 피하려고 그대로 둔다.
$utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $utf8
$global:OutputEncoding = $utf8
Remove-Variable utf8

$global:WorkbenchOriginalPrompt = $Function:prompt
$global:WorkbenchLastHistoryId = $null
$global:WorkbenchHookSettings = $WorkbenchHookSettings
$global:WorkbenchScriptRoot = $PSScriptRoot
# hermit status 등(hermit.ps1). 이 터미널은 HERMIT_STATUS_FILE로 이 앱의 상태 파이프를 찾는다.
function global:hermit { & (Join-Path $global:WorkbenchScriptRoot 'hermit.ps1') @args }
# H4 자동 완성(명령·실행 ID·토큰 이름). 실패해도 터미널 시작은 막지 않는다.
try { . (Join-Path $global:WorkbenchScriptRoot 'hermit-completion.ps1') } catch {}
# 이 하위 명령에는 --settings를 붙이지 않는다(대화 세션이 아니다).
$global:WorkbenchClaudeCommands = @('config', 'mcp', 'migrate-installer', 'setup-token', 'doctor', 'update', 'install', 'plugin', 'auth', 'agents')

# 에이전트 CLI에 붙일 상태 알림 인자. 앱이 훅 파이프를 준 터미널에서만, 사용자가 같은 설정을 직접 넘기지 않았을 때만 붙인다.
# Claude Code: --settings로 hooks, Codex: -c notify=[...]. 작업 폴더·사용자 설정 파일은 건드리지 않는다.
# 큰따옴표는 5.1이 외부 명령에 넘길 때 깨지므로 TOML 작은따옴표를 쓴다.
# U4-B: 다음 시작 모델·추론 수준 인자. main과 PowerShell 두 곳에서 모두 검증한다.
# U6-B: 시작 권한(plan|acceptEdits|auto). Claude --permission-mode, Codex --sandbox read-only|workspace-write. 그 밖의 값은 버린다.
function global:WorkbenchLaunchArgs([string]$Agent, [string]$Model, [string]$Effort, [string]$Permission) {
    $out = @()
    $cleanPermission = if ($Permission) { $Permission.Trim() } else { '' }
    $validPermission = $cleanPermission -cmatch '^(plan|acceptEdits|auto)$'
    $cleanModel = if ($Model) { $Model.Trim() } else { '' }
    $cleanEffort = if ($Effort) { $Effort.Trim() } else { '' }
    $validModel = $cleanModel -cmatch '^[A-Za-z0-9._:-]{1,64}$'
    $validEffort = $cleanEffort -cmatch '^(low|medium|high|xhigh|max)$'
    if ($Agent -eq 'claude') {
        if ($validModel) { $out += @('--model', $cleanModel) }
        if ($validEffort) { $out += @('--effort', $cleanEffort) }
        if ($validPermission) { $out += @('--permission-mode', $cleanPermission) }
    } elseif ($Agent -eq 'agy') {
        if ($validModel) { $out += @('--model', $cleanModel) }
        if ($validEffort -or $cleanEffort -ceq 'none') { $out += @('--effort', $cleanEffort) }
    } elseif ($Agent -eq 'codex') {
        if ($validModel) { $out += @('-m', $cleanModel) }
        if ($validEffort) { $out += @('-c', "model_reasoning_effort=$cleanEffort") }
        if ($validPermission) { $out += @('--sandbox', $(if ($cleanPermission -ceq 'plan') { 'read-only' } else { 'workspace-write' })) }
    }
    return $out
}

function global:WorkbenchHookArgs([string]$Agent, [object[]]$Arguments = @()) {
    if (-not $env:WORKBENCH_HOOK_PIPE) { return }
    $text = @($Arguments | ForEach-Object { [string]$_ })
    $studio = $false
    if ($env:HERMIT_STATUS_DIR -and $Agent -in 'claude','codex','agy') {
        try {
            $statusPath = Join-Path $env:HERMIT_STATUS_DIR "$Agent.json"
            $studio = ([IO.File]::ReadAllText($statusPath) | ConvertFrom-Json).enabled -eq $true
        } catch { $studio = $false }
    }
    if ($Agent -eq 'agy' -and $studio) {
        if ($text | Where-Object { $_ -match '^(--settings(=|$)|--print(=|$)|-p$|--input-format|--output-format|--help$|--version$)' }) { return }
        if ($text.Count -and $text[0] -notlike '-*') { return }
        return @('--settings', (Join-Path $env:HERMIT_STATUS_DIR 'agy-settings.json'))
    }
    if ($Agent -eq 'claude') {
        if (-not $global:WorkbenchHookSettings) { return }
        if ($text | Where-Object { $_ -eq '--settings' -or $_ -like '--settings=*' }) { return }
        if ($text.Count -and $global:WorkbenchClaudeCommands -contains $text[0]) { return }
        # 휠을 맞추는 터미널: 휠 가속을 끈 짝 파일(agent-hooks.cjs wheelSettingsFile)이 있으면 그것을 쓴다.
        $settings = $global:WorkbenchHookSettings
        if ($studio) { $settings = Join-Path $env:HERMIT_STATUS_DIR 'claude-settings.json' }
        if ($env:HERMIT_AGENT_WHEEL -ceq 'hermit') {
            $wheel = $settings -replace '\.json$', '-wheel.json'
            if (Test-Path -LiteralPath $wheel) { $settings = $wheel }
        }
        return @('--settings', $settings)
    }
    if ($Agent -eq 'codex') {
        # Codex 휠은 기본이 칸마다 1줄이라 3줄로 맞춘다. 사용자가 같은 설정을 직접 넘기면 붙이지 않는다.
        $wheelArgs = @()
        if ($env:HERMIT_AGENT_WHEEL -ceq 'hermit' -and -not ($text | Where-Object { $_ -match '^tui\.mouse_scroll_speed\s*=' })) {
            $wheelArgs = @('-c', 'tui.mouse_scroll_speed=3')
        }
        if ($studio -and -not ($text | Where-Object { $_ -match 'tui\.status_line\s*=' })) {
            $wheelArgs += @('-c', "tui.status_line=['model-with-reasoning','context-used','total-input-tokens','total-output-tokens','git-branch','five-hour-limit','weekly-limit']")
        }
        if ($text | Where-Object { $_ -match '^notify\s*=' }) { return $wheelArgs }
        $hook = (Join-Path $global:WorkbenchScriptRoot 'agent-hook.ps1') -replace '\\', '/'
        # TOML 작은따옴표 문자열은 작은따옴표를 담을 수 없다. 경로에 있으면 상태 알림 없이 실행한다.
        if ($hook -match "'") { return $wheelArgs }
        return $wheelArgs + @('-c', "notify=['powershell.exe','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File','$hook','codex-turn']")
    }
}

function global:Get-HermitFastGitBranch([string]$Dir) {
    if (-not $Dir) { return '' }
    $cur = $Dir
    for ($i = 0; $i -lt 12; $i++) {
        $dotGit = Join-Path $cur '.git'
        if (Test-Path -LiteralPath $dotGit) {
            try {
                $headFile = $null
                if (Test-Path -LiteralPath $dotGit -PathType Container) {
                    $headFile = Join-Path $dotGit 'HEAD'
                } else {
                    $line = Get-Content -LiteralPath $dotGit -TotalCount 1 -ErrorAction Ignore
                    if ($line -match '^gitdir:\s*(.+)$') {
                        $gd = $Matches[1].Trim()
                        if (-not [IO.Path]::IsPathRooted($gd)) { $gd = Join-Path $cur $gd }
                        $headFile = Join-Path $gd 'HEAD'
                    }
                }
                if ($headFile -and (Test-Path -LiteralPath $headFile -PathType Leaf)) {
                    $head = (Get-Content -LiteralPath $headFile -TotalCount 1 -ErrorAction Ignore)
                    if ($head -match '^ref:\s*refs/heads/(.+)$') { return $Matches[1].Trim() }
                    if ($head -and $head.Length -ge 7) { return $head.Substring(0, 7) }
                }
            } catch {}
            return ''
        }
        $parent = Split-Path -Path $cur -Parent
        if (-not $parent -or $parent -eq $cur) { break }
        $cur = $parent
    }
    return ''
}

function global:Format-HermitBuiltinPrompt([string]$Theme, [string]$Directory, [bool]$Succeeded, [int]$ElapsedMs) {
    $e = [char]27
    $reset = "$e[0m"
    $dim = "$e[90m"
    $cyan = "$e[36m"
    $magenta = "$e[35m"
    $green = "$e[32m"
    $red = "$e[31m"
    $yellow = "$e[33m"
    $displayPath = $Directory
    if ($HOME -and $displayPath -and $displayPath.StartsWith($HOME, [StringComparison]::OrdinalIgnoreCase)) {
        $rest = $displayPath.Substring($HOME.Length)
        $displayPath = if ($rest) { '~' + $rest } else { '~' }
    }
    if (-not $displayPath) { $displayPath = (Get-Location).Path }
    $branch = Get-HermitFastGitBranch $Directory
    $durText = if ($ElapsedMs -ge 1000) { " $dim$([math]::Round($ElapsedMs / 1000.0, 1))s$reset" } elseif ($ElapsedMs -ge 500) { " $dim${ElapsedMs}ms$reset" } else { '' }
    $arrowColor = if ($Succeeded) { $green } else { $red }
    if ($Theme -eq 'sora') {
        # '소라'(기본): 앱 색 세트의 강조색 두 단을 truecolor로 쓴다(HERMIT_PROMPT_ACCENT='r;g;b|r;g;b', 새 터미널부터).
        # 경로는 첫 단, 브랜치는 둘째 단과 브랜치 글리프(앱에 넣은 Symbols Nerd Font Mono), 실패하면 화살표만 빨강.
        $c1 = $cyan; $c2 = $magenta
        $accent = $env:HERMIT_PROMPT_ACCENT
        if ($accent -match '^\d{1,3};\d{1,3};\d{1,3}\|\d{1,3};\d{1,3};\d{1,3}$') {
            $stops = $accent.Split('|')
            $c1 = "$e[38;2;$($stops[0])m"; $c2 = "$e[38;2;$($stops[1])m"
        }
        $glyph = [char]0xE0A0
        $brText = if ($branch) { " $c2$glyph $branch$reset" } else { '' }
        $soraArrow = if ($Succeeded) { $c1 } else { $red }
        return "$e[1m$c1$displayPath$reset$brText$durText`n$soraArrow❯ $reset"
    }
    if ($Theme -eq 'compact') {
        $br = if ($branch) { ":$magenta$branch$cyan" } else { '' }
        return "$dim[$cyan$displayPath$br$dim]$durText $arrowColor>$([char]32)$reset"
    }
    if ($Theme -eq 'powerline') {
        $brSeg = if ($branch) { " $e[45;30m $branch $reset" } else { '' }
        return "$e[44;30m $displayPath $reset$brSeg$durText`n$arrowColor❯ $reset"
    }
    # 'hermit' (2-line clean)
    $brText = if ($branch) { " $magenta$branch$reset" } else { '' }
    return "$cyan$displayPath$reset$brText$durText`n$arrowColor❯ $reset"
}

function global:prompt {
    # Capturing $? in a parameter default leaves it intact for the user's own prompt,
    # which may colour itself by the last command's success.
    param($WorkbenchSucceeded = $?)
    # 호스트가 prompt를 찾을 때 아래 PreCommandLookupAction이 먼저 돌아 $?가 True로 바뀐다. 그 액션이 찾기 직전에 잡아 둔 값을 쓴다.
    if ($null -ne $global:WorkbenchPromptSucceeded) {
        $WorkbenchSucceeded = $global:WorkbenchPromptSucceeded
        $global:WorkbenchPromptSucceeded = $null
    }
    # 중단 오류(-ErrorAction Stop·throw)는 $?로 드러나지 않을 때가 있다. 지난 프롬프트 뒤에 새 오류가 쌓였으면 실패로 본다.
    if ($Error.Count -gt 0 -and -not [object]::ReferenceEquals($Error[0], $global:WorkbenchErrorMark)) { $WorkbenchSucceeded = $false }
    # 네이티브 명령의 종료 코드. 원래 프롬프트(git 등)가 바꾸기 전에 잡고, 지난 프롬프트 뒤에 바뀌었을 때만 알린다
    # (cmdlet은 $LASTEXITCODE를 바꾸지 않으므로, 바뀌지 않았으면 이번 명령의 코드가 아니다).
    $WorkbenchExitCode = $global:LASTEXITCODE
    $WorkbenchExitChanged = $null -ne $WorkbenchExitCode -and $WorkbenchExitCode -ne $global:WorkbenchExitMark
    $historyEntry = Get-History -Count 1
    $elapsed = 0
    if ($null -ne $global:WorkbenchLastHistoryId -and $historyEntry -and $historyEntry.Id -ne $global:WorkbenchLastHistoryId) {
        try { $elapsed = [int][Math]::Round(($historyEntry.EndExecutionTime - $historyEntry.StartExecutionTime).TotalMilliseconds) } catch {}
    }
    $directory = if ((Get-Location).Provider.Name -eq 'FileSystem') { (Get-Location).ProviderPath } else { '' }
    $promptTheme = $env:HERMIT_PROMPT_THEME
    if ($promptTheme -in @('sora', 'hermit', 'powerline', 'compact')) {
        $rendered = Format-HermitBuiltinPrompt $promptTheme $directory ([bool]$WorkbenchSucceeded) $elapsed
    } else {
        $rendered = & $global:WorkbenchOriginalPrompt
    }
    $marker = "$([char]27)]777;workbench-prompt"
    if ($null -ne $global:WorkbenchLastHistoryId -and $historyEntry -and
        $historyEntry.Id -ne $global:WorkbenchLastHistoryId) {
        $bytes = [Text.Encoding]::UTF8.GetBytes($historyEntry.CommandLine)
        $marker += ';' + [Convert]::ToBase64String($bytes)
        $marker += ';' + $(if ($WorkbenchSucceeded) { '1' } else { '0' }) + ';' + $elapsed
        if ($WorkbenchExitChanged) { $marker += ';' + [int]$WorkbenchExitCode }
    }
    # 원래 프롬프트가 남긴 값까지 기준으로 삼는다(다음 명령이 바꿨는지 비교).
    $global:WorkbenchExitMark = $global:LASTEXITCODE
    $global:WorkbenchLastHistoryId = if ($historyEntry) { $historyEntry.Id } else { 0 }
    $cwdMarker = "$([char]27)]777;workbench-directory;" + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($directory)) + [char]7
    # 직접 친 에이전트 CLI가 끝나 프롬프트로 돌아왔다(아래 PreCommandLookupAction이 started를 알렸다).
    # 끝난 실행의 ID는 지운다(다음 CLI의 훅이 지난 실행 ID를 싣지 않게). 종료 코드를 함께 알린다.
    # 2초 안에 실패로 끝났으면(CLI가 없거나 바로 오류) 실행 실패(missing)로 알린다.
    $returnedMarker = ''
    if ($global:WorkbenchManualAgent) {
        $global:WorkbenchManualAgent = $null
        Remove-Item Env:HERMIT_RUN_ID -ErrorAction Ignore
        $ran = 0
        try { $ran = ($historyEntry.EndExecutionTime - $historyEntry.StartExecutionTime).TotalMilliseconds } catch {}
        $agentState = if (-not $WorkbenchSucceeded -and $ran -lt 2000) { 'missing' } else { "returned;$LASTEXITCODE" }
        $returnedMarker = "$([char]27)]777;workbench-agent;$agentState$([char]7)"
    }
    # 사용자 프롬프트가 만든 오류까지 지난 것으로 표시한다.
    $global:WorkbenchErrorMark = if ($Error.Count -gt 0) { $Error[0] } else { $null }
    $returnedMarker + $cwdMarker + $marker + [char]7 + ($rendered -join '')
}

# 프롬프트에서 claude·codex·agy를 직접 쳐도 앱에 알린다. 실행마다 실행 ID를 정해 마커와 HERMIT_RUN_ID에 싣는다
# (에이전트 훅이 이 값을 그대로 돌려줘, 같은 터미널에서 이어 실행한 CLI를 구별한다). 앱은 그동안 단축키(Ctrl+T·Ctrl+N·Ctrl+F 등)를
# 가로채지 않고 CLI에 넘기며, Shift+Enter를 줄바꿈으로 보낸다. 사용자가 친 명령(CommandOrigin Runspace)만 보고,
# 다른 PreCommandLookupAction이 이미 있으면 이어서 부른다.
$global:WorkbenchManualAgent = $null
$global:WorkbenchPreviousLookup = $ExecutionContext.InvokeCommand.PreCommandLookupAction
$global:WorkbenchPromptSucceeded = $null
$ExecutionContext.InvokeCommand.PreCommandLookupAction = {
    # $?는 이 액션이 실행되면 True로 바뀐다. 매개변수 기본값으로 실행 전 값을 잡아, prompt를 찾을 때 넘겨 준다.
    param($CommandName, $LookupArgs, $WorkbenchLastSucceeded = $?)
    if ($CommandName -eq 'prompt') { $global:WorkbenchPromptSucceeded = $WorkbenchLastSucceeded }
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
    $launcher = if ($WorkbenchExecutable) { Get-Command -Name $WorkbenchExecutable -ErrorAction Ignore } else { Get-Command -Name $WorkbenchStartup -ErrorAction Ignore }
    if (!$launcher -and $WorkbenchStartup -eq 'agy' -and $env:LOCALAPPDATA) {
        $candidate = Join-Path $env:LOCALAPPDATA 'agy\bin\agy.exe'
        if (Test-Path -LiteralPath $candidate -PathType Leaf) { $launcher = Get-Command $candidate }
    }
    if ($launcher) {
        # 앱이 띄운 에이전트 터미널이면 상태 알림과 검증된 모델·추론 인자를 붙인다.
        $agentArgs = if ($WorkbenchLogin) { @() } else { @(WorkbenchHookArgs $WorkbenchStartup) + @(WorkbenchLaunchArgs $WorkbenchStartup $WorkbenchModel $WorkbenchEffort $WorkbenchPermission) }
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
        Remove-Item Env:HERMIT_RUN_ID -ErrorAction Ignore
        Write-Host "$([char]27)]777;workbench-agent;returned;$agentExit$([char]7)" -NoNewline
    } else {
        Write-Host "$([char]27)]777;workbench-agent;missing$([char]7)" -NoNewline
        Write-Warning "$WorkbenchStartup was not found in this PowerShell session."
        if ($WorkbenchLogin) { exit 1 }
    }
}

# 프롬프트에서 직접 친 claude·codex에도 상태 알림을 붙이는 래퍼(앱이 훅 파이프를 준 터미널에서만).
# 사용자가 같은 이름의 함수·별칭을 이미 만들었으면 건드리지 않는다. 앱이 띄운 CLI(위)가 끝난 뒤에 만들어 두 번 붙지 않게 한다.
# 파이프 입력이 있을 때만 넘긴다(없는데 넘기면 CLI의 stdin이 리디렉션돼 대화형 화면이 뜨지 않는다).
$global:WorkbenchAgentCommands = @{}
if ($env:WORKBENCH_HOOK_PIPE) {
    $pathDirs = if ($env:PATH) { $env:PATH.Split(';') } else { @() }
    $pathExts = @('.exe', '.cmd', '.bat', '.ps1', '.com')
    foreach ($name in 'claude', 'codex', 'agy') {
        if ((Test-Path -LiteralPath "Function:$name") -or (Test-Path -LiteralPath "Alias:$name")) { continue }
        $resolved = $null
        foreach ($rawDir in $pathDirs) {
            if (-not $rawDir) { continue }
            $dir = $rawDir.Trim().Trim('"')
            if (-not $dir) { continue }
            foreach ($ext in $pathExts) {
                $cand = [IO.Path]::Combine($dir, $name + $ext)
                if ([IO.File]::Exists($cand)) { $resolved = $cand; break }
            }
            if ($resolved) { break }
        }
        if (-not $resolved) { continue }
        $global:WorkbenchAgentCommands[$name] = $resolved
        Set-Item -Path "Function:global:$name" -Value {
            $agent = $MyInvocation.MyCommand.Name
            $hookArgs = @(WorkbenchHookArgs $agent $args)
            if ($MyInvocation.ExpectingInput) { $input | & $global:WorkbenchAgentCommands[$agent] @hookArgs @args }
            else { & $global:WorkbenchAgentCommands[$agent] @hookArgs @args }
        }
    }
}

# 셸 통합을 읽는 동안 생긴 오류는 첫 명령의 실패로 세지 않는다.
$global:WorkbenchErrorMark = if ($Error.Count -gt 0) { $Error[0] } else { $null }
