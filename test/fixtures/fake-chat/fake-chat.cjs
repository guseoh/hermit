// 스모크용 가짜 Claude 채팅 CLI(네트워크·비용 없음): stream-json 줄을 천천히 낸다. 실행 서비스 재연결 시험(tg6)이 쓴다.
// 조각 수·간격은 FAKE_CHAT_PARTS·FAKE_CHAT_MS(기본 10개·600ms).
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
  if (i >= parts) {
    clearInterval(timer);
    line({ type: 'result', subtype: 'success', session_id: session, result: '' });
    process.exit(0);
  }
}, ms);
