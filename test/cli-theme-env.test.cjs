// Deck 가로 스크롤 모드와 CLI 테마 환경변수 브리지.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = rel => import(pathToFileURL(path.join(__dirname, '..', rel)).href);

test('layout-modes: deck 모드 등록 및 순환 인덱스 계산', async () => {
  const { modes, normalizeLayoutMode, nextDeckIndex } = await load('renderer/views/layout-modes.mjs');
  assert.ok(modes.includes('deck'));
  assert.equal(normalizeLayoutMode('deck'), 'deck');
  assert.equal(normalizeLayoutMode('unknown'), 'mux');
  assert.equal(nextDeckIndex(0, 1, 3), 1);
  assert.equal(nextDeckIndex(0, -1, 3), 2);
  assert.equal(nextDeckIndex(2, 1, 3), 0);
  assert.equal(nextDeckIndex(0, 1, 0), -1);
});

test('CLI 테마 브리지: HERMIT_THEME·HERMIT_SCHEME·HERMIT_ACCENT·HERMIT_PANE_ID 및 starship-rich.toml', () => {
  const chrome = require('../main/ipc/window-chrome.cjs');
  const handlers = {};
  chrome({ handle: (name, fn) => { handlers[name] = fn; }, getWindow: () => null });
  assert.equal(handlers['prompt-theme-set']('starship-rich', ['#77dfbd', '#99aaff'], { appTheme: 'light', scheme: 'tokyo-night', agentWheel: 'cli' }), 'starship-rich');
  assert.equal(chrome.getAppTheme(), 'light');
  assert.equal(chrome.getScheme(), 'tokyo-night');
  assert.equal(chrome.getAgentWheel(), 'cli');

  // 다른 테스트에 영향을 주지 않게 기본값 복원
  handlers['prompt-theme-set']('sora', null, { appTheme: 'dark', scheme: 'auto', agentWheel: 'hermit' });

  const { terminalEnv } = require('../main/terminal-launch.cjs');
  const env = terminalEnv({
    id: 'pane-42',
    cwd: 'C:\\repo',
    promptTheme: 'starship-rich',
    promptAccent: '119;223;189|153;170;255',
    appTheme: 'dark',
    scheme: 'phosphor-green',
    base: {}
  });
  assert.equal(env.HERMIT_PANE_ID, 'pane-42');
  assert.equal(env.HERMIT_THEME, 'dark');
  assert.equal(env.HERMIT_AGENT_WHEEL, 'hermit', '기본은 Hermit 맞춤');
  assert.equal(terminalEnv({ id: 'p', cwd: '', agentWheel: 'cli', base: {} }).HERMIT_AGENT_WHEEL, 'cli');
  assert.equal(env.HERMIT_SCHEME, 'phosphor-green');
  assert.equal(env.HERMIT_ACCENT, '119;223;189|153;170;255');

  const toml = fs.readFileSync(path.join(__dirname, '..', 'profile', 'starship-rich.toml'), 'utf8');
  assert.match(toml, /\[git_branch\]/);
  assert.match(toml, /\[directory\]/);
});
