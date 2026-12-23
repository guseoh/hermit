// v2 묶음 B: 승인 대기·실패 패인 선(B1)과 상태줄 상황별 키힌트(B2).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const load = rel => import(pathToFileURL(path.join(root, rel)).href);

const agents = {
  approvalKeys: id => (id === 'claude' ? { allow: '\r', deny: '\x1b' } : null),
  actions: id => ({
    claude: { abort: { method: 'key', key: '\x1b', label: 'Esc' } },
    codex: { abort: { method: 'key', key: '\x1b', label: 'Esc' } },
    agy: { abort: { method: 'none' } }
  })[id] ?? null
};

test('B2 키힌트: Claude 승인 대기는 실측 키(Enter 허용 · Esc 거절)', async () => {
  const { keyhintsFor } = await load('renderer/views/status-keyhints.mjs');
  assert.deepEqual(keyhintsFor({ agent: 'claude', state: 'waiting', waitKind: 'approval' }, agents),
    [{ key: 'Enter', label: '허용' }, { key: 'Esc', label: '거절' }]);
  assert.deepEqual(keyhintsFor({ agent: 'claude', state: 'waiting', waitKind: 'permission' }, agents).map(h => h.key), ['Enter', 'Esc']);
});

test('B2 키힌트: 실측 키가 없으면 키 없이 안내만, 선택형 질문은 고르기·확인', async () => {
  const { keyhintsFor } = await load('renderer/views/status-keyhints.mjs');
  assert.deepEqual(keyhintsFor({ agent: 'codex', state: 'waiting', waitKind: 'approval' }, agents), [{ key: '', label: '터미널에서 승인 응답' }]);
  assert.deepEqual(keyhintsFor({ agent: 'claude', state: 'waiting', waitKind: 'question' }, agents), [{ key: '↑↓', label: '고르기' }, { key: 'Enter', label: '확인' }]);
  assert.deepEqual(keyhintsFor({ agent: 'codex', state: 'waiting', waitKind: 'waiting' }, agents), [{ key: '', label: '터미널에서 답하기' }]);
});

test('B2 키힌트: 작업 중에는 중단 키, 실측 안 된 agy·셸·유휴는 없음', async () => {
  const { keyhintsFor } = await load('renderer/views/status-keyhints.mjs');
  assert.deepEqual(keyhintsFor({ agent: 'codex', state: 'working' }, agents), [{ key: 'Esc', label: '중단' }]);
  assert.deepEqual(keyhintsFor({ agent: 'agy', state: 'working' }, agents), []);
  assert.deepEqual(keyhintsFor({ agent: 'shell', state: 'working' }, agents), []);
  assert.deepEqual(keyhintsFor({ agent: 'claude', state: 'idle' }, agents), []);
  assert.deepEqual(keyhintsFor({ agent: 'claude', state: 'running' }, agents), [], 'CLI만 떠 있으면 끊을 턴이 없다');
  assert.deepEqual(keyhintsFor(null, agents), []);
});

test('B2 키힌트: 상태줄 사용량 파일은 건드리지 않고 시스템 칸 앞에 한 칸만 더한다', () => {
  const mod = read('renderer/views/status-keyhints.mjs');
  assert.match(mod, /bar\.insertBefore\(host, sysGroup\)/);
  assert.match(read('renderer/entries/shell.mjs'), /\.\.\/views\/status-keyhints\.mjs/);
  const css = read('renderer/styles/ricing.css');
  assert.match(css, /#agent-usage\[data-squeeze~="tight"\] \.status-keyhints \{ display: none; \}/);
});

test('B1 패인 선: 승인 대기·실패만, 정적(애니메이션 없음), 포커스 선보다 앞선다', () => {
  const css = read('renderer/styles/ricing.css');
  const block = css.slice(css.indexOf('.workspace-panel[data-attention]::before'), css.indexOf('/* 터미널 불투명도'));
  assert.match(block, /height: 2px;/);
  assert.match(block, /\[data-attention="waiting"\]::before[^{]*\{\s*background: var\(--state-waiting\);/);
  assert.match(block, /\[data-attention="failed"\]::before[^{]*\{\s*background: var\(--state-failed\);/);
  assert.doesNotMatch(block, /animation/);
  assert.match(block, /\.workspace-split \.workspace-panel\[data-focused="true"\]\[data-attention="waiting"\]::before/);
  const panels = read('panels.js');
  assert.match(panels, /state === 'waiting' \|\| state === 'failed' \? state : ''/);
});
