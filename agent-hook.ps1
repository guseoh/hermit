# 에이전트 TUI(Claude Code hooks, Codex notify)가 부르는 스크립트. 앱이 연 이름 있는 파이프로 상태를 한 줄 보낸다.
# 앱이 띄운 에이전트 터미널에만 WORKBENCH_HOOK_* 환경 변수가 있다. 없으면 아무것도 하지 않는다.
# 에이전트 쪽 진행을 막지 않도록 출력 없이 빨리 끝내고, 실패해도 0으로 끝낸다.
param([string]$Event, [Parameter(ValueFromRemainingArguments = $true)]$Rest)
$pipe = $env:WORKBENCH_HOOK_PIPE
if (-not $pipe -or -not $Event) { exit 0 }
try {
    $message = @{ token = $env:WORKBENCH_HOOK_TOKEN; pane = $env:WORKBENCH_PANE; event = $Event }
    # prompt.ps1이 에이전트 실행마다 정한 실행 ID. 같은 터미널에서 이어 실행한 CLI를 서로 구별한다.
    if ($env:HERMIT_RUN_ID) { $message.run = $env:HERMIT_RUN_ID }
    # Claude Code hook은 stdin으로 JSON(session_id 등)을 준다. 닫히지 않는 stdin에 막히지 않게 500ms까지만 읽는다.
    # (5.1의 Console.In.ReadToEndAsync는 동기로 돌아 막히므로, 스트림의 ReadAsync를 기한을 두고 기다린다.)
    if ($Event -like 'claude-*' -and [Console]::IsInputRedirected) {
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
                $session = ([Text.Encoding]::UTF8.GetString($buffer, 0, $total) | ConvertFrom-Json).session_id
                if ($session) { $message.session = [string]$session }
            }
        } catch { }
    }
    # Codex notify는 마지막 인자로 JSON을 준다. 그 안의 thread-id를 함께 보내 작업이 나중에 codex resume으로 이어 열게 한다.
    if ($Event -eq 'codex-turn' -and $Rest) {
        try { $thread = ($Rest[-1] | ConvertFrom-Json).'thread-id'; if ($thread) { $message.session = [string]$thread } } catch { }
    }
    $client = New-Object System.IO.Pipes.NamedPipeClientStream('.', $pipe, [System.IO.Pipes.PipeDirection]::Out)
    $client.Connect(1500)
    $writer = New-Object System.IO.StreamWriter($client)
    $writer.WriteLine(($message | ConvertTo-Json -Compress))
    $writer.Flush()
    $client.Dispose()
} catch { }
exit 0
