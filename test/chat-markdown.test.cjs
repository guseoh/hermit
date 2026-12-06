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
