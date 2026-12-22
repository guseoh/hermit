// 재분석 V2 Phase 5(선택 확장): CLI 진단(main/agent-diagnose.cjs), 리뷰 산출물 보존(main/artifacts.cjs·renderer/views/artifacts.mjs),
// 프리셋 공유 묶음(renderer/core/preset-bundle.mjs), 에이전트 간 메시지(renderer/agents/messages.mjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = (...parts) => import(pathToFileURL(path.join(__dirname, '..', 'renderer', ...parts)).href);
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-p5-'));

test('CLI 진단: 설치 안 됨·경로 오류·훅 미연결·훅 미수신·로그인 필요·정상을 가린다', async () => {
  const { diagnose, verdict, sourceOf, codexAuth } = require('../main/agent-diagnose.cjs');
  assert.equal(verdict({ installed: false }).state, 'missing');
  assert.equal(verdict({ installed: true, profileErrors: ['내 Codex: C:\\x\\codex.exe 없음'] }).state, 'path', '프로필 경로 오류가 먼저');
  assert.equal(verdict({ installed: true, hook: { connected: false } }).state, 'hook');
  assert.equal(verdict({ installed: true, hook: { connected: true, runs: 1, received: 0 } }).state, 'ok', '한 번 돌린 것은 아직 끝나지 않았을 수 있다');
  assert.equal(verdict({ installed: true, hook: { connected: true, runs: 2, received: 0 } }).state, 'silent');
  assert.equal(verdict({ installed: true, hook: { connected: true, runs: 2, received: 3 }, auth: { ok: false, detail: 'x' } }).state, 'auth');
  assert.equal(sourceOf('C:\\tools\\bin\\codex.exe', { env: { PATH: 'C:\\tools\\bin;C:\\Windows' } }), 'PATH');
  assert.equal(sourceOf('C:\\Users\\me\\.local\\bin\\claude.exe', { env: { PATH: 'C:\\Windows' } }), '알려진 설치 위치(PATH 밖)');
  assert.equal(codexAuth({ home: 'C:\\h', env: {}, exists: file => file === path.join('C:\\h', '.codex', 'auth.json') }).ok, true);
  assert.deepEqual(codexAuth({ home: 'C:\\h', env: { OPENAI_API_KEY: 'k' }, exists: () => false }), { ok: true, detail: 'API 키 환경 변수' });
  assert.equal(codexAuth({ home: 'C:\\h', env: {}, exists: () => false }).ok, false);

  const dir = temp();
  const good = path.join(dir, 'codex-alt.exe');
  fs.writeFileSync(good, '');
  const probe = async (shell, tool, cwd, file) => {
    if (file) return file === good ? { file, version: 'codex 9.9' } : null;
    return tool === 'agy' ? null : { file: path.join(dir, tool + '.exe'), version: tool + ' 1.0' };
  };
  const report = await diagnose({
    probe, shellExe: 'powershell.exe', home: dir, env: { PATH: dir },
    profiles: [{ name: '없는 Claude', launcher: 'claude', executable: path.join(dir, 'missing.exe') }, { name: '다른 Codex', launcher: 'codex', executable: good }],
    activity: { codex: { runs: 3, hooks: 0 } }, claudeAuthStatus: async () => true, agyHooksStatus: () => ({ installed: false })
  });
  const byId = Object.fromEntries(report.rows.map(row => [row.id, row]));
  assert.deepEqual(byId.claude.verdict.state, 'path');
  assert.match(byId.claude.verdict.detail, /없는 Claude: .*missing\.exe 없음/);
  assert.equal(byId.claude.auth.ok, true);
  assert.equal(byId.claude.source, 'PATH');
  assert.equal(byId.codex.verdict.state, 'silent', '세 번 돌렸는데 알림 0번');
  assert.deepEqual(byId.codex.profiles.map(item => [item.name, item.version, item.ok]), [['다른 Codex', 'codex 9.9', true]]);
  assert.equal(byId.agy.verdict.state, 'missing');
  assert.match(byId.codex.methods.resume, /codex resume/);
  const noPipe = await diagnose({ probe, shellExe: 'x', home: dir, env: { PATH: dir }, hookServer: false, claudeAuthStatus: async () => true });
  assert.equal(noPipe.rows.find(row => row.id === 'claude').verdict.state, 'hook', '상태 알림 파이프가 없으면 훅 미연결');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('리뷰 산출물: 검증 로그·캡처 저장, 첨부 폴더 밖 파일 거절, 기간·작업당·전체 개수·용량 한도로 오래된 것부터 지움', async () => {
  const { createArtifactStore, planPrune } = require('../main/artifacts.cjs');
  const day = 86400000;
  const list = [
    { id: 'a', taskId: 'T1', at: 1, bytes: 10 }, { id: 'b', taskId: 'T1', at: 2, bytes: 10 }, { id: 'c', taskId: 'T1', at: 3, bytes: 10 },
    { id: 'd', taskId: 'T2', at: 4, bytes: 50 }, { id: 'old', taskId: 'T3', at: -40 * day, bytes: 1 }
  ];
  const limits = { maxBytes: 1000, maxAgeMs: 30 * day, maxEntries: 100, perTask: 2, maxText: 100, maxImage: 100 };
  assert.deepEqual(planPrune(list, limits, 10).sort(), ['a', 'old'], '기간 지남, 작업당 2개 넘음');
  assert.deepEqual(planPrune(list, { ...limits, perTask: 9, maxAgeMs: Infinity, maxEntries: 3 }, 10).sort(), ['a', 'old'], '전체 개수는 가장 오래된 것부터');
  assert.deepEqual(planPrune(list, { ...limits, perTask: 9, maxAgeMs: Infinity, maxBytes: 70 }, 10).sort(), ['a', 'old'], '용량은 오래된 것부터 맞을 때까지');

  const dir = temp();
  const attachments = path.join(dir, 'attachments');
  fs.mkdirSync(attachments);
  const png = path.join(attachments, 'shot.png');
  fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const outside = path.join(dir, 'outside.png');
  fs.writeFileSync(outside, 'x');
  let clock = 1000;
  const store = createArtifactStore({ directory: path.join(dir, 'artifacts'), attachments, now: () => clock, limits: { ...limits, perTask: 2, maxText: 20 } });
  const tree = 'a'.repeat(40);
  const log = store.add({ taskId: 'T1', kind: 'verify', label: 'npm test', result: '실패', tree, text: 'x'.repeat(50) });
  assert.equal(log.bytes, 20, '로그는 한도까지만');
  clock++;
  const shot = store.add({ taskId: 'T1', kind: 'capture', label: 'http://localhost:5173', tree: 'b'.repeat(40), source: png });
  assert.throws(() => store.add({ taskId: 'T1', kind: 'capture', source: outside }), /첨부 폴더/);
  assert.throws(() => store.add({ taskId: '../x', kind: 'verify', text: '' }), /작업 ID/);
  assert.match(store.read(shot.id).dataUrl, /^data:image\/png;base64,/);
  assert.equal(store.read(log.id).text, 'x'.repeat(20));
  clock++;
  store.add({ taskId: 'T1', kind: 'verify', label: 'again', text: 'ok' });
  const listed = store.list('T1');
  assert.deepEqual(listed.entries.map(entry => entry.label), ['again', 'http://localhost:5173'], '작업당 2개, 가장 오래된 로그가 지워짐');
  assert.equal(fs.existsSync(path.join(dir, 'artifacts', log.id + '.log')), false, '지운 항목의 파일도 지운다');
  assert.equal(store.remove(shot.id), true);
  assert.throws(() => store.read(shot.id), /찾지 못했습니다/);
  // 다시 열어도(새 저장소) 색인이 남아 있다.
  const reopened = createArtifactStore({ directory: path.join(dir, 'artifacts'), attachments, now: () => clock, limits });
  assert.deepEqual(reopened.list('T1').entries.map(entry => entry.label), ['again']);

  const { groupByState, previousCapture, formatBytes } = await load('views', 'artifacts.mjs');
  const entries = [
    { id: '3', kind: 'capture', tree: 'B', at: 30 }, { id: '2', kind: 'verify', tree: 'B', at: 20 },
    { id: '1', kind: 'capture', tree: 'A', at: 10 }, { id: '0', kind: 'capture', tree: 'A', at: 5 }
  ];
  assert.deepEqual(groupByState(entries).map(group => [group.tree, group.entries.length]), [['B', 2], ['A', 2]]);
  assert.equal(previousCapture(entries, entries[0]).id, '1', '앞 코드 상태의 가장 최근 캡처가 수정 전');
  assert.equal(previousCapture(entries, entries[3]), null);
  assert.equal(formatBytes(1536), '1.5KB');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('프리셋 공유: 환경 변수를 뺀 묶음, 형식 검사, 같은 ID·폴더는 바꾸고 나머지는 더함', async () => {
  const { buildBundle, parseBundle, mergeBundle, describeCounts, normalizeLayoutTree } = await load('core', 'preset-bundle.mjs');
  const sources = {
    pipelines: { presets: [{ id: 'user-review', name: '리뷰', steps: [{ kind: 'agent', title: '리뷰', provider: 'claude', instruction: '봐 줘' }] }], roles: [] },
    layouts: { 'c:\\work': { cwd: 'C:\\work', tree: { first: { cwd: 'C:\\work', launcher: 'shell' }, last: { cwd: 'C:\\work', launcher: 'claude' }, axis: 'horizontal', ratio: 50 } } },
    profiles: [{ id: 'custom-nu', name: 'Nu', launcher: 'custom', executable: 'C:\\nu\\nu.exe', env: { TOKEN: 'secret', HOME2: 'x' } }]
  };
  const bundle = buildBundle(sources, { now: 0 });
  assert.equal(bundle.format, 'hermit-presets');
  assert.equal(bundle.envRemoved, 2);
  assert.equal(JSON.stringify(bundle).includes('secret'), false, '환경 변수 값은 묶음에 없다');
  assert.equal(Object.keys(bundle.layouts).length, 1);
  assert.equal(buildBundle(sources, { include: { layouts: true } }).pipelines, undefined, '고른 것만 담는다');
  assert.throws(() => parseBundle('{'), /JSON/);
  assert.throws(() => parseBundle('{"format":"other"}'), /프리셋 묶음이 아닙니다/);
  assert.throws(() => parseBundle('{"format":"hermit-presets","version":2}'), /버전/);
  assert.equal(normalizeLayoutTree({ cwd: 'relative\\path' }), null, '배치 폴더는 절대 경로만');
  assert.equal(normalizeLayoutTree({ first: { cwd: 'C:\\a' }, last: { cwd: '../x' } }).cwd, 'C:\\a', '잘못된 잎은 빼고 남은 것으로');

  const parsed = parseBundle(JSON.stringify(bundle));
  const current = {
    pipelines: { presets: [{ id: 'user-review', name: '옛 리뷰', steps: [{ kind: 'agent', title: 'x', provider: 'codex' }] }, { id: 'user-mine', name: '내 것', steps: [{ kind: 'agent', title: 'y' }] }] },
    layouts: {}, profiles: [{ id: 'custom-pwsh', name: 'pwsh', launcher: 'pwsh' }]
  };
  const { next, counts, executables } = mergeBundle(current, parsed);
  assert.deepEqual(counts.presets, { added: 0, replaced: 1 });
  assert.deepEqual(counts.layouts, { added: 1, replaced: 0 });
  assert.deepEqual(counts.profiles, { added: 1, replaced: 0 });
  assert.deepEqual(next.pipelines.presets.map(item => item.name), ['리뷰', '내 것'], '같은 ID는 가져온 것으로, 내 것은 남김');
  assert.deepEqual(next.profiles.map(item => item.id), ['custom-pwsh', 'custom-nu']);
  assert.deepEqual(executables, ['Nu: C:\\nu\\nu.exe'], '가져오는 실행 파일을 보여 준다');
  assert.deepEqual(describeCounts(counts), ['파이프라인 프리셋 0개 추가 · 1개 바꿈', '터미널 배치 1개 추가', '터미널 프로필 1개 추가']);
});

test('에이전트 간 메시지: 붙여 넣는 글, 답장 글, 받은 턴이 끝난 메시지만 답장 가능', async () => {
  const { createMessage, messageText, replyText, replyable, forTask, trim } = await load('agents', 'messages.mjs');
  const text = messageText('응답 형식이 바뀌었나요?', { name: 'API 작업', provider: 'Codex' }, { expectReply: true });
  assert.match(text, /^\[Hermit 메시지 · 보낸 작업: API 작업\(Codex\)\]\n응답 형식이 바뀌었나요\?/);
  assert.match(text, /마지막 답을 보낸 작업에 전달/);
  assert.doesNotMatch(messageText('알림만', {}, { expectReply: false }), /마지막 답/);
  assert.equal(replyText('네, id가 key로 바뀜', { name: 'UI 작업', provider: 'Claude Code' }, '응답 형식이 바뀌었나요?\n둘째 줄'),
    '[Hermit 답장 · UI 작업(Claude Code)]\n> 응답 형식이 바뀌었나요?\n네, id가 key로 바뀜');

  const asked = createMessage({ id: 'm1', fromTaskId: 'A', toTaskId: 'B', text: '질문', expectReply: true, deliveryId: 'd1', at: 10 });
  const fyi = createMessage({ id: 'm2', fromTaskId: 'A', toTaskId: 'B', text: '알림', expectReply: false, deliveryId: 'd2', at: 20 });
  const lost = createMessage({ id: 'm3', fromTaskId: 'C', toTaskId: 'B', text: '기록 없음', expectReply: true, deliveryId: 'gone', at: 30 });
  const deliveries = [{ id: 'd1', state: 'accepted' }, { id: 'd2', state: 'done' }];
  assert.deepEqual(replyable([asked, fyi, lost], deliveries, 'B').map(item => item.id), ['m3'], '받은 턴이 아직 안 끝난 것·답을 바라지 않은 것은 빼고, 전달 기록이 없으면 막지 않음');
  deliveries[0].state = 'done';
  assert.deepEqual(replyable([asked, fyi, lost], deliveries, 'B').map(item => item.id), ['m3', 'm1']);
  assert.deepEqual(replyable([{ ...asked, repliedAt: 99 }], deliveries, 'B'), [], '이미 답장함');
  assert.equal(createMessage({ kind: 'reply', fromTaskId: 'B', toTaskId: 'A', text: 'x', expectReply: true }).expectReply, false, '답장은 답을 바라지 않는다');
  assert.deepEqual(forTask([asked, fyi, lost], 'A').map(item => item.id), ['m2', 'm1']);
  assert.equal(trim([1, 2, 3], 2).join(), '2,3');
});

test('Codex 0.174 세션 기록: output_text 답, task_complete 마지막 답, 4KB 넘는 첫 줄의 cwd로 세션 찾기', async () => {
  const { parseCodexJsonlText, findCodexTranscript, collectHandoffContext } = require('../main/handoff-context.cjs');
  const cwd = 'C:\\work\\demo';
  const thread = '01a245f7-ca9d-7d23-a4f5-5e866fc99724';
  const lines = [
    { type: 'session_meta', payload: { id: thread, cwd, base_instructions: 'x'.repeat(9000) } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '첫 요청' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '답 하나' }] } },
    { type: 'event_msg', payload: { type: 'task_complete', last_agent_message: '답 하나' } }
  ].map(line => JSON.stringify(line)).join('\n');
  const parsed = parseCodexJsonlText('', lines, false);
  assert.equal(parsed.lastAssistantSummary, '답 하나', '같은 답이 두 번 기록돼도 한 번');
  assert.equal(parsed.initialGoal, '첫 요청');
  assert.equal(parseCodexJsonlText('', JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', last_agent_message: '끝 답' } }), false).lastAssistantSummary, '끝 답');

  const home = temp();
  const dir = path.join(home, 'sessions', '2026', '12', '05');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `rollout-2026-12-05T20-29-57-${thread}.jsonl`);
  fs.writeFileSync(file, lines + '\n');
  assert.equal(await findCodexTranscript(cwd, '', home), file, '첫 줄이 4KB를 넘어도 cwd로 찾는다');
  assert.equal(await findCodexTranscript('C:\\other', '', home), null);
  const context = await collectHandoffContext({ cwd, provider: 'codex', threadId: thread, codexHomeDir: home });
  assert.equal(context.lastAssistantSummary, '답 하나');
  fs.rmSync(home, { recursive: true, force: true });
});
