# hermit 자동 완성(H4, 설계 6단계 §8): 명령·하위 명령·매개변수·실행 ID·토큰 이름을 Tab으로 채운다.
# hermit-profile.ps1(외부 셸)과 prompt.ps1(Hermit 터미널)이 점 소싱한다. 느린 Hermit.exe 경로는 부르지 않는다:
# 실행 ID는 창 상태 파이프(v1)·실행 서비스 파이프(v2)에 직접 묻고(각 0.6초 제한), 독립 작업은 폴더 이름을 읽는다.
function global:Get-HermitCompletionRoot {
    if ($env:HERMIT_ROOT) { return $env:HERMIT_ROOT }
    if ($env:HERMIT_STATUS_FILE) { return (Split-Path (Split-Path $env:HERMIT_STATUS_FILE -Parent) -Parent) }
    return (Join-Path $env:APPDATA 'powershell-workbench')
}

# 한 줄 JSON 요청을 이름 있는 파이프로 보내고 응답 줄을 읽는다(시간 제한). 실패하면 $null.
function global:Invoke-HermitCompletionPipe([string]$Pipe, [string[]]$Lines, [int]$TimeoutMs = 600) {
    $client = $null
    try {
        $client = New-Object System.IO.Pipes.NamedPipeClientStream('.', $Pipe, [System.IO.Pipes.PipeDirection]::InOut)
        $client.Connect($TimeoutMs)
        $utf8 = New-Object System.Text.UTF8Encoding $false
        $writer = New-Object System.IO.StreamWriter($client, $utf8)
        $reader = New-Object System.IO.StreamReader($client, $utf8)
        $answers = @()
        foreach ($line in $Lines) {
            $writer.WriteLine($line)
            $writer.Flush()
            $pending = $reader.ReadLineAsync()
            if (-not $pending.Wait($TimeoutMs) -or -not $pending.Result) { return $null }
            $answers += ($pending.Result | ConvertFrom-Json)
        }
        return $answers
    } catch { return $null }
    finally { if ($client) { $client.Dispose() } }
}

# 실행 ID 후보: [id, 설명]. 실행 서비스(live) → 창(status 터미널) → 독립 작업 폴더.
function global:Get-HermitCompletionIds {
    $root = Get-HermitCompletionRoot
    $found = [ordered]@{}
    try {
        $svc = Get-Content -LiteralPath (Join-Path $root 'service\connection.json') -Raw -ErrorAction Stop | ConvertFrom-Json
        $hello = @{ v = 2; id = [guid]::NewGuid().ToString(); op = 'hello'; auth = @{ token = $svc.token }; data = @{ versions = @(2); client = @{ kind = 'cli'; version = '0.0.0' } } } | ConvertTo-Json -Compress -Depth 5
        $live = @{ v = 2; id = [guid]::NewGuid().ToString(); op = 'live'; data = @{} } | ConvertTo-Json -Compress
        $answers = Invoke-HermitCompletionPipe $svc.pipe @($hello, $live)
        if ($answers -and $answers[1].ok) { foreach ($e in $answers[1].result.executions) { $found[$e.id] = '실행 서비스 · ' + $(if ($e.meta.launcher) { $e.meta.launcher } else { 'pty' }) + ' · ' + (Split-Path $e.cwd -Leaf) } }
    } catch {}
    try {
        $gui = Get-Content -LiteralPath (Join-Path $root 'status\connection.json') -Raw -ErrorAction Stop | ConvertFrom-Json
        $status = @{ op = 'status'; version = 1; token = $gui.token } | ConvertTo-Json -Compress
        $answers = Invoke-HermitCompletionPipe $gui.pipe @($status)
        if ($answers -and $answers[0].ok) { foreach ($t in $answers[0].terminals) { if (-not $found.Contains($t.id)) { $found[$t.id] = '창 · ' + $t.agent + ' · ' + $t.name } } }
    } catch {}
    try {
        Get-ChildItem -LiteralPath (Join-Path $root 'runs\background') -Directory -ErrorAction Stop | Sort-Object LastWriteTime -Descending | Select-Object -First 20 |
            ForEach-Object { if (-not $found.Contains($_.Name)) { $found[$_.Name] = '독립 작업 · ' + $_.LastWriteTime.ToString('MM-dd HH:mm') } }
    } catch {}
    return $found
}

