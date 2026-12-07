const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function load() {
  return import(pathToFileURL(path.join(__dirname, '..', 'renderer/core/chat-markdown.mjs')).href);
}

test('parseMarkdownBlocks & summarizeToolCalls: 코드 블록·목록·제목 및 도구 요약', async () => {
  const { parseMarkdownBlocks, summarizeToolCalls } = await load();
  const blocks = parseMarkdownBlocks('# 제목\n\n본문 `code` **bold**\n\n- 항목 1\n- 항목 2\n\n```js\nconsole.log(1);\n```\n');
  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[1].type, 'paragraph');
  assert.equal(blocks[2].type, 'list');
  assert.deepEqual(blocks[2].items, ['항목 1', '항목 2']);
  assert.equal(blocks[3].type, 'code');
  assert.equal(blocks[3].lang, 'js');
  assert.equal(blocks[3].code, 'console.log(1);');

  assert.equal(
    summarizeToolCalls([{ name: 'Read' }, { name: 'Read' }, { name: 'Bash', isError: true }]),
    '도구 3건 · Read×2, Bash (오류 1)'
  );
});

test('computeBlockPatch: 스트리밍 중 앞선 확정 블록은 재사용하고 마지막 블록만 갱신한다', async () => {
  const { parseMarkdownBlocks, computeBlockPatch, isNearBottom } = await load();
  const blocks1 = parseMarkdownBlocks('# 제목\n\n첫 문단입니다.\n\n진행 중');
  const patch1 = computeBlockPatch([], blocks1);
  assert.equal(patch1.keepPrefix, 0);
  assert.equal(patch1.nextKeys.length, 3);

  const blocks2 = parseMarkdownBlocks('# 제목\n\n첫 문단입니다.\n\n진행 중 델타 추가');
  const patch2 = computeBlockPatch(patch1.nextKeys, blocks2);
  assert.equal(patch2.keepPrefix, 2, '앞선 제목과 첫 문단 2개는 그대로 재사용한다');

  const blocks3 = parseMarkdownBlocks('# 제목\n\n첫 문단입니다.\n\n진행 중 델타 추가\n\n```js\nconst a = 1;\n```');
  const patch3 = computeBlockPatch(patch2.nextKeys, blocks3);
  assert.equal(patch3.keepPrefix, 3, '새 코드 블록 추가 시 앞선 3블록 모두 재사용한다');

  assert.equal(isNearBottom({ scrollHeight: 1000, scrollTop: 560, clientHeight: 400 }, 40), true);
  assert.equal(isNearBottom({ scrollHeight: 1000, scrollTop: 559, clientHeight: 400 }, 40), false);
});
