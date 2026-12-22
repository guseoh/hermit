const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const registerLimits = require('../main/ipc/agent-limits.cjs');
const { createIdentityService } = require('../main/git-identity.cjs');

test('사용량: Codex·Claude를 먼저 알리고, 무거운 agy는 그 뒤에 조회한다', async () => {
  const handlers = {}, sent = [], order = [];
  registerLimits({
    handle: (channel, action) => { handlers[channel] = action; }, app: { getPath: () => 'C:/home' }, shellExe: 'x',
    probe: async (_, tool) => ({ file: tool + '.exe', version: '1' }), send: (_, state) => { sent.push(state); order.push('send'); },
    codexHost: { request: async () => { order.push('codex'); return { rateLimits: { primary: { usedPercent: 10 }, secondary: { usedPercent: 20 } } }; } },
    claudeFetcher: { fetchLimits: async () => { order.push('claude'); return { provider: 'claude', status: 'ok' }; } },
    agyFetcher: { fetchLimits: async () => { order.push('agy'); return { provider: 'agy', installed: true, status: 'ok' }; } }
  });
  const state = await handlers['agent-limits-refresh']();
  assert.deepEqual(order.slice(0, 2).sort(), ['claude', 'codex']);
  assert.deepEqual(order.slice(2), ['send', 'agy', 'send']);
  assert.equal(sent[0].codex.status, 'ok');
  assert.notEqual(sent[0].agy.status, 'ok');
  assert.equal(state.agy.status, 'ok');
  order.length = 0;
  await handlers['agent-limits-refresh']({ providers: ['claude'] });
  assert.deepEqual(order, ['claude', 'send']);
});

test('gh 로그인 확인은 동시에 물어도 한 번만 띄운다', async () => {
  let runs = 0;
  const service = createIdentityService({ runner: async () => { runs++; await new Promise(resolve => setTimeout(resolve, 20)); return { missing: true }; } });
  const answers = await Promise.all([service.ghStatus(), service.ghStatus(true), service.ghStatus()]);
  assert.equal(runs, 1);
  assert.ok(answers.every(answer => answer.installed === false));
  await service.ghStatus(true);
  assert.equal(runs, 2, '끝난 뒤의 새로고침은 다시 묻는다');
});

test('xterm 다시 그리기: 눈금·선택이 없으면 건너뛰고, 생기거나 사라지면 그린다', async () => {
  const { tune } = await import(pathToFileURL(path.join(__dirname, '../renderer/core/xterm-tuning.mjs')));
  const ruled = [], selected = [];
  let selecting = false;
  const ruler = { _colorZoneStore: { zones: [] }, _themeService: { colors: { overviewRulerBorder: { css: '#111' } } }, _queueRefresh: (...args) => ruled.push(args) };
  const selection = { _model: {}, refresh: () => selected.push(1) };
  assert.equal(tune({ hasSelection: () => selecting, _core: { _overviewRulerRenderer: ruler, _selectionService: selection } }), true);

  ruler._queueRefresh(); ruler._queueRefresh(); ruler._queueRefresh();
  assert.equal(ruled.length, 1, '처음 한 번만');
  ruler._queueRefresh(true); ruler._queueRefresh(undefined, true);
  assert.equal(ruled.length, 3, '크기 변경·눈금 추가는 그린다');
  ruler._colorZoneStore.zones.push({}); ruler._queueRefresh();
  assert.equal(ruled.length, 4, '눈금이 있으면 출력마다 그린다');
  ruler._colorZoneStore.zones.length = 0; ruler._themeService.colors.overviewRulerBorder.css = '#eee'; ruler._queueRefresh(); ruler._queueRefresh();
  assert.equal(ruled.length, 5, '테마가 바뀌면 한 번 그린다');

  selection.refresh(); assert.equal(selected.length, 0);
  selecting = true; selection.refresh(); selection.refresh(); assert.equal(selected.length, 2);
  selecting = false; selection.refresh(); assert.equal(selected.length, 3, '선택을 지울 때 한 번 더');
  selection.refresh(); assert.equal(selected.length, 3);

  const warn = console.warn; console.warn = () => {};
  try { assert.equal(tune({ _core: {} }), false, '내부 구조가 다르면 손대지 않는다'); } finally { console.warn = warn; }
});
