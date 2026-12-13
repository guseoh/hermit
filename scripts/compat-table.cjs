#!/usr/bin/env node
// G5 호환성 표(설계 6단계 §6, H5): 손으로 쓴 주장이 아니라 지금 이 PC에서 돌린 점검 결과로 표를 만든다.
//   node scripts/compat-table.cjs            표를 출력
//   node scripts/compat-table.cjs --write    docs/design/hermit-acceptance.md의 표 자리(compat:start~end)를 바꿈
//   --ssh <별칭>:<원격 작업 폴더>             실제 SSH 원격 실행기 행도 점검(셸 명령 echo만, 유료 호출 없음)
// 공급자·원격은 모의(모의 CLI·모의 API 서버·ssh 대신 로컬 node 전송)로 실제 실행해 보고, 실제 외부 API는 넣지 않는다(사람 확인).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const repo = path.join(__dirname, '..');
const { createProviderHost } = require('../main/provider-host.cjs');
const { createProviderRegistry, BUILTIN } = require('../main/provider-adapter.cjs');
const { createRuntime } = require('../main/execution-runtime.cjs');
const { createRemoteExec, localTransport, sshTransport } = require('../main/remote-exec.cjs');
const { startMockApi } = require('../test/fixtures/fake-provider/openai-server.cjs');

const args = process.argv.slice(2);
const sshArg = args.includes('--ssh') ? args[args.indexOf('--ssh') + 1] : null;
const tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-compat-' + p + '-'));
const mark = v => v === true ? '○' : v === false ? '×' : v;
const fakeSecrets = { available: () => true, encrypt: t => Buffer.from('E' + t), decrypt: b => String(b).slice(1) };
const waitFor = async (fn, ms = 60000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('시간 초과'); await new Promise(r => setTimeout(r, 50)); } };

// CLI 명령·로컬 API·MCP 도구: 같은 local-api 함수를 부른다(MCP=CLI 동등성 시험). 권한은 control 항목.
// 근거: execution-cli·local-api·mcp-server 단위 시험, 스모크 tg8(개발 빌드 electron RunAsNode로 hermit-cli 실제 실행).
const SURFACES = [
  ['hermit runs · executions() · hermit_runs', '읽기', '○', '-', '-', '-', '-', 'read(늘 허용)'],
  ['hermit run output/result/wait · output()/result()/wait() · hermit_output/wait', '읽기', '○', '-', '-', '-', '○ after로 이어 읽기', 'read'],
  ['hermit events · events() · hermit_events', '읽기', '○', '-', '-', '-', '○ after 순번', 'read'],
  ['hermit run start · start() · hermit_start', '실행', '-', '○', '-', '-', '-', 'start(기본 꺼짐)'],
  ['hermit run input · input() · hermit_input', '제어', '-', '-', '○', '-', '-', 'input(+에이전트 터미널은 agentPanes)'],
  ['hermit run cancel · cancel() · hermit_cancel', '제어', '-', '-', '○', '-', '-', 'input'],
  ['hermit pipeline·dag (창 켜져 있을 때)', '제어', '○', '○', '○', '-', '-', 'pipelines(기본 꺼짐)'],
  ['hermit token create(범위 토큰)', '권한', '-', '-', '-', '-', '-', '토큰 범위 ⊂ control'],
  ['hermit-cli mcp(stdio, 도구 9개)', '전체', '○', '○', '○', '-', '-', 'mcp(기본 꺼짐) + 위 항목']
];

