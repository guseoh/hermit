const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStatusServer } = require('../main/status-pipe.cjs');

test('status-pipe 확장 명령(spaces·spawn·focus·tail·layout)이 권한 정책대로 동작한다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-pipe-ext-'));
  let controlEnabled = false;
  let agentsAllowed = false;
  const events = [];
  const server = createStatusServer({
    folder: dir,
    runs: { list: () => [], get: () => null, report: () => null },
    snapshot: () => ({
      terminals: [
        { id: 'p1', agent: 'claude', state: 'working', project: 'hermit', branch: 'main' },
        { id: 'p2', agent: '셸', state: 'idle', project: 'hermit', branch: 'main' }
      ],
      pipelines: []
    }),
    control: {
      enabled: () => controlEnabled,
      isPane: id => id === 'p1' || id === 'p2',
      isAgentPane: id => id === 'p1',
      agentsAllowed: () => agentsAllowed,
      paneRule: () => null,
      input: () => {},
      close: () => {},
      spawn: spec => events.push(['spawn', spec]),
      focus: id => events.push(['focus', id]),
      layout: mode => events.push(['layout', mode]),
      tail: (id, lines) => id + ':tail:' + lines
    }
  });
  try {
    const token = server.token;
    // spaces는 읽기 전용이라 제어 꺼짐 상태에서도 허용.
    const sp = server.answer({ token, op: 'spaces' });
    assert.equal(sp.ok, true);
    assert.equal(sp.spaces.length, 1);
    assert.equal(sp.spaces[0].project, 'hermit');
    assert.equal(sp.spaces[0].total, 2);

    // 제어 꺼짐 시 spawn·layout·tail 차단.
    assert.equal(server.answer({ token, op: 'spawn', launcher: 'claude' }).error, 'control-disabled');
    assert.equal(server.answer({ token, op: 'layout', mode: 'board' }).error, 'control-disabled');

    // 제어 켜짐 시 spawn·focus·layout 허용, 에이전트 패인 tail은 agentsAllowed 전까지 차단.
    controlEnabled = true;
    assert.equal(server.answer({ token, op: 'spawn', launcher: 'codex', split: 'right', worktree: true }).ok, true);
    assert.equal(server.answer({ token, op: 'focus', pane: 'p2' }).ok, true);
    assert.equal(server.answer({ token, op: 'layout', mode: 'mission' }).ok, true);
    assert.equal(server.answer({ token, op: 'tail', pane: 'p2', lines: 10 }).text, 'p2:tail:10');
    assert.equal(server.answer({ token, op: 'tail', pane: 'p1', lines: 10 }).error, 'agent-pane');

    agentsAllowed = true;
    assert.equal(server.answer({ token, op: 'tail', pane: 'p1', lines: 10 }).text, 'p1:tail:10');
    assert.equal(events.length, 3);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
