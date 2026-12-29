# hermit 명령(설계 §3.7, §14 6단계): 앱 밖 PowerShell에서도 Hermit 왼쪽 목록과 같은 터미널 상태를 본다.
#   hermit runtime -Json                        GUI의 실행 세대와 상태를 읽는다.
#   hermit job control off|on                 독립 작업 시작·취소 허용 설정
#   hermit job output ID [offset]             HERMIT_JOB_CAPTURE=1로 시작한 작업의 최근 65,536자와 누락 길이
#   hermit job submit <절대 실행 파일> [인수...]  승인 대기 상태로 등록
#   hermit job approve <ID> <seq>             조회한 작업과 상태 순번이 일치할 때 한 번 실행
#   hermit job start <절대 실행 파일> [인수...]   GUI와 별개인 비대화형 프로세스를 시작한다(Node.js 필요).
#   hermit job list | inspect <ID> | wait <ID> | result <ID> | cancel <ID>   (Node.js 없이 Hermit.exe로 실행)
#   hermit control [show] | control set <항목> on|off [-Json]   외부 제어 설정(창이 없어도 적용, userData\control.json)
#   hermit doctor [-Json]                       연결·실행 서비스·제어·버전 진단
#   hermit api schema [명령] [-Json]            로컬 API 요청·응답 스키마
#   hermit runs [-Json]                         실행 목록: 터미널·실행 중인 대화·독립 작업(실행 서비스와 창을 합침)
#   hermit run <ID> | run result <ID> | run wait <ID> [-Until exit,done,waiting] [-Timeout 초]
#   hermit run output <ID> [-After n] [-Follow]  출력(실행 서비스 고리 버퍼·작업 출력). -Follow는 끝날 때까지 이어 받음
#   hermit run input <ID> <글> [-NoSubmit]       입력(외부 제어 input, 에이전트 터미널은 agentPanes도). 세션 보호 적용
#   hermit run start <shell|claude|codex|agy> -Cwd <폴더>   새 Hermit 터미널(외부 제어 start). 창이 없으면 실행 서비스가 띄움
#   hermit run cancel <ID>                       끝내기
#   hermit events [-Kinds pty,chat] [-Output] [-Id ID] [-Json]   실시간 사건(공통 형식, 한 줄에 하나)
#   hermit token create [-Name n] [-Project 폴더] [-Allow read,input,start,cancel] [-Expires 1h]   범위 토큰(비밀값은 한 번만 보임)
#   hermit token list | token revoke <ID|이름>   범위 토큰 목록·회수. 쓰는 쪽은 $env:HERMIT_TOKEN
#   hermit audit [-Last 30] [-Origin cli|mcp|cap]   제어 감사 기록(누가·무엇을·대상·결과, 입력 글은 남기지 않음)
#   hermit pipeline cancel|approve|resume <ID> [-Node 노드]   파이프라인·DAG 제어(외부 제어 pipelines, 창 필요)
#   hermit focus <대상> -Open                    창이 없으면 Hermit을 띄우고 대상을 보임
#   hermit remote <SSH 별칭> [-RunId ID]                    호스트에 설치된 hermit job list를 읽는다.
#   hermit status [-Watch] [-Interval 2] [-Json]   터미널의 상태만 본다. 대화는 hermit runs에 있다(늘 허용).
#   hermit send <터미널 ID> <글>                  터미널에 입력 보내기(설정 > 작업공간 '외부 제어 허용'을 켰을 때만).
#   hermit close <터미널 ID>                      터미널 닫기(같은 조건).
#   hermit pipelines [-Json]                      진행 중·최근 파이프라인 목록(읽기만).
#   hermit pipeline <ID 앞부분> [-Json]           파이프라인 한 건의 단계·최근 사건(읽기만).
#   hermit zellij                                 왼쪽에 hermit status -Watch를 둔 Zellij 배치를 만들고 실행 명령을 알려 준다(실험).
#   hermit agent start <대상> <claude|codex|agy> [-WaitReady]     기존 셸 패인에서 에이전트 시작
#   hermit agent prompt <대상> <글> [-File f] [-Wait done]        bracketed paste로 안전 프롬프트 전송(+대기)
#   hermit agent send-keys <대상> <esc|enter|up|ctrl+c...>        특수 키 시퀀스 전송
#   hermit agent wait <대상[,대상2]> [-Until done,idle] [-All]    sleep 폴링 없이 상태 전이 이벤트 즉시 대기
#   hermit agent read <대상> [-Lines 60] [-Clean]                 최근 출력 읽기(-Clean: ANSI 제거)
#   hermit agent rename <대상> <새이름>                           패인 별칭 지정(이름 기반 호출용)
#   hermit spawn <claude|codex|agy> <지시> -Parent [-Run <실행 ID>] [-Title 이름] [-File f]
#                                 리드 CLI 전용(HERMIT_CAP): 자기 DAG 실행에 임시 노드를 더한다(범위 제한 없음).
#   hermit agent start <대상> <에이전트> -Run <실행 ID> -Node <노드 ID>   리드 CLI 전용: 자기 스레드 패인에서 다시 시작.
# 리드 채팅에서 'CLI 스레드 제어'를 켜면 HERMIT_CAP이 주어지고, 이때 모든 요청은 그 리드의 스레드만 보고 다룬다.
# 연결: 앱이 사용자 데이터 폴더에 적은 status\connection.json(파이프 이름·앱을 켤 때마다 바뀌는 토큰)을 읽어 이름 있는 파이프로 묻는다.
# 앱 터미널 안에서는 HERMIT_ENV=1, HERMIT_PANE_ID, HERMIT_STATUS_FILE이 자동 주입된다. 네트워크는 쓰지 않는다.
param(
    [Parameter(Position = 0)][string]$Command = 'status',
    [Parameter(Position = 1)][string]$Target,
    [Parameter(Position = 2, ValueFromRemainingArguments = $true)][string[]]$Rest,
    [switch]$Watch,
    [switch]$Json,
    [double]$Interval = 2,
    [string]$Split = 'tab',
    [string]$Cwd = '',
    [switch]$Worktree,
    [int]$Lines = 25,
    [string]$Until = 'done,idle,waiting,failed',
    [string]$Wait = '',
    [int]$Timeout = 120,
    [switch]$All,
    [switch]$Clean,
    [string]$File = '',
    [switch]$NoBracketed,
    [switch]$NoSubmit,
    [switch]$WaitReady,
    [switch]$External,
    [switch]$AllowSelf,
    [string]$Direction = '',
    [switch]$Parent,
    [Alias('Run')][string]$RunId = '',
    [Alias('Node')][string]$NodeId = '',
    [string]$Title = '',
    [switch]$Follow,
    [int]$After = -1,
    [string]$Kinds = '',
    [switch]$Output,
    [string]$Id = '',
    [switch]$Open,
    [string]$Name = '',
    [string]$Project = '',
    [string]$Allow = '',
    [string]$Expires = '',
    [int]$Last = 30,
    [string]$Origin = ''
)

