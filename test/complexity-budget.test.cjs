// 복잡도 통제(설계 H-13): 새 기능이 화면을 다시 복잡하게 만들지 않게 지킨다. 값은 지금 상태가 상한이다.
// 넘으면 숫자를 올리기 전에 있는 자리·이름·색을 쓸 수 있는지 먼저 본다. 줄이면 상한도 함께 내린다.
// 창 크기·메뉴 항목 수·터미널 줄 수처럼 그려 봐야 아는 것은 test/smoke/zz-next-screen.cjs와 zz-ade-screens.cjs가 본다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const walk = (dir, ext) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? walk(dir + '/' + entry.name, ext) : ext.test(entry.name) ? [dir + '/' + entry.name] : []);

test('색은 tokens.css에 적는다: 다른 스타일 파일의 hex 색은 늘지 않는다', () => {
  // next-shell.css는 새 화면의 색 토큰을 정하는 곳이다.
  const limit = { 'next-shell.css': 21, 'glyphs.css': 10, 'chat-tab.css': 8, 'file-view.css': 8, 'shell.css': 4, 'dock.css': 3, 'composer-bar.css': 2,
    'dock-rail.css': 2, 'ricing.css': 2, 'workspace.css': 2, 'composer-dock.css': 1, 'review-workspace.css': 1, 'terminal-list.css': 1 };
  for (const file of walk('renderer/styles', /\.css$/)) {
    const name = path.basename(file);
    if (name === 'tokens.css') continue;
    const found = (read(file).replace(/\/\*[\s\S]*?\*\//g, '').match(/#[0-9a-f]{3,8}\b(?=[^{}]*[;}])/gi) ?? []).length;
    assert.ok(found <= (limit[name] ?? 0), `${name}: hex 색을 쓴 값 ${found}개(상한 ${limit[name] ?? 0}). 색은 토큰으로 쓰세요.`);
  }
});

test('세션 상태의 이름은 state-names.mjs에서만 정한다', () => {
  // 세션 상태 이름을 직접 적은 표. 아래 파일들은 다른 것(위임 결과·단계 결과)의 이름이거나 옛 화면이다. 더하지 않는다.
  const known = new Set(['renderer/core/state-names.mjs', 'renderer/agents/return-flow.mjs', 'renderer/views/resources.mjs', 'renderer/views/dag-view.mjs', 'renderer/views/remote-ui.mjs']);
  const names = /\b(?:waiting|working|running|failed|idle|done|approval|starting)\s*:\s*'(?:승인 대기|입력 대기|작업 중|실행 중|진행 중|시작 중|유휴|완료|실패|대기|확인 필요|응답 대기|승인 필요|끝남)'/;
  const found = [...walk('renderer', /\.(mjs|js)$/), 'panels.js', 'renderer.js', 'workbench-tools.js', 'palette.js'].filter(file => names.test(read(file)));
  assert.deepEqual(found.filter(file => !known.has(file)), [], 'stateName()을 쓰세요');
});

test('명령 팔레트: 묶음 여덟 개를 넘지 않고 같은 이름의 명령이 둘 없다', async () => {
  const { paletteGroup, paletteGroups } = await import('../renderer/core/palette-groups.mjs');
  const commands = [...read('palette.js').matchAll(/\['([^'\n]+)',\s*'([^'\n]+)',/g)].map(([, group, label]) => ({ group, label }));
  assert.ok(commands.length > 60, '명령을 읽지 못했습니다: ' + commands.length);
  assert.ok(paletteGroups.length <= 8);
  const labels = commands.map(command => command.label);
  assert.deepEqual(labels.filter((label, index) => labels.indexOf(label) !== index), []);
  for (const command of commands) assert.ok(paletteGroups.includes(paletteGroup(command)), command.group + ' · ' + command.label);
});

test('화면 묶음 파일은 정한 크기를 넘지 않는다', () => {
  const bytes = walk('vendor/renderer', /\.(js|css)$/).reduce((sum, file) => sum + fs.statSync(path.join(root, file)).size, 0);
  assert.ok(bytes < 2.6 * 1024 * 1024, `묶음 ${(bytes / 1048576).toFixed(2)}MB. 큰 라이브러리를 넣었는지 확인하세요.`);
});
