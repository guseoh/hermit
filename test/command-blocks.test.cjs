// C3·C4 명령 블록 계산: 꺾인 행 잇기, 고정 헤더 블록, 위·아래 블록 이동.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'command-blocks.mjs')).href);

test('unwrapRows: 꺾인 행을 앞 행에 붙이고 줄 끝 공백·끝 빈 줄을 뺀다', async () => {
  const { unwrapRows, textStats } = await load();
  assert.deepEqual(unwrapRows([]), []);
  assert.deepEqual(unwrapRows([
    { text: 'PS> echo abcdefgh', wrapped: false },
    { text: 'abcdefghij', wrapped: false },
    { text: 'klmnopqrst', wrapped: true },
    { text: 'uv        ', wrapped: true },
    { text: 'a b       ', wrapped: false },
    { text: '          ', wrapped: false },
    { text: '', wrapped: false }
  ]), ['PS> echo abcdefgh', 'abcdefghijklmnopqrstuv', 'a b']);
  // 꺾인 행 경계의 공백은 내용이므로 살린다(행 전체 text를 받는다).
  assert.deepEqual(unwrapRows([{ text: 'one two ', wrapped: false }, { text: 'three', wrapped: true }]), ['one two three']);
  // 첫 행이 이어진 행이어도(앞 행이 범위 밖) 버리지 않는다.
  assert.deepEqual(unwrapRows([{ text: 'tail', wrapped: true }]), ['tail']);
  assert.deepEqual(textStats('ab\n가나다라\n'), { lines: 3, longest: 4 });
});

test('stickyBlock: 명령 줄이 위로 지나간 블록의 출력 안일 때만', async () => {
  const { stickyBlock } = await load();
  const blocks = [{ start: 0, end: 3, id: 'a' }, { start: 3, end: 40, id: 'b' }, { start: 45, end: 50, id: 'c' }];
  assert.equal(stickyBlock(blocks, 0), null, '첫 블록의 명령 줄이 맨 위');
  assert.equal(stickyBlock(blocks, 1).id, 'a');
  assert.equal(stickyBlock(blocks, 3), null, '블록 b의 명령 줄이 맨 위');
  assert.equal(stickyBlock(blocks, 20).id, 'b');
  assert.equal(stickyBlock(blocks, 42), null, '빈 프롬프트 줄(블록 사이)');
  assert.equal(stickyBlock(blocks, 47).id, 'c');
  assert.equal(stickyBlock([...blocks, { start: 52, end: null, id: 'run' }], 900).id, 'run', '도는 명령은 끝이 없다');
  assert.equal(stickyBlock([{ start: -1, end: 5 }, { start: 2, end: -1, id: 'x' }], 3).id, 'x', '지워진 시작은 건너뛰고 끝이 없으면 끝까지');
  assert.equal(stickyBlock(null, 4), null);
});

test('nextBlockLine: 화면 맨 위 줄 기준 위·아래 블록', async () => {
  const { nextBlockLine } = await load();
  const lines = [30, 5, -1, undefined, 12];
  assert.equal(nextBlockLine(lines, 12, -1), 5);
  assert.equal(nextBlockLine(lines, 12, 1), 30);
  assert.equal(nextBlockLine(lines, 31, 1), undefined);
  assert.equal(nextBlockLine(lines, 5, -1), undefined);
  assert.equal(nextBlockLine([], 0, 1), undefined);
});