function Get-HermitConnection {
    $file = if ($env:HERMIT_STATUS_FILE) { $env:HERMIT_STATUS_FILE } else { Join-Path $env:APPDATA 'powershell-workbench\status\connection.json' }
    if (-not (Test-Path -LiteralPath $file)) { return $null }
    try { return Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json } catch { return $null }
}

# 요청 한 줄을 보내고 응답 한 줄을 받는다. 앱이 꺼져 있으면 $null.
function Invoke-HermitPipe([hashtable]$Request, [int]$ReadTimeoutMs = 3500) {
    $connection = Get-HermitConnection
    if (-not $connection) { return $null }
    $Request.token = $connection.token
    # 능력 토큰(리드 CLI)이 있으면 그것으로 묻는다. 앱 토큰보다 먼저 쓰이고, 그 리드의 스레드만 보인다.
    if ($env:HERMIT_CAP -and -not $External) { $Request.cap = $env:HERMIT_CAP }
    $client = $null
    try {
        $client = New-Object System.IO.Pipes.NamedPipeClientStream('.', $connection.pipe, [System.IO.Pipes.PipeDirection]::InOut)
        $client.Connect(1500)
        $utf8 = New-Object System.Text.UTF8Encoding $false
        $writer = New-Object System.IO.StreamWriter($client, $utf8)
        $writer.WriteLine(($Request | ConvertTo-Json -Compress -Depth 5))
        $writer.Flush()
        $reader = New-Object System.IO.StreamReader($client, $utf8)
        $pending = $reader.ReadLineAsync()
        if (-not $pending.Wait([math]::Max(1000, $ReadTimeoutMs))) { return $null }
        $line = $pending.Result
        if (-not $line) { return $null }
        return $line | ConvertFrom-Json
    } catch { return $null }
    finally { if ($client) { $client.Dispose() } }
}