async function providerRows() {
  const root = tmp('prov');
  const providers = createProviderRegistry(createRuntime());
  const host = createProviderHost({ root, secrets: fakeSecrets, providers });
  const fixture = path.join(repo, 'test', 'fixtures', 'fake-provider', 'ndjson-cli.cjs');
  const server = await startMockApi();
  const rows = [];
  try {
    for (const [name, kind] of Object.entries(BUILTIN)) {
      const c = kind.capabilities;
      rows.push([`${kind.label}(내장)`, c.stream ? '채팅' : '없음', mark(c.stream), mark(c.stream), mark(c.cancel), c.stream ? kind.notes?.approval ?? '×' : '×', mark(c.resume),
        name === 'agy' ? kind.reason : '선언 + 가짜 채팅 CLI 동등성 6건(어댑터 경로 = 예전 경로)', name === 'agy' ? '선언' : '모의(가짜 CLI), 실제 CLI는 평소 채팅에서 씀']);
    }
    const cases = [
      ['모의 외부 CLI(hermit-ndjson-v1)', { kind: 'cli', name: 'mock-cli', command: process.execPath, args: [fixture, 'tool'], capabilities: { cancel: true, usage: true, approval: true, tools: true } }],
      ['모의 API(openai-compatible)', { kind: 'api', name: 'mock-api', endpoint: server.url, model: 'mock-model' }, 'k']
    ];
    for (const [label, input, secret] of cases) {
      const saved = host.save(input, secret ? { secret } : {});
      if (saved.error) throw new Error(label + ': ' + saved.error);
      const spec = host.store.get(input.name);
      const r = await host.check(input.name, { timeoutMs: 30000 });
      const c = spec.capabilities;
      const tool = c.approval && r.seen?.tool > 0 ? '○ 승인 카드(60초 뒤 거절)' : c.approval ? '선언(도구 사건 없음)' : '×';
      rows.push([label, '채팅', mark(r.ok && c.stream), mark(r.ok), mark(c.cancel), tool, mark(c.resume), r.items.map(i => (i.ok ? '' : '✗ ') + i.text).join(' · '), '모의(실제 실행)']);
    }
    // 실제 외부 API·외부 CLI: 사용자 승인 뒤(결정 3). 지금은 행만.
    rows.push(['실제 외부 API(openai-compatible)', '채팅', '?', '?', '?', '×', '×', '사람 확인 대기(유료·키 필요, 로컬 서버면 비용 0)', '실제 미확인']);
  } finally { await server.close(); }
  return rows;
}

function gitRepo() {
  const ws = tmp('ws');
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: ws, stdio: 'ignore' });
  git('init', '-q'); fs.writeFileSync(path.join(ws, 'README.md'), 'x\n'); git('add', '-A'); git('commit', '-q', '-m', 'init');
  return ws;
}

// 원격 실행기: 등록 → 설치·확인 → 시작 → 사건 구독(끊김 → 같은 ID로 재연결) → 끝 → 결과 패치 → 두 번째 시작 → 취소.
async function remoteRow(label, transport, alias, workspace, { cwd, real }) {
  const root = tmp('remote');
  const control = { allowed: key => key === 'remote' };
  const events = [];
  const remote = createRemoteExec({ root, transport, control, allowLocalPaths: !real, onEvent: e => events.push(e) });
  const notes = [], ids = [];
  const ok = { read: false, run: false, control: false, resume: false };
  try {
    remote.saveHost({ alias, workspace });
    await remote.install(alias);
    const check = await remote.check(alias);
    if (check.problems.length) throw new Error(check.problems.join(' / '));
    notes.push(`Node ${check.node} · 실행기 ${check.runner.version} 해시 일치`);
    const agent = real ? 'shell' : 'fake';
    const command = real ? 'for i in 1 2 3 4 5 6 7 8 9 10; do echo line-$i; sleep 0.3; done; echo made > hermit-compat.txt' : 'slow';
    const p = await remote.prepare({ alias, cwd, agent, prompt: command });
    if (p.problems.length) throw new Error(p.problems.join(' / '));
    await remote.start(p.scope);
    ids.push(p.scope.id);
    ok.run = true;
    remote.follow(alias, p.scope.id, { reconnectMs: [200, 500] });
    await waitFor(() => events.some(e => e.id === p.scope.id && e.type === 'output'));
    ok.read = true;
    if (transport.dropStreams) {
      transport.dropStreams();
      await waitFor(() => events.some(e => e.id === p.scope.id && e.type === 'status' && e.state === 'disconnected'));
    }
    const end = await waitFor(() => events.find(e => e.id === p.scope.id && e.type === 'end'), 120000);
    const seqs = events.filter(e => e.id === p.scope.id && Number.isSafeInteger(e.seq)).map(e => e.seq);
    ok.resume = end.state === 'exited' && new Set(seqs).size === seqs.length;
    notes.push(`끊김 뒤 재연결: ${ok.resume ? '중복 0' : '실패(' + end.state + ')'}`);
    const d = await remote.diff(alias, p.scope.id);
    notes.push(`결과 패치 ${d.files.length}개 파일`);
    const p2 = await remote.prepare({ alias, cwd, agent, prompt: real ? 'sleep 60' : 'slow second' });
    await remote.start(p2.scope);
    ids.push(p2.scope.id);
    await new Promise(r => setTimeout(r, 1500));
    const c = await remote.cancel(alias, p2.scope.id);
    ok.control = c.state === 'cancelled';
    notes.push(`취소: ${c.state}`);
    await remote.cleanup(alias, p.scope.id).catch(() => {});
    await remote.cleanup(alias, p2.scope.id).catch(() => {});
  } catch (error) { notes.push('✗ ' + error.message); }
  finally { for (const id of ids) remote.unfollow(id); }
  return [label, '원격 실행', mark(ok.read), mark(ok.run), mark(ok.control), '× 비대화형(승인 없음)', ok.resume ? '○ 같은 ID 재연결' : '×', notes.join(' · '), real ? '실제' : '모의(ssh 대신 로컬 node)'];
}

