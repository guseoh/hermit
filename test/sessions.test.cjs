// 작업 세션 도우미(main/ipc/sessions.cjs): 예전 채팅의 Claude 세션 ID, Claude 대화 기록 확인, 탐색기로 열 폴더 검사.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { legacySession, claudeTranscriptExists, openableDirectory } = require('../main/ipc/sessions.cjs');

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-sessions-'));
const task = '11111111-1111-4111-8111-111111111111';
const session = '22222222-2222-4222-8222-222222222222';

test('예전 채팅 기록에서 Claude 세션 ID를 읽는다(대화 > 터미널 > 예약 순), 없거나 깨졌으면 null', async () => {
  const directory = temporary();
  assert.equal(await legacySession(directory, task), null);
  fs.writeFileSync(path.join(directory, task + '.json'), JSON.stringify({ items: [], reservedSessionId: session }));
  assert.equal(await legacySession(directory, task), session);
  fs.writeFileSync(path.join(directory, task + '.json'), JSON.stringify({ sessionId: session, tui: { sessionId: 'x' } }));
  assert.equal(await legacySession(directory, task), session);
  fs.writeFileSync(path.join(directory, task + '.json'), JSON.stringify({ sessionId: 'not-a-uuid' }));
  assert.equal(await legacySession(directory, task), null);
  fs.writeFileSync(path.join(directory, task + '.json'), '{ 깨짐');
  assert.equal(await legacySession(directory, task), null);
  await assert.rejects(legacySession(directory, '../secret'), /잘못된 작업 ID/);
});

test('Claude 대화 기록은 작업 폴더로 만든 프로젝트 폴더를 먼저, 없으면 다른 프로젝트 폴더에서 찾는다', async () => {
  const config = temporary();
  const cwd = 'C:\\work\\repo';
  assert.equal(await claudeTranscriptExists(cwd, session, config), false, 'projects 폴더가 없어도 실패하지 않는다');
  const other = path.join(config, 'projects', 'other-encoding');
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, session + '.jsonl'), '{}\n');
  assert.equal(await claudeTranscriptExists(cwd, session, config), true);
  assert.equal(await claudeTranscriptExists(cwd, '33333333-3333-4333-8333-333333333333', config), false);
  assert.equal(await claudeTranscriptExists(cwd, '../x', config), false);
  const encoded = path.join(config, 'projects', path.resolve(cwd).replace(/[^a-z0-9]/gi, '-'));
  fs.mkdirSync(encoded, { recursive: true });
  fs.writeFileSync(path.join(encoded, '44444444-4444-4444-8444-444444444444.jsonl'), '{}\n');
  assert.equal(await claudeTranscriptExists(cwd, '44444444-4444-4444-8444-444444444444', config), true);
});

test('탐색기로는 실제로 있는 절대 경로의 폴더만 연다', async () => {
  const directory = temporary();
  assert.equal(await openableDirectory(directory), path.resolve(directory));
  await assert.rejects(openableDirectory('relative\\folder'), /절대 경로/);
  await assert.rejects(openableDirectory(path.join(directory, 'missing')), /찾지 못했습니다/);
  fs.writeFileSync(path.join(directory, 'file.txt'), 'x');
  await assert.rejects(openableDirectory(path.join(directory, 'file.txt')), /찾지 못했습니다/);
});
