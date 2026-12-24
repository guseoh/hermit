# 에이전트 TUI(Claude Code hooks, Codex notify)가 부르는 스크립트. 앱이 연 이름 있는 파이프로 상태를 한 줄 보낸다.
# 앱이 띄운 에이전트 터미널에만 WORKBENCH_HOOK_* 환경 변수가 있다. 없으면 아무것도 하지 않는다.
# 에이전트 쪽 진행을 막지 않도록 출력 없이 빨리 끝내고, 실패해도 0으로 끝낸다.
param([string]$Event, [switch]$DryRun, [Parameter(ValueFromRemainingArguments = $true)]$Rest)
$pipe = $env:WORKBENCH_HOOK_PIPE
if ((-not $pipe -and -not $DryRun) -or -not $Event) { exit 0 }
try {
    $message = @{ token = $env:WORKBENCH_HOOK_TOKEN; pane = $env:WORKBENCH_PANE; event = $Event }
    # prompt.ps1이 에이전트 실행마다 정한 실행 ID. 같은 터미널에서 이어 실행한 CLI를 서로 구별한다.
    if ($env:HERMIT_RUN_ID) { $message.run = $env:HERMIT_RUN_ID }
    # Claude Code·agy hook은 stdin으로 JSON(Claude: session_id, notification_type, message / agy: conversationId)을 준다. 닫히지 않는 stdin에 막히지 않게 500ms까지만 읽는다.
    # (5.1의 Console.In.ReadToEndAsync는 동기로 돌아 막히므로, 스트림의 ReadAsync를 기한을 두고 기다린다.)
    if (($Event -like 'claude-*' -or $Event -like 'agy-*') -and [Console]::IsInputRedirected) {
        try {
            $stdin = [Console]::OpenStandardInput()
            $buffer = New-Object byte[] 65536
            $total = 0
            $deadline = [DateTime]::UtcNow.AddMilliseconds(500)
            while ($total -lt $buffer.Length) {
                $left = [int]($deadline - [DateTime]::UtcNow).TotalMilliseconds
                if ($left -le 0) { break }
                $read = $stdin.ReadAsync($buffer, $total, $buffer.Length - $total)
                if (-not $read.Wait($left) -or $read.Result -le 0) { break }
                $total += $read.Result
            }
            if ($total -gt 0) {
                $raw = [Text.Encoding]::UTF8.GetString($buffer, 0, $total)
                # 대화 ID는 이어 열 때 쓴다. 요청 글이 길어 JSON이 잘려도 읽도록 키로 찾는다(글 안의 따옴표는 \"라서 걸리지 않는다).
                $idKey = if ($Event -like 'agy-*') { 'conversationId' } else { 'session_id' }
                if ($raw -match ('"' + $idKey + '"\s*:\s*"([0-9A-Fa-f-]{36})"')) { $message.session = $Matches[1] }
                $payload = if ($Event -like 'claude-*') { $raw | ConvertFrom-Json } else { $null }
                if ($Event -eq 'claude-notification') {
                    # 알림 종류 판정: notification_type 우선, 없는 옛 버전은 message 문구로 판정한다.
                    $ntype = if ($null -ne $payload.notification_type) { ([string]$payload.notification_type).Trim() } else { '' }
                    $nmsg = if ($null -ne $payload.message) { ([string]$payload.message).Trim() } else { '' }
                    if ($ntype) {
                        if ($ntype -eq 'permission_prompt') { $message.kind = 'permission' }
                        elseif ($ntype -eq 'idle_prompt') { $message.kind = 'idle' }
                        else { $message.kind = 'other' }
                    } else {
                        if ($nmsg -match 'permission') { $message.kind = 'permission' }
                        elseif ($nmsg -match 'waiting for your input') { $message.kind = 'idle' }
                        else { $message.kind = 'unknown' }
                    }
                    if ($nmsg) {
                        $detail = ($nmsg -replace '[\r\n\t]+', ' ').Trim()
                        if ($detail.Length -gt 120) { $detail = $detail.Substring(0, 120) }
                        if ($detail) { $message.detail = $detail }
                    }
                }
            }
        } catch { }
    }
    # Codex notify는 마지막 인자로 JSON을 준다. 그 안의 thread-id를 함께 보내 작업이 나중에 codex resume으로 이어 열게 한다.
    if ($Event -eq 'codex-turn' -and $Rest) {
        $turn = try { $Rest[-1] | ConvertFrom-Json } catch { $null }
        if ($turn) {
            # Codex는 새 대화의 제목을 짓는 보조 대화가 끝날 때도 notify를 부른다. 사용자의 턴이 끝난 것이 아니다.
            if (([string]$turn.'last-assistant-message') -match '^\s*\{\s*"title"\s*:' -and ([string]@($turn.'input-messages')[0]) -match '\n(User prompt|Recent conversation messages):\n') { exit 0 }
            if ($turn.'thread-id') { $message.session = [string]$turn.'thread-id' }
        }
    }
    if ($DryRun) {
        [Console]::OutputEncoding = [Text.Encoding]::UTF8
        [Console]::WriteLine(($message | ConvertTo-Json -Compress))
        exit 0
    }
    $client = New-Object System.IO.Pipes.NamedPipeClientStream('.', $pipe, [System.IO.Pipes.PipeDirection]::Out)
    $client.Connect(1500)
    $writer = New-Object System.IO.StreamWriter($client)
    $writer.WriteLine(($message | ConvertTo-Json -Compress))
    $writer.Flush()
    $client.Dispose()
} catch { }
exit 0
