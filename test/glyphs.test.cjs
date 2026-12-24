// U1 상태 아이콘(renderer/core/glyphs.mjs) 단위 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'glyphs.mjs')).href);

test('stateIconNodes: 17개 상태(기본 10 + 질문·승인·로그인·확인 + 끊김·확인 안 됨·중단됨) 모두 비어 있지 않고 허용 태그와 유효 속성만 사용한다', async () => {
  const { stateNames, stateIconNodes } = await load();
  assert.equal(stateNames.length, 17);
  for (const req of ['question', 'approval', 'auth', 'confirm']) {
    assert.ok(stateNames.includes(req), `${req} 상태가 포함되어야 한다`);
  }
  const allowedTags = new Set(['circle', 'path', 'rect']);

  for (const state of stateNames) {
    for (const variant of ['solid', 'line']) {
      const nodes = stateIconNodes(state, { variant, value: 0.5 });
      assert.ok(Array.isArray(nodes) && nodes.length > 0, `${state}(${variant}) 요소가 비어 있음`);
      for (const [tag, attrs] of nodes) {
        assert.ok(allowedTags.has(tag), `${state} 허용되지 않은 태그: ${tag}`);
        assert.ok(attrs && typeof attrs === 'object');
        for (const [k, v] of Object.entries(attrs)) {
          assert.ok(v !== undefined && v !== null, `${state}.${tag}.${k}가 비어 있음`);
          const s = String(v);
          assert.ok(!s.includes('NaN') && !s.includes('undefined'), `${state}.${tag}.${k} 잘못된 값: ${s}`);
        }
      }
    }
  }
  // B1·B10: 질문·승인·확인 필요·실패·완료·작업 중 아이콘 모양이 서로 다르다.
  const shapes = new Set(['working', 'question', 'approval', 'auth', 'confirm', 'failed', 'done'].map(s => JSON.stringify(stateIconNodes(s))));
  assert.equal(shapes.size, 7, '주목·작업 상태 아이콘 모양이 서로 구별되어야 한다');
});

test('stateIconNodes: progress dash 길이가 0·0.5·1에서 0·18.85·37.7이고 범위 밖은 0-1로 자른다', async () => {
  const { stateIconNodes } = await load();
  const dashOf = value => {
    const nodes = stateIconNodes('progress', { value });
    return nodes[1][1]['stroke-dasharray'];
  };
  assert.equal(dashOf(0), '0 37.7');
  assert.equal(dashOf(0.5), '18.85 37.7');
  assert.equal(dashOf(1), '37.7 37.7');
  assert.equal(dashOf(-0.4), '0 37.7');
  assert.equal(dashOf(2.5), '37.7 37.7');
});

test('stateIconNodes: 모르는 상태는 idle과 같고, solid와 line 변형은 다르다', async () => {
  const { stateIconNodes } = await load();
  assert.deepEqual(stateIconNodes('does-not-exist'), stateIconNodes('idle'));
  assert.deepEqual(stateIconNodes(undefined), stateIconNodes('idle'));

  for (const state of ['running', 'waiting', 'failed', 'done']) {
    assert.notDeepEqual(stateIconNodes(state, { variant: 'solid' }), stateIconNodes(state, { variant: 'line' }), `${state} solid/line 구분`);
  }
});

test('glyphState: 종료 idle은 exited, waiting은 waitKind(approval/question/confirm)로 세분화한다', async () => {
  const { glyphState, stateDisplayLabel } = await load();
  assert.equal(glyphState({ state: 'idle', exited: true }), 'exited');
  assert.equal(glyphState({ state: 'idle', exited: false }), 'idle');
  assert.equal(glyphState({ state: 'failed', exited: true }), 'failed');
  assert.equal(glyphState({ state: 'working', exited: false }), 'working');
  assert.equal(glyphState({ state: 'waiting', waitKind: 'approval' }), 'approval');
  assert.equal(glyphState({ state: 'waiting', waitKind: 'question' }), 'question');
  assert.equal(glyphState({ state: 'waiting', waitKind: 'waiting' }), 'confirm');
  assert.equal(glyphState({ state: 'waiting' }), 'confirm');
  assert.equal(glyphState({ state: 'waiting', waitKind: 'auth' }), 'auth');
  assert.equal(stateDisplayLabel('auth'), '로그인 필요');
  assert.equal(stateDisplayLabel('approval'), '승인 대기');
  assert.equal(stateDisplayLabel('question'), '입력 대기');
  assert.equal(stateDisplayLabel('confirm'), '입력 대기');
});

test('U4-E toolIconKey: 도구 10종과 작업 단계 5종이 icons.js에 모두 존재하는 아이콘으로 매핑된다', async () => {
  const fs = require('node:fs');
  const { toolIconKey } = await load();
  const iconsSrc = fs.readFileSync(path.join(__dirname, '..', 'icons.js'), 'utf8');
  const requiredTools = ['결과', '변경', '파일', '검색', 'PR', '파이프라인', 'worktree', '세션', '컴포저', '고정'];
  const requiredSteps = ['read', 'search', 'exec', 'edit', 'other'];
  for (const name of [...requiredTools, ...requiredSteps]) {
    const key = toolIconKey(name);
    assert.ok(iconsSrc.includes(`"${key}":`), `${name} → ${key}가 icons.js에 존재해야 한다`);
  }
  assert.equal(toolIconKey('worktree'), 'worktree-shell');
  assert.equal(toolIconKey('read'), 'file-text');
  assert.equal(toolIconKey('exec'), 'square-terminal');
  assert.equal(toolIconKey('edit'), 'file-pen');
  assert.equal(toolIconKey('other'), 'wrench');
});