function table(head, rows) {
  const esc = v => String(v).replace(/\|/g, '\\|');
  return [`|${head.join('|')}|`, `|${head.map(() => '---').join('|')}|`, ...rows.map(r => `|${r.map(esc).join('|')}|`)].join('\n');
}

(async () => {
  const at = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const prov = await providerRows();
  const remoteRows = [];
  {
    const ws = gitRepo();
    const home = tmp('home');
    remoteRows.push(await remoteRow('모의 원격 실행기', localTransport({ home, fakeAgent: path.join(repo, 'test', 'fixtures', 'fake-remote', 'agent.cjs') }), 'mock', ws, { cwd: ws, real: false }));
  }
  if (sshArg) {
    const at2 = sshArg.indexOf(':');
    const alias = sshArg.slice(0, at2), workspace = sshArg.slice(at2 + 1);
    const cwd = args.includes('--cwd') ? args[args.indexOf('--cwd') + 1] : null;
    if (!cwd) throw new Error('--ssh에는 같은 커밋의 로컬 체크아웃 --cwd <폴더>가 필요합니다.');
    remoteRows.push(await remoteRow(`실제 SSH(${alias})`, sshTransport({}), alias, workspace, { cwd, real: true }));
  } else remoteRows.push(['실제 SSH 원격 실행기(WSL Ubuntu)', '원격 실행', '?', '?', '?', '×', '?', '사람 확인 대기(WSL에 openssh-server·nodejs 설치 필요)', '실제 미확인']);
  const md = [
    `<!-- compat:start — node scripts/compat-table.cjs --write 가 만든다(${at}). 손으로 고치지 않는다. -->`,
    '',
    '**CLI 명령 · 로컬 API · MCP 도구** (같은 local-api 함수, 근거: 단위 시험·MCP=CLI 동등성·스모크 tg8 — 개발 빌드 electron RunAsNode로 실제 실행, 설치본 경로는 사람 확인)',
    '',
    table(['대상', '종류', '읽기', '실행', '제어', '승인', '재개', '권한(control)'], SURFACES),
    '',
    '**공급자** (점검 키트 host.check 결과, 실제 실행)',
    '',
    table(['대상', '종류', '읽기(흐름)', '실행', '제어(취소)', '승인', '재개', '점검 결과', '실제/모의'], prov),
    '',
    '**원격 실행기** (등록 → 설치·해시 확인 → 시작 → 구독·끊김·재연결 → 결과 패치 → 취소)',
    '',
    table(['대상', '종류', '읽기(구독)', '실행', '제어(취소)', '승인', '재개', '점검 결과', '실제/모의'], remoteRows),
    '',
    '<!-- compat:end -->'
  ].join('\n');
  if (args.includes('--write')) {
    const file = path.join(repo, 'docs', 'design', 'hermit-acceptance.md');
    const text = fs.readFileSync(file, 'utf8');
    const start = text.indexOf('<!-- compat:start'), end = text.indexOf('<!-- compat:end -->');
    if (start < 0 || end < 0) throw new Error('hermit-acceptance.md에 compat:start~end 자리가 없습니다.');
    fs.writeFileSync(file, text.slice(0, start) + md + text.slice(end + '<!-- compat:end -->'.length));
    console.log('갱신함: docs/design/hermit-acceptance.md');
  } else console.log(md);
  process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