Register-ArgumentCompleter -Native -CommandName hermit -ScriptBlock {
    param($wordToComplete, $commandAst, $cursorPosition)
    $words = @($commandAst.CommandElements | Select-Object -Skip 1 | ForEach-Object { $_.Extent.Text })
    # 지금 채우는 단어는 빼고 앞 단어들만 본다(매개변수와 그 값은 위치에서 뺀다).
    if ($wordToComplete -and $words.Count) { $words = @($words | Select-Object -First ($words.Count - 1)) }
    $valueParams = @('-Cwd', '-Until', '-Timeout', '-After', '-Kinds', '-Id', '-Name', '-Project', '-Allow', '-Expires', '-Last', '-Origin', '-Node', '-Run', '-Split', '-Lines', '-Direction', '-File', '-Title', '-Wait')
    $positional = @()
    for ($i = 0; $i -lt $words.Count; $i++) {
        if ($words[$i] -like '-*') { if ($valueParams -contains $words[$i]) { $i++ }; continue }
        $positional += $words[$i]
    }
    $make = { param($text, $tip) [System.Management.Automation.CompletionResult]::new($text, $text, 'ParameterValue', $(if ($tip) { $tip } else { $text })) }
    $pick = { param([string[]]$list) $list | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object { & $make $_ $null } }
    $last = if ($words.Count) { $words[-1] } else { '' }
    # 매개변수 값
    switch ($last) {
        '-Until' { return & $pick @('exit', 'done', 'idle', 'waiting', 'failed', 'exit,waiting') }
        '-Allow' { return & $pick @('read', 'read,input', 'read,input,start', 'read,input,start,cancel') }
        '-Expires' { return & $pick @('15m', '1h', '8h', '24h', '7d') }
        '-Origin' { return & $pick @('cli', 'mcp', 'cap') }
        '-Kinds' { return & $pick @('pty', 'chat', 'job', 'pty,chat') }
        '-Split' { return & $pick @('tab', 'right', 'down') }
        '-Direction' { return & $pick @('left', 'right', 'up', 'down') }
    }
    # '-'로 시작하는 단어는 PowerShell이 함수에 대해 이 완성기를 부르지 않는다(매개변수 이름 완성은 없음).
    $commands = @('status', 'runs', 'run', 'events', 'doctor', 'control', 'token', 'audit', 'api', 'job', 'pipelines', 'pipeline', 'spaces', 'spawn', 'focus', 'browser', 'agent', 'tail', 'layout', 'runtime', 'zellij')
    if ($positional.Count -eq 0) { return & $pick $commands }
    $command = $positional[0]
    $idResults = { $map = Get-HermitCompletionIds; foreach ($key in $map.Keys) { if ($key -like "$wordToComplete*") { & $make $key $map[$key] } } }
    if ($positional.Count -eq 1) {
        switch ($command) {
            'run' { return @(& $pick @('output', 'result', 'wait', 'input', 'start', 'cancel')) + @(& $idResults) }
            'token' { return & $pick @('create', 'list', 'revoke') }
            'control' { return & $pick @('show', 'set') }
            'api' { return & $pick @('schema') }
            'job' { return & $pick @('list', 'start', 'submit', 'inspect', 'output', 'wait', 'approve', 'cancel') }
            'pipeline' { return & $pick @('cancel', 'approve', 'resume') }
            { $_ -in @('focus', 'tail') } { return & $idResults }
        }
        return
    }
    $sub = $positional[1]
    if ($positional.Count -eq 2) {
        if ($command -eq 'run' -and $sub -eq 'start') { return & $pick @('shell', 'claude', 'codex', 'agy') }
        if ($command -eq 'run' -and $sub -in @('output', 'result', 'wait', 'input', 'cancel')) { return & $idResults }
        if ($command -eq 'control' -and $sub -eq 'set') { return & $pick @('input', 'agentPanes', 'start', 'jobs', 'pipelines', 'remote', 'providers', 'mcp') }
        if ($command -eq 'token' -and $sub -eq 'revoke') {
            try {
                $file = Join-Path (Get-HermitCompletionRoot) 'tokens.json'
                $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
                $tokens = @((Get-Content -LiteralPath $file -Raw -ErrorAction Stop | ConvertFrom-Json).tokens | Where-Object { -not $_.revokedAt -and $_.expiresAt -gt $now })
                return $tokens | Where-Object { $_.name -like "$wordToComplete*" } | ForEach-Object { & $make $_.name ($_.allow -join ',') }
            } catch { return }
        }
        if ($command -eq 'api' -and $sub -eq 'schema') { return & $pick @('control.get', 'control.set', 'doctor', 'executions', 'inspect', 'output', 'result', 'wait', 'input', 'start', 'cancel', 'events', 'focus', 'pipeline.control') }
        return
    }
    if ($positional.Count -eq 3 -and $command -eq 'control' -and $sub -eq 'set') { return & $pick @('on', 'off') }
}
