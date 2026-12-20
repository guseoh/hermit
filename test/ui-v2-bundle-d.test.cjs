// v2 묶음 D: 상태 신호·실행 흐름·경쟁 실행 계약.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('D1: 화면 신호는 끊김과 백그라운드 작업 수를 마지막 줄에서만 읽는다', async () => {
  const { detectScreenSignals } = await import('../renderer/core/agent-detector.mjs');
  assert.deepEqual(detectScreenSignals(['> 고쳐 줘', '  ⎿  Interrupted · What should Claude do instead?', '', '> ']), { interrupted: true, background: 0 });
  assert.deepEqual(detectScreenSignals(['■ Conversation interrupted - tell the model what to do differently']), { interrupted: true, background: 0 });
  assert.deepEqual(detectScreenSignals(['> ', '  ⏵⏵ accept edits on · 2 background tasks']), { interrupted: false, background: 2 });
  assert.deepEqual(detectScreenSignals(['> ', '  1 shell running']), { interrupted: false, background: 1 });
  // 인용된 줄과 오래된 줄은 근거가 아니다.
  assert.deepEqual(detectScreenSignals(['> Interrupted by user 라고 나오면 어떻게 해?']), { interrupted: false, background: 0 });
  const old = ['  ⎿  Interrupted', ...Array.from({ length: 10 }, (_, i) => 'line ' + i)];
  assert.equal(detectScreenSignals(old).interrupted, false);
});

test('D1: 분류는 정렬 상태를 지키고 글자만 바꾼다(백그라운드가 끊김보다 앞)', async () => {
  const { classify } = await import('../renderer/core/terminal-model.mjs');
  assert.deepEqual(classify({ agent: 'claude', interrupted: true }), { state: 'idle', text: '중단됨', since: null, timeKind: 'activity', signal: 'interrupted' });
  const bg = classify({ agent: 'claude', interrupted: true, backgroundTasks: 3 });
  assert.equal(bg.state, 'idle');
  assert.equal(bg.signal, 'bgwait');
  assert.equal(bg.text, '백그라운드 작업 3');
  // 작업 중·대기·실패·셸에는 붙지 않는다.
  assert.equal(classify({ agent: 'claude', tui: 'working', interrupted: true }).signal, undefined);
  assert.equal(classify({ agent: 'claude', tui: 'waiting', backgroundTasks: 1 }).signal, undefined);
  assert.equal(classify({ agent: 'shell', interrupted: true }).signal, undefined);
  assert.equal(classify({ agent: 'codex', exited: true, exitCode: 0, interrupted: true }).signal, undefined);
});

test('D1: paneItem이 화면 신호를 넘기고 감지기는 변경 때 목록을 다시 그린다', () => {
  const ws = read('workspace.js');
  assert.match(ws, /interrupted: Boolean\(pane\.screenInterrupted\),/);
  assert.match(ws, /backgroundTasks: pane\.screenBackground \?\? 0,/);
  const det = read('renderer/core/agent-detector.mjs');
  assert.match(det, /if \(paneChanged \|\| signalChanged\)/);
  assert.match(det, /committed\.state !== 'working' && committed\.state !== 'waiting'/);
  assert.match(read('renderer/views/sidebar-row.mjs'), /if \(item\.signal\) status\.dataset\.signal = item\.signal;/);
});
