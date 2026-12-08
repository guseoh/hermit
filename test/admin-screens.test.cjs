const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function loadAdminScreens() {
  return import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'admin-screens.mjs')).href);
}

test('isAdminCommand: 단독 관리 명령만 판별하고 사용자 지시는 보존한다', async () => {
  const { isAdminCommand } = await loadAdminScreens();
  for (const cmd of ['/usage', '/status', '/cost', '/context', '/model', '/permissions', '/help', '/clear', '/compact', '/config', '/doctor', ' /USAGE  ']) {
    assert.equal(isAdminCommand(cmd), true, cmd);
  }
  for (const keep of ['/usage 기능 고쳐줘', '/status 화면 깨짐 수정', 'usage 확인해줘', '/model opus', '']) {
    assert.equal(isAdminCommand(keep), false, keep);
  }
});

test('stripAdminScreens: Claude /usage 블록만 잘라내고 이전 작업과 다음 프롬프트는 남긴다', async () => {
  const { stripAdminScreens } = await loadAdminScreens();
  const sample = [
    '로그인 테스트를 수정했습니다.',
    '❯ /usage',
    'Settings:  Status   Config   Usage  (tab to cycle)',
    'Current session',
    '████████████░░░░░░░░  60% used',
    'Resets 4:00pm (Asia/Seoul)',
    'Current week (all models)',
    '████░░░░░░░░░░░░░░░░  22% used',
    'Resets Dec 14 at 12:00pm',
    'Esc to cancel',
    '❯ 이어서 결제 테스트도 고쳐줘',
    '결제 테스트 확인 중입니다.'
  ].join('\n');

  const cleaned = stripAdminScreens(sample);
  assert.match(cleaned, /로그인 테스트를 수정했습니다/);
  assert.match(cleaned, /이어서 결제 테스트도 고쳐줘/);
  assert.match(cleaned, /결제 테스트 확인 중입니다/);
  assert.doesNotMatch(cleaned, /Current session|Current week|60% used|Resets 4:00pm/);
});

test('stripAdminScreens: 관리 화면과 빈 프롬프트만 남으면 빈 문자열을 돌려준다', async () => {
  const { stripAdminScreens } = await loadAdminScreens();
  const onlyUsage = [
    '\x1b[1mCurrent session\x1b[0m',
    '████████ 45% used',
    'Resets 5:00pm',
    'Current week (all models)',
    '20% used',
    'Esc to cancel',
    '❯ '
  ].join('\n');
  assert.equal(stripAdminScreens(onlyUsage), '');
});

test('stripAdminScreens: Claude /status·/cost·/context·/permissions와 Codex /status를 제거한다', async () => {
  const { stripAdminScreens } = await loadAdminScreens();

  const claudeCost = [
    '빌드 통과',
    'Total cost: $1.23',
    'Total duration (API): 45s',
    'Total duration (wall): 1m 20s',
    'Total code changes: 12 lines added'
  ].join('\n');
  assert.equal(stripAdminScreens(claudeCost), '빌드 통과');

  const claudeContext = [
    '작업 완료',
    'Context Usage',
    'System prompt: 3.1k tokens',
    'Messages: 42.5k tokens',
    'Free space: 150k tokens'
  ].join('\n');
  assert.equal(stripAdminScreens(claudeContext), '작업 완료');

  const claudePerms = [
    'Permissions – Project',
    'allowlist: Bash(npm test)',
    'denylist: Bash(rm -rf)',
    'asklist: Write',
    'Enter to confirm · Esc to cancel'
  ].join('\n');
  assert.equal(stripAdminScreens(claudePerms), '');

  const codexStatus = [
    '╭──────────────────────────╮',
    '│ OpenAI Codex             │',
    '│ Model: gpt-5.4           │',
    '│ 5h limit: 70% left       │',
    '│ Weekly limit: 85% left   │',
    '╰──────────────────────────╯',
    '> '
  ].join('\n');
  assert.equal(stripAdminScreens(codexStatus), '');
});

test('stripAdminScreens: "/usage 기능 고쳐줘" 사용자 지시와 응답은 보존한다', async () => {
  const { stripAdminScreens } = await loadAdminScreens();
  const text = [
    '❯ /usage 기능 고쳐줘',
    'agent-usage.mjs에서 팝오버 스크롤과 위치 재계산을 수정하겠습니다.',
    '테스트를 통과했습니다.'
  ].join('\n');
  const cleaned = stripAdminScreens(text);
  assert.match(cleaned, /\/usage 기능 고쳐줘/);
  assert.match(cleaned, /agent-usage\.mjs/);
  assert.match(cleaned, /테스트를 통과했습니다/);
});

test('filterAdminTurns: 단독 관리 명령 턴과 그 응답만 빼고 일반 지시는 보존한다', async () => {
  const { filterAdminTurns } = await loadAdminScreens();
  const turns = [
    { role: 'user', text: '/usage 기능 고쳐줘' },
    { role: 'assistant', text: '팝오버를 수정했습니다.' },
    { role: 'user', text: '/usage' },
    { role: 'assistant', text: 'Current session 60% used' },
    { role: 'user', text: '테스트 실행해줘' },
    { role: 'assistant', text: '435건 모두 통과했습니다.' }
  ];
  assert.deepEqual(filterAdminTurns(turns), [
    { role: 'user', text: '/usage 기능 고쳐줘' },
    { role: 'assistant', text: '팝오버를 수정했습니다.' },
    { role: 'user', text: '테스트 실행해줘' },
    { role: 'assistant', text: '435건 모두 통과했습니다.' }
  ]);
});
