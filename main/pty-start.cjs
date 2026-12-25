// 터미널 시작(창과 실행 서비스가 함께 쓴다). node-pty 1.2부터 spawn()은 출력 워커를 기다리지 않고 바로 돌아오고, 프로세스는 그 뒤에 만든다.
// 1.1은 여기서 이벤트 루프를 세우고 기다렸고, 워커가 붙지 못하면 영원히 멈췄다.
// 그래서 돌아온 직후의 pid는 0이고, 만들지 못하면 던지지 않고 pid 없이 종료만 알린다. 여기서 프로세스가 생긴 것을 확인하고 넘긴다.
const CHECK_MS = 10;

const failure = exitCode => Object.assign(new Error(exitCode > 0 ? '프로세스를 만들지 못했습니다(Windows 오류 ' + exitCode + ').' : '터미널 출력을 받을 준비를 하지 못했습니다.'), { notStarted: true });

// 시작하지 못했으면 notStarted 오류로 거절한다(한 번 더 띄워도 둘이 되지 않는다).
async function openPty(spawn) {
  let session;
  try { session = spawn(); } catch (error) { throw Object.assign(error, { notStarted: true }); }
  const held = [];
  let sink = null, check = () => {};
  const deliver = (kind, value) => {
    if (sink) sink[kind](value); else held.push([kind, value]);
    check(kind === 'exit' ? value : null);
  };
  session.onData(text => deliver('data', text));
  session.onExit(result => deliver('exit', result ?? {}));
  if (!(session.pid > 0)) {
    let timer;
    try {
      await new Promise((resolve, reject) => {
        check = ended => { if (session.pid > 0) resolve(); else if (ended) reject(failure(ended.exitCode)); };
        timer = setInterval(check, CHECK_MS, null); // pid가 생긴 것은 따로 알려 주지 않는다. 끝없이 기다리지 않게 node-pty가 5초에 실패로 끝낸다.
      });
    } finally { clearInterval(timer); check = () => {}; }
  }
  return {
    session,
    // 시작했다는 답이 먼저 나가게 한 박자 뒤에 잇는다. 그때까지 온 출력과 종료는 순서대로 흘린다.
    listen({ data, exit }) {
      setImmediate(() => {
        sink = { data, exit };
        for (const [kind, value] of held.splice(0)) sink[kind](value);
      });
    }
  };
}

module.exports = { openPty };
