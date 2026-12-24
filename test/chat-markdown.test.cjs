const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function load() {
  return import(pathToFileURL(path.join(__dirname, '..', 'renderer/core/chat-markdown.mjs')).href);
}

const parser = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer/core/markdown.mjs')).href);

test('summarizeToolCalls: 도구 요약', async () => {
  const { summarizeToolCalls } = await load();
  assert.equal(
    summarizeToolCalls([{ name: 'Read' }, { name: 'Read' }, { name: 'Bash', isError: true }]),
    '도구 3건 · Read×2, Bash (오류 1)'
  );
});

test('computeBlockPatch: 스트리밍 중 앞선 확정 블록은 재사용하고 마지막 블록만 갱신한다', async () => {
  const { computeBlockPatch, isNearBottom } = await load();
  const { parseBlocks } = await parser();
  const patch1 = computeBlockPatch([], parseBlocks('# 제목\n\n첫 문단입니다.\n\n진행 중'));
  assert.equal(patch1.keepPrefix, 0);
  assert.equal(patch1.nextKeys.length, 3);
  const patch2 = computeBlockPatch(patch1.nextKeys, parseBlocks('# 제목\n\n첫 문단입니다.\n\n진행 중 델타 추가'));
  assert.equal(patch2.keepPrefix, 2, '앞선 제목과 첫 문단 2개는 그대로 재사용한다');
  const patch3 = computeBlockPatch(patch2.nextKeys, parseBlocks('# 제목\n\n첫 문단입니다.\n\n진행 중 델타 추가\n\n```js\nconst a = 1;\n```'));
  assert.equal(patch3.keepPrefix, 3, '새 코드 블록 추가 시 앞선 3블록 모두 재사용한다');

  assert.equal(isNearBottom({ scrollHeight: 1000, scrollTop: 560, clientHeight: 400 }, 40), true);
  assert.equal(isNearBottom({ scrollHeight: 1000, scrollTop: 559, clientHeight: 400 }, 40), false);
});

test('한 글자씩 받아도 끝난 블록은 다시 만들지 않는다: 표, 번호 목록, 닫히지 않은 코드', async () => {
  const { computeBlockPatch } = await load();
  const { parseBlocks } = await parser();
  const answer = '앞 문단\n\n| 파일 | 줄 |\n|---|---|\n| a.js | 3 |\n\n3. 셋째\n4. 넷째\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\n끝';
  let keys = [], finished = 0;
  for (let end = 1; end <= answer.length; end++) {
    const blocks = parseBlocks(answer.slice(0, end));
    const patch = computeBlockPatch(keys, blocks);
    // 마지막 블록만 바뀔 수 있다. 앞의 것은 글자가 늘어도 그대로다.
    assert.ok(patch.keepPrefix >= Math.min(keys.length, blocks.length) - 1, answer.slice(0, end));
    keys = patch.nextKeys; finished = blocks.length;
  }
  assert.equal(finished, 5);
  const blocks = parseBlocks(answer);
  assert.deepEqual(blocks.map(block => block.type), ['paragraph', 'table', 'list', 'code', 'paragraph']);
  assert.deepEqual([blocks[1].header, blocks[1].rows], [['파일', '줄'], [['a.js', '3']]]);
  assert.deepEqual([blocks[2].ordered, blocks[2].items[0].start], [true, 3]);
  assert.equal(blocks[3].text, 'const a = 1;\n\nconst b = 2;');
});

test('답의 파일 링크: 작업 폴더 안의 파일과 줄만 연다', async () => {
  const { answerFileTarget } = await load();
  const root = 'C:\\work\\my app';
  const cases = {
    'src/a.js': { path: 'src/a.js' }, './src/a.js:12': { path: 'src/a.js', line: 12 }, 'src/a.js:12:3': { path: 'src/a.js', line: 12 },
    'src/a.js#L7': { path: 'src/a.js', line: 7 }, 'src/a.js#L7-L9': { path: 'src/a.js', line: 7 },
    'C:/work/my%20app/src/a.js:4': { path: 'src/a.js', line: 4 }, 'c:\\work\\my app\\b.md': { path: 'b.md' }, 'docs/100%25.md': { path: 'docs/100%.md' }, 'docs/a.md#제목': { path: 'docs/a.md' }
  };
  for (const [href, expected] of Object.entries(cases)) assert.deepEqual(answerFileTarget(root, href), expected, href);
  for (const href of ['../secret.txt', 'C:/work/other/a.js', 'C:/work/my app2/a.js', '/etc/passwd', '.git/config', 'javascript:alert(1)', 'file:///C:/work/my%20app/a.js', '#제목', '%E0%A4%A', '', null]) assert.equal(answerFileTarget(root, href), null, String(href));
});

test('U4-C chat-workblock: 도구 단계 분류·요약·오류 끝 8줄·전달 상태', async () => {
  const wb = await import(pathToFileURL(path.join(__dirname, '..', 'renderer/core/chat-workblock.mjs')).href);
  assert.equal(wb.classifyToolStep({ name: 'Read', input: '{"file_path":"src/app.js"}' }).verb, '읽기');
  assert.equal(wb.classifyToolStep({ name: 'Read', input: '{"file_path":"src/app.js"}' }).target, 'src/app.js');
  assert.equal(wb.classifyToolStep({ name: 'Grep', input: '{"pattern":"TODO"}' }).icon, 'search');
  assert.equal(wb.classifyToolStep({ name: 'Bash', input: '{"command":"npm test"}' }).icon, 'exec');
  const edit = wb.classifyToolStep({ name: 'Edit', input: '{"file_path":"a.js","old_string":"a\\nb","new_string":"x\\ny\\nz"}' });
  assert.equal(edit.verb, '수정');
  assert.deepEqual(edit.diffStats, { add: 3, del: 2 });

  const sum = wb.formatWorkBlockSummary(
    [{ name: 'Read' }, { name: 'Read' }, { name: 'Bash' }],
    { running: false, durationMs: 12000 }
  );
  assert.equal(sum, '작업 3단계 · 12초 · 읽기 2 · 실행 1');
  assert.equal(wb.tailLines('1\n2\n3\n4\n5\n6\n7\n8\n9\n10', 8), '3\n4\n5\n6\n7\n8\n9\n10');
  assert.equal(wb.deliveryStatusLabel({ status: 'done', assistantText: 'ok' }), '실행됨');
  assert.equal(wb.deliveryStatusLabel({ status: 'error', assistantText: '', tools: [] }), '보내지 못함');
});
