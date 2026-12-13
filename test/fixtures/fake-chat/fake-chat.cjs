// 스모크용 가짜 Claude 채팅 CLI(네트워크·비용 없음): stream-json 줄을 천천히 낸다. 실행 서비스 재연결 시험(tg6)이 쓴다.
// 조각 수·간격은 FAKE_CHAT_PARTS·FAKE_CHAT_MS(기본 10개·600ms). T25 동등성 시험: FAKE_CHAT_COST(결과 비용),
// FAKE_CHAT_TOOL=1(도구 사용·결과 사건), FAKE_CHAT_FAIL=코드(끝 표시 없이 stderr와 함께 종료), FAKE_CHAT_NODONE=1(정상 종료지만 끝 표시 없음).
const args = process.argv.slice(2);
if (args.includes('--version') || args.includes('-v')) { console.log('9.9.9 (fake-chat)'); process.exit(0); }
const parts = Number(process.env.FAKE_CHAT_PARTS) || 10;
const ms = Number(process.env.FAKE_CHAT_MS) || 600;
const session = '11111111-2222-4333-8444-555555555555';
process.stdin.resume();
process.stdin.on('data', () => {});
const line = value => process.stdout.write(JSON.stringify(value) + '\n');
line({ type: 'system', subtype: 'init', session_id: session });
let i = 0;
const timer = setInterval(() => {
  i++;
  line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'part-' + i + ' ' } } });
  if (i === 1 && process.env.FAKE_CHAT_TOOL === '1') {
    line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tool-1', name: 'Read', input: { file_path: 'a.txt' } }] } });
    line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'file text' }] } });
  }
  if (i >= parts) {
    clearInterval(timer);
    if (process.env.FAKE_CHAT_FAIL) { process.stderr.write('fake failure\n'); process.exit(Number(process.env.FAKE_CHAT_FAIL)); }
    if (process.env.FAKE_CHAT_NODONE !== '1') line({ type: 'result', subtype: 'success', session_id: session, result: '',
      ...(process.env.FAKE_CHAT_COST ? { total_cost_usd: Number(process.env.FAKE_CHAT_COST), duration_ms: 42 } : {}) });
    process.exit(0);
  }
}, ms);
