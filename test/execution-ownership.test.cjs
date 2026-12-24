// G3 '서비스 분리 가능 여부': 메인 프로세스에서 프로세스를 만드는 모든 지점을 찾아, 오래 사는 실행(터미널·에이전트 채팅·
// 독립 작업·외부 공급자)은 execution-runtime의 소유권(lease)을 거치고, 나머지는 끝이 정해진 보조 명령이거나
// 의도적으로 Hermit 밖에 두는 프로세스인지 확인한다. 새 생성 지점이 생기면 이 표에 분류를 추가해야 시험이 통과한다.
// 실행기가 이 소유권 하나로만 제어되므로(입력·크기·중단·취소는 lease 제어, 화면은 구독) 실행 소유자를 다른 프로세스로
// 옮길 수 있다. 실제 이전(T22)과 그 검증은 이 시험의 범위가 아니다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const sources = ['main.cjs', ...fs.readdirSync(path.join(root, 'main')).filter(name => name.endsWith('.cjs')).map(name => 'main/' + name)];
const creator = /\b(?:pty\.spawn|spawn|execFile|fork|exec)\s*\(/g;

// 파일별 분류. owned: 같은 파일에서 runtime.reserve(kind)로 소유권을 잡는다. bounded: 시간 제한이 있는 일회성 보조 명령.
// external: Hermit이 소유하지 않는 바깥 앱. coordinator: 소유권을 가진 작업자를 띄우는 진입점(작업자 쪽이 owned).
const classes = {
  'main.cjs': { kind: 'owned', lease: 'pty' },
  'main/chat-runner.cjs': { kind: 'owned', lease: 'chat' },
  'main/background.cjs': { kind: 'owned', lease: 'job' },
  'main/provider-adapter.cjs': { kind: 'owned', lease: 'provider' },
  'main/remote-exec.cjs': { kind: 'bounded', reason: 'ssh 호출(시간 제한)과 원격 사건 구독(같은 실행 ID로 다시 붙는 읽기 흐름). 원격 실행의 소유는 원격 실행기 감독자' },
  'main/hermit-remote-runner.cjs': { kind: 'external', reason: '원격 PC에서 도는 실행기(감독자·명령을 원격에서 띄움). 로컬에서는 시험용 로컬 전송만 부름' },
  'main/provider-transports.cjs': { kind: 'coordinator', reason: '외부 CLI 공급자 프로세스(셸 없이). 소유권은 provider-adapter.cjs가 provider로 잡고 취소는 프로세스 트리를 끝낸다' },
  'main/job-service.cjs': { kind: 'coordinator', reason: '승인 조정자 프로세스. 작업 실행은 background.cjs 작업자가 job 소유권으로 한다' },
  'main/editors.cjs': { kind: 'external', reason: '외부 편집기를 detached로 연다. 종료·입력을 Hermit이 다루지 않는다' },
  'main/mcp-register.cjs': { kind: 'bounded', reason: '설정 버튼을 누를 때만 where.exe·claude/codex mcp add·remove(timeout)' },
  'main/local-api.cjs': { kind: 'external', reason: 'hermit focus -Open이 Hermit 창을 detached로 띄운다(CLI 쪽 코드, 창 안에서는 부르지 않음)' },
  'main/agent-diagnose.cjs': { kind: 'bounded', reason: 'CLI 도움말·버전 조회(timeout)' },
  'main/agy-limits.cjs': { kind: 'bounded', reason: '한도 조회' },
  'main/knowledge.cjs': { kind: 'bounded', reason: '참고 자료 폴더의 마지막 커밋 조회(timeout)' },
  'main/files.cjs': { kind: 'bounded', reason: 'git check-ignore·rg 검색(중단 가능, 결과 수 제한)' },
  'main/git-activity.cjs': { kind: 'bounded', reason: 'git 조회(timeout)' },
  'main/git-identity.cjs': { kind: 'bounded', reason: 'git 조회(timeout)' },
  'main/git-worktrees.cjs': { kind: 'bounded', reason: 'git worktree 조회·변경' },
  'main/handoff-context.cjs': { kind: 'bounded', reason: '인계 맥락용 git 조회' },
  'main/shells.cjs': { kind: 'bounded', reason: '셸 탐지(timeout)' },
  'main/worktree-hooks.cjs': { kind: 'bounded', reason: '작업 트리 훅' },
  'main/worktree-setup.cjs': { kind: 'bounded', reason: '무시 파일 복사용 git ls-files' }
};

function strip(code) {
  // 주석 안의 'spawn(' 같은 낱말은 생성 지점이 아니다.
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

test('메인 프로세스의 모든 프로세스 생성 지점이 분류돼 있다', () => {
  const found = [];
  for (const file of sources) {
    const code = strip(fs.readFileSync(path.join(root, file), 'utf8'));
    if (!/require\(['"](?:node:)?child_process['"]\)|require\(['"]node-pty['"]\)/.test(code)) continue;
    if ([...code.matchAll(creator)].length) found.push(file);
  }
  const unclassified = found.filter(file => !classes[file]);
  assert.deepEqual(unclassified, [], '새 생성 지점은 소유권(runtime.reserve) 또는 분류 사유가 필요하다');
  assert.ok(found.length >= 10, '탐색이 동작한다: ' + found.length);
});

test('오래 사는 실행은 모두 execution-runtime 소유권을 거친다', () => {
  for (const [file, info] of Object.entries(classes)) {
    if (info.kind !== 'owned') continue;
    const code = strip(fs.readFileSync(path.join(root, file), 'utf8'));
    assert.match(code, new RegExp(`\\.reserve\\(\\s*['"]${info.lease}['"]`), file + ' reserve(' + info.lease + ')');
  }
  // 렌더러(화면)는 프로세스를 만들지 않는다: preload가 child_process·node-pty를 노출하지 않는다.
  const preload = fs.readFileSync(path.join(root, 'preload.cjs'), 'utf8');
  assert.doesNotMatch(preload, /child_process|node-pty/);
});

test('소유권 하나로 제어·관찰이 끝난다: 제어는 소유자만, 구독자는 여러 개, 종료 확인 전 재사용 없음', () => {
  const { createRuntime } = require('../main/execution-runtime.cjs');
  for (const kind of ['pty', 'chat', 'job', 'provider']) {
    const runtime = createRuntime(), seen = [[], []], calls = [];
    const off = seen.map(list => runtime.subscribe(entry => list.push(entry.state)));
    const lease = runtime.reserve(kind, 'unit');
    lease.start(7, { interrupt: () => calls.push('interrupt'), cancel: () => { lease.beginStop(); calls.push('cancel'); } });
    const entry = runtime.inspect().executions.find(e => e.kind === kind && e.id === 'unit');
    assert.ok(entry && entry.generation !== undefined, kind + ' inspect');
    runtime.command({ ...entry, op: 'interrupt' });
    off[0]();
    lease.dispose();
    assert.throws(() => runtime.reserve(kind, 'unit'), kind + ' 종료 확인 전 재사용 거절');
    lease.finish('cancelled');
    assert.deepEqual(calls, ['interrupt', 'cancel'], kind);
    assert.ok(seen[1].includes('cancelled') && !seen[0].includes('cancelled'), kind + ' 구독 해제 뒤에도 다른 구독자는 끝까지 관측');
  }
});