# 6단계 새 명령: Hermit.exe(설치본) 또는 electron.exe(개발)를 Node 모드로 띄워 hermit-cli.cjs를 부른다. 사용자 Node.js는 필요 없다.
# 실행 파일은 이 스크립트 위치로 찾는다(설치본 resources\app → ..\..\Hermit.exe, 개발 저장소 → node_modules\electron). 없으면 PATH의 node.exe.
function Get-HermitRoot {
    if ($env:HERMIT_ROOT) { return $env:HERMIT_ROOT }
    if ($env:HERMIT_STATUS_FILE) { return (Split-Path (Split-Path $env:HERMIT_STATUS_FILE)) }
    return (Join-Path $env:APPDATA 'powershell-workbench')
}
function Invoke-HermitCli([string[]]$CliArgs) {
    $entry = Join-Path $PSScriptRoot 'hermit-cli.cjs'
    $exe = $null; $asNode = $true
    foreach ($candidate in @((Join-Path $PSScriptRoot '..\..\Hermit.exe'), (Join-Path $PSScriptRoot 'node_modules\electron\dist\electron.exe'))) {
        if (Test-Path -LiteralPath $candidate) { $exe = (Resolve-Path -LiteralPath $candidate).Path; break }
    }
    if (-not $exe) {
        $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($node) { $exe = $node.Source; $asNode = $false }
    }
    if (-not $exe -or -not (Test-Path -LiteralPath $entry)) { Write-Host 'Hermit CLI 실행 파일을 찾지 못했습니다(Hermit.exe 또는 node.exe).' -ForegroundColor Yellow; exit 4 }
    $all = @('--root', (Get-HermitRoot)) + $CliArgs
    if ($Json) { $all += '--json' }
    $prevNode = $env:ELECTRON_RUN_AS_NODE; $prevColumns = $env:HERMIT_COLUMNS; $prevEncoding = [Console]::OutputEncoding
    try {
        if ($asNode) { $env:ELECTRON_RUN_AS_NODE = '1' }
        # 화면에 바로 쓸 때만 창 너비를 알린다. 파일로 보내면 넓은 한 줄 그대로다.
        if (-not [Console]::IsOutputRedirected) { try { $env:HERMIT_COLUMNS = [string]$Host.UI.RawUI.WindowSize.Width } catch {} }
        [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
        # 출력을 파이프로 받아야 PowerShell이 창 프로그램(Hermit.exe)이 끝날 때까지 기다린다.
        & $exe $entry @all | ForEach-Object { $_ }
        $code = $LASTEXITCODE
    } finally { $env:ELECTRON_RUN_AS_NODE = $prevNode; $env:HERMIT_COLUMNS = $prevColumns; [Console]::OutputEncoding = $prevEncoding }
    exit $code
}

function Write-HermitPipeError([string]$Err) {
    $why = @{
        'control-disabled' = '외부 제어가 꺼져 있습니다(Hermit 설정 > 작업공간 > 외부 PowerShell 연결, 또는 hermit control set input on).'
        'unknown-pane'     = '대상을 찾지 못했습니다(hermit status 또는 hermit spaces로 ID·이름을 확인하세요).'
        'ambiguous'        = '일치하는 터미널이 여럿입니다. 더 구체적인 이름이나 "Space:agent" 형식으로 지정하세요.'
        'agent-pane'       = '에이전트 터미널은 따로 허용해야 제어할 수 있습니다(설정 > 작업공간 > 에이전트 터미널도 허용, 또는 해당 터미널 메뉴의 "이 터미널 외부 제어 허용").'
        'pane-denied'      = '이 터미널은 외부 제어를 차단했습니다(Hermit의 터미널 메뉴에서 바꿉니다).'
        'unknown-key'      = '지원하지 않는 키 이름입니다(예: esc, enter, tab, shift+tab, up, down, ctrl+c, y, n).'
        'cap-unknown'      = '리드 능력 토큰이 만료됐습니다(리드 채팅에서 CLI 스레드 제어를 다시 켜고 다음 턴에서 시도하세요).'
        'cap-denied'       = '이 리드의 스레드가 아닙니다(리드 CLI는 자기 DAG 실행의 스레드만 다룹니다).'
        'cap-required'     = '-Parent·-Run·-Node는 리드 CLI(HERMIT_CAP)에서만 씁니다.'
    }[$Err]
    Write-Host $(if ($why) { $why } else { $Err }) -ForegroundColor Yellow
}

function Assert-HermitSessionGuard([string]$TargetQuery) {
    if (-not $External -and $env:HERMIT_ENV -ne '1') {
        Write-Host 'HERMIT_ENV=1이 설정되지 않은 외부 셸입니다. 다른 세션을 실수로 조작하지 않도록 차단했습니다(의도적 외부 호출은 -External 추가).' -ForegroundColor Yellow
        exit 3
    }
    if (-not $AllowSelf -and $env:HERMIT_PANE_ID -and $TargetQuery) {
        $resolved = Invoke-HermitPipe @{ op = 'resolve'; target = $TargetQuery }
        if ($resolved -and $resolved.ok -and $resolved.terminal.id -eq $env:HERMIT_PANE_ID) {
            Write-Host '자기 자신(HERMIT_PANE_ID)에게는 제어 명령을 보낼 수 없습니다(필요 시 -AllowSelf 지정).' -ForegroundColor Yellow
            exit 3
        }
    }
}

function Format-HermitAge($Since) {
    if (-not $Since) { return '' }
    $seconds = [math]::Max(0, [int](([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [double]$Since) / 1000))
    if ($seconds -lt 60) { return "${seconds}s" }
    if ($seconds -lt 3600) { return ([int][math]::Floor($seconds / 60)).ToString() + 'm' }
    if ($seconds -lt 86400) { return ([int][math]::Floor($seconds / 3600)).ToString() + 'h' }
    return ([int][math]::Floor($seconds / 86400)).ToString() + 'd'
}

# 상태 기호는 어느 콘솔 글꼴에서도 보이게 ASCII로: 입력 대기 ? · 실패 x · 완료 + · 작업 중·실행 중 * · 유휴 -
$glyphs = @{ waiting = '?'; failed = 'x'; done = '+'; working = '*'; running = '*'; idle = '-' }
$colors = @{ waiting = 'Yellow'; failed = 'Red'; done = 'Green'; working = 'White'; running = 'White'; idle = 'DarkGray' }

# 색을 섞은 한 줄. 출력을 파이프·파일로 넘기면(색이 필요 없다) 한 문자열로 써서 줄이 쪼개지지 않게 한다.
function Write-HermitLine([object[]]$Parts) {
    if ([Console]::IsOutputRedirected) { Write-Host (($Parts | ForEach-Object { $_[0] }) -join ''); return }
    foreach ($part in $Parts) { Write-Host $part[0] -ForegroundColor $part[1] -NoNewline }
    Write-Host ''
}

function Show-HermitStatus($Result) {
    $terminals = @($Result.terminals)
    Write-Host ("Hermit · 터미널 {0}" -f $terminals.Count) -ForegroundColor Gray
    foreach ($item in $terminals) {
        $glyph = $glyphs[[string]$item.state]; if (-not $glyph) { $glyph = '-' }
        $color = $colors[[string]$item.state]; if (-not $color) { $color = 'Gray' }
        $mark = if ($item.current) { '>' } else { ' ' }
        $age = Format-HermitAge $item.since
        $parts = @(@(("{0}{1} " -f $mark, $glyph), $color), @([string]$item.agent, 'Gray'), @(("  {0}" -f $item.text), $color))
        if ($age) { $parts += , @(("  {0}" -f $age), 'DarkGray') }
        Write-HermitLine $parts
        $meta = @($item.project, $item.branch, $item.location) | Where-Object { $_ }
        if ($item.pipeline) { $meta += "파이프라인 $($item.pipeline)" }
        # ID는 앞 8자만 보인다(좁은 창에서 줄이 꺾이지 않게). send·close는 겹치지 않는 앞부분을 받는다.
        $short = ([string]$item.id).Substring(0, [math]::Min(8, ([string]$item.id).Length))
        Write-Host ("    {0}   [{1}]" -f ($meta -join ' · '), $short) -ForegroundColor DarkGray
    }
    $pipelines = @($Result.pipelines)
    if ($pipelines.Count) {
        Write-Host ''
        Write-Host '파이프라인' -ForegroundColor Gray
        foreach ($run in $pipelines) { Write-Host ("  {0}  {1}   [{2}]" -f $run.text, $run.goal, $run.id) }
    }
    $external = @($Result.external)
    if ($external.Count) {
        Write-Host ''
        Write-Host '외부 셸 실행' -ForegroundColor Gray
        foreach ($run in $external) { Write-Host ("  {0}  {1}  pid {2}  {3}" -f $run.agent, $run.status, $run.shellPid, $run.cwd) }
    }
}

function Write-HermitOffline {
    Write-Host 'Hermit이 실행 중이 아니거나 연결 파일을 찾지 못했습니다.' -ForegroundColor DarkGray
}

switch ($Command) {
    'job' {
        if ($env:HERMIT_CAP -or $env:HERMIT_JOBS -eq '0') { throw '제한된 세션입니다.' }
        # 종료 코드는 예전 그대로(main/background.cjs runCli). JSON은 늘 한 줄로 낸다.
        $jobArgs = if ($Target -eq 'wait') { @('job', 'wait', $Rest[0], "$Timeout") } else { @('job', $Target) + @($Rest | Where-Object { $_ -ne $null }) }
        $Json = $false
        Invoke-HermitCli $jobArgs
    }
    'runs' { Invoke-HermitCli @('runs') }
    'token' {
        $tokenArgs = @('token') + @(@($Target) + @($Rest) | Where-Object { $_ })
        if ($Name) { $tokenArgs += @('--name', $Name) }
        if ($Project) { $tokenArgs += @('--project', (Resolve-Path -LiteralPath $Project).Path) }
        if ($Allow) { $tokenArgs += @('--allow', $Allow) }
        if ($Expires) { $tokenArgs += @('--expires', $Expires) }
        Invoke-HermitCli $tokenArgs
    }
    'audit' {
        $auditArgs = @('audit', '--last', "$Last")
        if ($Origin) { $auditArgs += @('--origin', $Origin) }
        Invoke-HermitCli $auditArgs
    }
    'run' {
        # 이미 있는 터미널을 건드리는 입력·닫기는 send·close와 같은 세션 보호(HERMIT_ENV=1 또는 -External)를 거친다.
        if ($Target -in @('input', 'cancel')) { Assert-HermitSessionGuard '' }
        if ($Target -eq 'input') {
            $body = @($Rest | Select-Object -Skip 1)
            # PowerShell은 따옴표 밖의 '--'를 지운다. 다른 글을 보내지 않고 멈춘다.
            $typed = @($MyInvocation.Line) + @(Get-PSCallStack | Select-Object -Skip 1 -First 1 | ForEach-Object { $_.InvocationInfo.Line })
            if (@($typed | Where-Object { ($_ -replace '"[^"]*"|''[^'']*''', '') -match '\srun\s+input\s[^;|]*\s--(\s|$)' }).Count) {
                Write-Host "'--'는 PowerShell이 지웁니다. 보낼 글 전체를 따옴표로 묶으세요: hermit run input <ID> 'git checkout -- a.txt'" -ForegroundColor Yellow; exit 2
            }
            $runArgs = @('run', 'input') + @($Rest | Select-Object -First 1)
            if ($body.Count) { $runArgs += @('--text-b64', [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($body -join ' '))) }
        } else { $runArgs = @('run') + @(@($Target) + @($Rest) | Where-Object { $_ }) }
        if ($PSBoundParameters.ContainsKey('Until')) { $runArgs += @('--until', $Until) }
        if ($PSBoundParameters.ContainsKey('Timeout')) { $runArgs += @('--timeout', "$Timeout") }
        if ($Cwd) { $runArgs += @('--cwd', $Cwd) }
        if ($NoSubmit) { $runArgs += '--no-submit' }
        if ($Follow) { $runArgs += '--follow' }
        if ($After -ge 0) { $runArgs += @('--after', "$After") }
        Invoke-HermitCli $runArgs
    }
    'events' {
        $eventArgs = @('events')
        if ($Kinds) { $eventArgs += @('--kinds', $Kinds) }
        if ($Output) { $eventArgs += '--output' }
        if ($Id) { $eventArgs += @('--id', $Id) }
        Invoke-HermitCli $eventArgs
    }
    'control' { Invoke-HermitCli (@('control') + @(@($Target) + @($Rest) | Where-Object { $_ })) }
    'doctor' { Invoke-HermitCli @('doctor') }
    'api' { Invoke-HermitCli (@('api') + @(@($Target) + @($Rest) | Where-Object { $_ })) }
    'remote' {
        if ($env:HERMIT_CAP -or $Target -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$') { throw 'SSH 별칭을 확인하세요.' }
        if ($env:HERMIT_REMOTE -eq '0') { throw '원격 조회가 꺼져 있습니다.' }
        $ssh = Join-Path $env:SystemRoot 'System32/OpenSSH/ssh.exe'
        $result = & $ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ForwardAgent=no -o ClearAllForwardings=yes -o ConnectTimeout=8 $Target 'hermit job list'
        if ($LASTEXITCODE -ne 0) { throw '원격 상태를 확인하지 못했습니다. 작업을 다시 시작하지 않았습니다.' }
        $jobs = $result | ConvertFrom-Json
        if ($RunId) {
            $jobs = @($jobs | Where-Object { $_.id -eq $RunId })
            if ($jobs.Count -ne 1) { throw '원격 실행 ID를 확인할 수 없습니다. 재실행하지 않았습니다.' }
        }
        [PSCustomObject]@{ hostAlias = $Target; mode = 'experimental-read-only'; jobs = @($jobs | Select-Object id, state, updatedAt) } | ConvertTo-Json -Depth 5
    }
    'runtime' {
        $result = Invoke-HermitPipe @{ op = 'runtime'; version = 1 }
        if (-not $result) { if ($Json) { '{"ok":false,"error":"offline"}' } else { Write-HermitOffline }; return }
        if ($Json) { $result | ConvertTo-Json -Depth 6 }
        elseif ($result.ok) { $result.executions | Format-Table kind, id, pid, state, seq }
        else { Write-Warning $result.error }
    }
    'status' {
        do {
            $result = Invoke-HermitPipe @{ op = 'status' }
            if ($Json) {
                if ($result) { $result | ConvertTo-Json -Depth 6 } else { '{"ok":false,"error":"offline"}' }
            } else {
                if ($Watch) { Clear-Host }
                if ($result -and $result.ok) { Show-HermitStatus $result } else { Write-HermitOffline }
                if ($Watch) { Write-Host ("`n{0:HH:mm:ss} · {1}초마다 · Ctrl+C로 끝" -f (Get-Date), $Interval) -ForegroundColor DarkGray }
            }
            if ($Watch) { Start-Sleep -Milliseconds ([int]([math]::Max(0.5, $Interval) * 1000)) }
        } while ($Watch)
    }
    { $_ -in 'send', 'close' } {
        if (-not $Target) { Write-Host "사용: hermit $Command <터미널 ID>$(if ($Command -eq 'send') { ' <글>' })" -ForegroundColor Yellow; exit 2 }
        # 앞부분만 준 ID는 지금 목록에서 하나로 정해질 때만 쓴다.
        $listed = Invoke-HermitPipe @{ op = 'status' }
        if ($listed -and $listed.ok) {
            $found = @($listed.terminals | Where-Object { ([string]$_.id).StartsWith($Target, [StringComparison]::OrdinalIgnoreCase) })
            if ($found.Count -eq 1) { $Target = [string]$found[0].id }
            elseif ($found.Count -gt 1) { Write-Host "'$Target'로 시작하는 터미널이 여럿입니다. 더 길게 적으세요." -ForegroundColor Yellow; exit 1 }
        }
        $request = @{ op = $(if ($Command -eq 'send') { 'input' } else { 'close' }); pane = $Target }
        if ($Command -eq 'send') { $request.text = (($Rest -join ' ') + "`r") }
        $result = Invoke-HermitPipe $request
        if (-not $result) { Write-HermitOffline; exit 1 }
        if (-not $result.ok) {
            $why = @{ 'control-disabled' = '외부 제어가 꺼져 있습니다(Hermit 설정 > 작업공간 > 외부 PowerShell 연결에서 켭니다).'; 'unknown-pane' = '그 ID의 터미널이 없습니다(hermit status로 ID를 확인하세요).'; 'agent-pane' = '에이전트 터미널은 따로 허용해야 제어할 수 있습니다(Hermit 설정 > 작업공간 > 외부 PowerShell 연결 > 에이전트 터미널도 허용, 또는 그 터미널 메뉴의 "이 터미널 외부 제어 허용").'; 'pane-denied' = '이 터미널은 외부 제어를 차단했습니다(Hermit의 터미널 메뉴에서 바꿉니다).' }[[string]$result.error]
            Write-Host $(if ($why) { $why } else { $result.error }) -ForegroundColor Yellow
            exit 1
        }
    }
    'pipelines' {
        $result = Invoke-HermitPipe @{ op = 'status' }
        if (-not $result -or -not $result.ok) { if ($Json) { '{"ok":false,"error":"offline"}' } else { Write-HermitOffline }; exit 1 }
        if ($Json) { @($result.pipelines) | ConvertTo-Json -Depth 4; return }
        $list = @($result.pipelines)
        if (-not $list.Count) { Write-Host '파이프라인이 없습니다.' -ForegroundColor DarkGray; return }
        foreach ($run in $list) { Write-Host ("{0}  {1}  {2}" -f $run.id, $run.text, $run.goal) }
    }
    'pipeline' {
        # T24-b: hermit pipeline cancel|approve|resume|pause <ID> [-Node 노드]는 새 경로(외부 제어 pipelines, 창 필요).
        if ($Target -in @('cancel', 'approve', 'resume', 'pause')) {
            Assert-HermitSessionGuard ''
            $pipeArgs = @('pipeline', $Target) + @($Rest | Where-Object { $_ })
            if ($NodeId) { $pipeArgs += @('--node', $NodeId) }
            Invoke-HermitCli $pipeArgs
            return
        }
        if (-not $Target) { Write-Host '사용: hermit pipeline <ID 앞부분> [-Json] | hermit pipeline cancel|approve|resume <ID>' -ForegroundColor Yellow; exit 2 }
        $result = Invoke-HermitPipe @{ op = 'pipeline'; id = $Target }
        if (-not $result) { Write-HermitOffline; exit 1 }
        if (-not $result.ok) {
            $why = @{ 'unknown-pipeline' = '그 ID의 파이프라인이 없습니다(hermit pipelines로 확인하세요).'; 'ambiguous' = "'$Target'로 시작하는 파이프라인이 여럿입니다. 더 길게 적으세요." }[[string]$result.error]
            Write-Host $(if ($why) { $why } else { $result.error }) -ForegroundColor Yellow
            exit 1
        }
        if ($Json) { $result.pipeline | ConvertTo-Json -Depth 5; return }
        $run = $result.pipeline
        Write-Host ("{0}  {1}" -f $run.text, $run.goal) -ForegroundColor Gray
        Write-Host ("  {0}   [{1}]" -f $run.cwd, $run.id) -ForegroundColor DarkGray
        $marks = @{ completed = '+'; failed = 'x'; running = '*'; choosing = '?'; pending = '-'; skipped = '-' }
        foreach ($step in @($run.steps)) {
            $mark = $marks[[string]$step.status]; if (-not $mark) { $mark = '-' }
            $line = "  {0} {1}. {2} ({3}) {4}" -f $mark, $step.index, $step.title, $step.who, $step.status
            if ($step.attempts -gt 1) { $line += " · 시도 $($step.attempts)회" }
            Write-Host $line
            if ($step.error) { Write-Host ("      {0}" -f $step.error) -ForegroundColor DarkYellow }
        }
        $events = @($run.events)
        if ($events.Count) {
            Write-Host ''
            Write-Host '최근 사건' -ForegroundColor Gray
            foreach ($event in $events) { Write-Host ("  {0:HH:mm:ss}  {1}" -f [DateTimeOffset]::FromUnixTimeMilliseconds([long]$event.at).LocalDateTime, $event.text) }
        }
    }
    'spaces' {
        $result = Invoke-HermitPipe @{ op = 'spaces' }
        if (-not $result -or -not $result.ok) { if ($Json) { '{"ok":false,"error":"offline"}' } else { Write-HermitOffline }; exit 1 }
        if ($Json) { @($result.spaces) | ConvertTo-Json -Depth 5; return }
        foreach ($sp in @($result.spaces)) {
            Write-Host ("{0}  ({1})" -f $sp.project, $sp.total) -ForegroundColor Cyan
            foreach ($t in @($sp.terminals)) { Write-Host ("  {0}  {1}  [{2}]" -f $t.state, $t.agent, ([string]$t.id).Substring(0, [math]::Min(8, ([string]$t.id).Length))) -ForegroundColor Gray }
        }
    }
    'spawn' {
        if ($Parent) {
            if (-not $env:HERMIT_CAP) { Write-HermitPipeError 'cap-required'; exit 2 }
            $instruction = if ($File) {
                if (-not (Test-Path -LiteralPath $File)) { Write-Host "파일을 찾지 못했습니다: $File" -ForegroundColor Yellow; exit 2 }
                Get-Content -LiteralPath $File -Raw -Encoding UTF8
            } else { ($Rest -join ' ') }
            if (-not $Target -or -not $instruction) {
                Write-Host '사용: hermit spawn <claude|codex|agy> <지시> -Parent [-Run <실행 ID>] [-Title 이름] [-File 경로]' -ForegroundColor Yellow
                exit 2
            }
            $request = @{ op = 'spawn'; parent = $true; launcher = $Target; instruction = $instruction; title = $Title }
            if ($RunId) { $request.run = $RunId }
            $result = Invoke-HermitPipe $request
            if (-not $result) { Write-HermitOffline; exit 1 }
            if (-not $result.ok) { Write-HermitPipeError ([string]$result.error); exit 1 }
            if ($Json) { $result | ConvertTo-Json -Depth 4 } else { Write-Host ("실행 {0}에 임시 노드를 요청했습니다. hermit status로 새 스레드를 확인하세요." -f $result.run) }
            return
        }
        $launcher = if ($Target) { $Target } else { 'shell' }
        $result = Invoke-HermitPipe @{ op = 'spawn'; launcher = $launcher; split = $Split; cwd = $Cwd; worktree = [bool]$Worktree }
        if (-not $result) { Write-HermitOffline; exit 1 }
        if (-not $result.ok) { Write-Host $result.error -ForegroundColor Yellow; exit 1 }
    }
    'focus' {
        if ($Direction) {
            $result = Invoke-HermitPipe @{ op = 'focus-direction'; direction = $Direction }
            if (-not $result) { Write-HermitOffline; exit 1 }
            if (-not $result.ok) { Write-HermitPipeError ([string]$result.error); exit 1 }
            return
        }
        if (-not $Target) { Write-Host '사용: hermit focus <터미널 ID|이름> [-Open] 또는 hermit focus -Direction <left|right|up|down>' -ForegroundColor Yellow; exit 2 }
        # -Open: 창이 없으면 Hermit을 띄운 뒤 다시 해 본다(새 경로).
        if ($Open) { Invoke-HermitCli @('focus', $Target, '--open'); return }
        $result = Invoke-HermitPipe @{ op = 'focus'; target = $Target }
        if (-not $result) { Write-HermitOffline; exit 1 }
        if (-not $result.ok) { Write-HermitPipeError ([string]$result.error); exit 1 }
    }
    'browser' {
        $sub = if ($Target) { $Target.ToLowerInvariant() } else { '' }
        $url = if ($sub -eq 'open' -and $Rest.Count -ge 1) { [string]$Rest[0] } elseif ($Target -match '^https?://') { $Target } else { '' }
        if (-not $url) { Write-Host '사용: hermit browser open <http(s)://...> [-Split right|down|tab]' -ForegroundColor Yellow; exit 2 }
        $splitDir = if ($PSBoundParameters.ContainsKey('Split')) { $Split } else { 'right' }
        $result = Invoke-HermitPipe @{ op = 'browser'; url = $url; split = $splitDir }
        if (-not $result) { Write-HermitOffline; exit 1 }
        if (-not $result.ok) { Write-HermitPipeError ([string]$result.error); exit 1 }
        if ($Json) { $result | ConvertTo-Json -Depth 4 }
    }
    'agent' {
        $sub = if ($Target) { $Target.ToLowerInvariant() } else { '' }
        $agentTarget = if ($Rest -and $Rest.Count -ge 1) { [string]$Rest[0] } else { '' }
        # if 식은 원소 하나짜리 배열을 문자열로 풀어 버리므로(그러면 [0]이 첫 글자) @()로 감싼다.
        $agentRest = @(if ($Rest -and $Rest.Count -ge 2) { $Rest[1..($Rest.Count - 1)] })
        switch ($sub) {
            'start' {
                $agentKind = if ($agentRest.Count -ge 1) { [string]$agentRest[0] } else { '' }
                if (-not $agentTarget -or -not $agentKind) {
                    Write-Host '사용: hermit agent start <대상> <claude|codex|agy> [인자...] [-WaitReady]' -ForegroundColor Yellow
                    exit 2
                }
                Assert-HermitSessionGuard $agentTarget
                $extraArgs = if ($agentRest.Count -ge 2) { ($agentRest[1..($agentRest.Count - 1)] -join ' ') } else { '' }
                $request = @{ op = 'agent-start'; target = $agentTarget; agent = $agentKind; args = $extraArgs }
                if ($RunId -or $NodeId) { $request.run = $RunId; $request.node = $NodeId }
                $result = Invoke-HermitPipe $request
                if (-not $result) { Write-HermitOffline; exit 1 }
                if (-not $result.ok) { Write-HermitPipeError ([string]$result.error); exit 1 }
                if ($WaitReady) {
                    $timeoutMs = [math]::Max(1000, [math]::Min(300000, $Timeout * 1000))
                    $w = Invoke-HermitPipe @{ op = 'wait'; targets = @([string]$result.pane); until = @('idle', 'waiting', 'working', 'running'); timeoutMs = $timeoutMs } ($timeoutMs + 5000)
                    if ($Json) { $w | ConvertTo-Json -Depth 5; return }
                    if ($w -and $w.timedOut) { Write-Host '준비 대기 시간 초과' -ForegroundColor Yellow; exit 124 }
                } elseif ($Json) { $result | ConvertTo-Json -Depth 4 }
            }
            'prompt' {
                $promptText = if ($File) {
                    if (-not (Test-Path -LiteralPath $File)) { Write-Host "파일을 찾지 못했습니다: $File" -ForegroundColor Yellow; exit 2 }
                    Get-Content -LiteralPath $File -Raw -Encoding UTF8
                } else {
                    ($agentRest -join ' ')
                }
                if (-not $agentTarget -or -not $promptText) {
                    Write-Host '사용: hermit agent prompt <대상> <프롬프트> [-File 경로] [-Wait done,idle] [-Timeout 120]' -ForegroundColor Yellow
                    exit 2
                }
                Assert-HermitSessionGuard $agentTarget
                $result = Invoke-HermitPipe @{
                    op = 'prompt'; target = $agentTarget; text = $promptText
                    bracketed = (-not $NoBracketed); submit = (-not $NoSubmit)
                }
                if (-not $result) { Write-HermitOffline; exit 1 }
                if (-not $result.ok) { Write-HermitPipeError ([string]$result.error); exit 1 }
                if ($Wait) {
                    $untilList = @($Wait.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
                    $timeoutMs = [math]::Max(1000, [math]::Min(300000, $Timeout * 1000))
                    # 전송 직후 working 전환이 반영될 짧은 틈(250ms) 뒤에 이벤트 대기 진입
                    Start-Sleep -Milliseconds 250
                    $w = Invoke-HermitPipe @{ op = 'wait'; targets = @([string]$result.pane); until = $untilList; timeoutMs = $timeoutMs } ($timeoutMs + 5000)
                    if (-not $w) { Write-HermitOffline; exit 1 }
                    if ($Json) { $w | ConvertTo-Json -Depth 5; if ($w.timedOut) { exit 124 }; return }
                    if ($w.timedOut) { Write-Host "대기 시간 초과 (${Timeout}s)" -ForegroundColor Yellow; exit 124 }
                    foreach ($m in @($w.matched)) { Write-Host ("[{0}] {1} ({2}ms)" -f $m.state, $m.name, $w.waitedMs) -ForegroundColor Green }
                } elseif ($Json) {
                    $result | ConvertTo-Json -Depth 4
                }
            }
            'send-keys' {
                if (-not $agentTarget -or -not $agentRest.Count) {
                    Write-Host '사용: hermit agent send-keys <대상> <esc|enter|up|down|tab|shift+tab|ctrl+c|y|n...>' -ForegroundColor Yellow
                    exit 2
                }
                Assert-HermitSessionGuard $agentTarget
                $result = Invoke-HermitPipe @{ op = 'send-keys'; target = $agentTarget; keys = $agentRest }
                if (-not $result) { Write-HermitOffline; exit 1 }
                if (-not $result.ok) { Write-HermitPipeError ([string]$result.error); exit 1 }
                if ($Json) { $result | ConvertTo-Json -Depth 4 }
            }
            'wait' {
                if (-not $agentTarget) {
                    Write-Host '사용: hermit agent wait <대상[,대상2]> [-Until done,idle,waiting,failed] [-All] [-Timeout 120]' -ForegroundColor Yellow
                    exit 2
                }
                $targets = @($agentTarget.Split(',') + $agentRest | ForEach-Object { $_.Trim() } | Where-Object { $_ })
                $untilList = @($Until.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
                $timeoutMs = [math]::Max(1000, [math]::Min(300000, $Timeout * 1000))
                $mode = if ($All) { 'all' } else { 'any' }
                $result = Invoke-HermitPipe @{ op = 'wait'; targets = $targets; until = $untilList; mode = $mode; timeoutMs = $timeoutMs } ($timeoutMs + 5000)
                if (-not $result) { Write-HermitOffline; exit 1 }
                if (-not $result.ok) { Write-HermitPipeError ([string]$result.error); exit 1 }
                if ($Json) { $result | ConvertTo-Json -Depth 5; if ($result.timedOut) { exit 124 }; return }
                if ($result.timedOut) { Write-Host "대기 시간 초과 (${Timeout}s)" -ForegroundColor Yellow; exit 124 }
                foreach ($m in @($result.matched)) {
                    Write-Host ("{0}  {1}  {2}  ({3}ms)" -f $m.state, $m.agent, $m.name, $result.waitedMs) -ForegroundColor Green
                }
            }
            'read' {
                if (-not $agentTarget) {
                    Write-Host '사용: hermit agent read <대상> [-Lines 60] [-Clean] [-Json]' -ForegroundColor Yellow
                    exit 2
                }
                $lineCount = if ($PSBoundParameters.ContainsKey('Lines')) { $Lines } else { 60 }
                $result = Invoke-HermitPipe @{ op = 'tail'; target = $agentTarget; lines = $lineCount; clean = [bool]$Clean }
                if (-not $result) { Write-HermitOffline; exit 1 }
                if (-not $result.ok) { Write-HermitPipeError ([string]$result.error); exit 1 }
                if ($Json) { $result | ConvertTo-Json -Depth 4; return }
                Write-Host $result.text
            }
            'rename' {
                $newName = ($agentRest -join ' ').Trim()
                if (-not $agentTarget -or -not $newName) {
                    Write-Host '사용: hermit agent rename <대상> <새이름>' -ForegroundColor Yellow
                    exit 2
                }
                Assert-HermitSessionGuard $agentTarget
                $result = Invoke-HermitPipe @{ op = 'rename'; target = $agentTarget; name = $newName }
                if (-not $result) { Write-HermitOffline; exit 1 }
                if (-not $result.ok) { Write-HermitPipeError ([string]$result.error); exit 1 }
                if ($Json) { $result | ConvertTo-Json -Depth 4 }
            }
            default {
                Write-Host '사용: hermit agent <start|prompt|send-keys|wait|read|rename> <대상> ...' -ForegroundColor Yellow
                exit 2
            }
        }
    }
    'tail' {
        if (-not $Target) { Write-Host '사용: hermit tail <터미널 ID|이름> [-Lines 25] [-Clean]' -ForegroundColor Yellow; exit 2 }
        $result = Invoke-HermitPipe @{ op = 'tail'; target = $Target; lines = $Lines; clean = [bool]$Clean }
        if (-not $result) { Write-HermitOffline; exit 1 }
        if (-not $result.ok) { Write-HermitPipeError ([string]$result.error); exit 1 }
        if ($Json) { $result | ConvertTo-Json -Depth 4; return }
        Write-Host $result.text
    }
    'layout' {
        if (-not $Target) { Write-Host '사용: hermit layout <mux|board|mission|review>' -ForegroundColor Yellow; exit 2 }
        $result = Invoke-HermitPipe @{ op = 'layout'; mode = $Target }
        if (-not $result) { Write-HermitOffline; exit 1 }
        if (-not $result.ok) { Write-Host $result.error -ForegroundColor Yellow; exit 1 }
    }
    '__pipe' {
        # hermit-profile.ps1이 쓰는 내부 명령: JSON 요청 하나를 보내고 응답 객체를 돌려준다.
        $request = @{}
        ($Target | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $request[$_.Name] = $_.Value }
        return (Invoke-HermitPipe $request)
    }
    'zellij' {
        # Zellij 0.44부터 Windows에서 바로 돈다. 왼쪽 30%에 hermit status -Watch, 오른쪽에 셸을 둔다(실험).
        $folder = Join-Path $env:APPDATA 'powershell-workbench\status'
        New-Item -ItemType Directory -Force -Path $folder | Out-Null
        $layout = Join-Path $folder 'zellij-hermit.kdl'
        $self = $PSCommandPath.Replace('\', '\\')
        @"
layout {
    pane split_direction="vertical" {
        pane size="30%" name="Hermit" command="powershell.exe" {
            args "-NoLogo" "-NoProfile" "-ExecutionPolicy" "Bypass" "-File" "$self" "status" "-Watch"
        }
        pane focus=true
    }
}
"@ | Set-Content -LiteralPath $layout -Encoding UTF8
        Write-Host "Zellij 배치를 만들었습니다: $layout"
        Write-Host "실행: zellij --layout `"$layout`""
        if (-not (Get-Command zellij -ErrorAction SilentlyContinue)) { Write-Host 'zellij를 찾지 못했습니다(0.44 이상을 설치하세요: winget install zellij 등).' -ForegroundColor DarkGray }
    }
    default {
        Write-Host '사용: hermit status [-Watch] [-Json](터미널) · hermit runs [-Json](터미널·대화·독립 작업) · hermit spaces · hermit agent <start|prompt|send-keys|wait|read|rename> · hermit pipelines · hermit send <대상> <글> · hermit close <대상>' -ForegroundColor Yellow
        exit 2
    }
}
