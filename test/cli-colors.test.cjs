const test = require('node:test');
const assert = require('node:assert/strict');
const { compileColors, parseCliPreset, createColorStream, mapTerminalOutput, activateColors } = require('../renderer/core/cli-colors.mjs');

const sample = {
  format: 'hermit-cli-theme', version: 1, provider: 'claude', name: '푸른 밤',
  fields: { claude: '$blue', text: '#eeeeee' },
  tokens: '$blue = #1234ab', mapping: '1 = $blue\n9 = #101112\n200 = #010203\n#1e2832 = $blue'
};
const { rules } = compileColors(sample.tokens, sample.mapping);

test('프리셋 JSON 왕복, 필드 제한, 토큰 연결과 잘못된 입력', () => {
  const parse = input => parseCliPreset(input, 'claude', ['claude','text']);
  const result = parse(JSON.parse(JSON.stringify({ ...sample, path: 'private' })));
  assert.deepEqual(result, sample);
  assert.equal(compileColors(result.tokens, result.mapping, result.fields).colors.claude, '#1234ab');
  for (const change of [{ provider:'agy' }, {version: 2}, {mapping:'256 = $blue'}, {tokens:''},
    {mapping:'1 = $blue\n1 = #ffffff'}, {tokens:'$blue = \x1b[0m'}, {fields:{}}]) {
    assert.throws(() => parse({ ...sample, ...change }));
  }
});

test('기본·밝은 색, 256색, RGB와 스타일이 섞인 SGR을 모든 분할 위치에서 처리', () => {
  const raw = '가\x1b[1;31;101;4m나\x1b[38;5;200;48;2;30;40;50m다\x1b[38:2::30:40:50m라\x1b[0m';
  const expected = '가\x1b[1;38;2;18;52;171;48;2;16;17;18;4m나\x1b[38;2;1;2;3;48;2;18;52;171m다\x1b[38;2;18;52;171m라\x1b[0m';
  for (let i = 0; i <= raw.length; i++) {
    const stream = createColorStream();
    assert.equal(stream(raw.slice(0,i), rules) + stream(raw.slice(i), rules), expected);
  }
});

test('커서, OSC, DCS, 일반 텍스트, 매핑되지 않은 RGB 성분 보존', () => {
  const raw = '\x1b[31;41H\x1b]0;X\x1b[31m\x07\x1bPabc\x1b[31m\x1b\\\x1b[38;2;31;41;91m한글 🙂\x1b[?1049h';
  const stream = createColorStream();
  assert.equal([...raw].map(s => stream(s,rules)).join(''), raw);
});

test('패인별 스트림 분리, CLI 전환 및 셸 복귀', t => {
  const prev = global.window;
  global.window = { hermitTerminalConfig: { runningAgent: p => p.agent } };
  t.after(() => { global.window = prev; });
  t.mock.method(global.localStorage ?? (global.localStorage = {setItem() {}}), 'setItem', () => {});
  activateColors('claude', sample);
  activateColors('codex', { tokens: '', mapping:'1 = #ffffff' });
  const a = { agent:'claude' }, b = { agent:'codex' };
  assert.equal(mapTerminalOutput(a,'\x1b[3'), '');
  assert.equal(mapTerminalOutput(b,'\x1b[31m'), '\x1b[38;2;255;255;255m');
  assert.equal(mapTerminalOutput(a,'1m'), '\x1b[38;2;18;52;171m');
  a.agent = null;
  assert.equal(mapTerminalOutput(a,'\x1b[31m'), '\x1b[31m');
});
