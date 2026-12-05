// 자동 제출 판정(renderer/core/pty-bridge.mjs의 submitDecision·submitTimeout): 붙여 넣은 글이 들어간 것을 확인한 뒤에만 Enter.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'pty-bridge.mjs')).href);

test('붙여 넣은 뒤 출력이 오고 잠시 멈추면 보낸다. 출력이 이어지는 동안은 기다린다', async () => {
  const { submitDecision } = await load();
  const base = { pastedAt: 1000, timeoutMs: 4000, quietMs: 250 };
  assert.equal(submitDecision({ ...base, now: 1100, outputAfterPaste: false }), 'wait', '아직 출력 없음');
  assert.equal(submitDecision({ ...base, now: 1300, outputAfterPaste: true, lastOutputAt: 1200 }), 'wait', '출력 직후');
  assert.equal(submitDecision({ ...base, now: 1460, outputAfterPaste: true, lastOutputAt: 1200 }), 'submit');
});

test('확인하지 못하면 시간이 지나도 보내지 않고 사용자에게 맡긴다', async () => {
  const { submitDecision } = await load();
  const base = { pastedAt: 1000, timeoutMs: 4000, quietMs: 250 };
  assert.equal(submitDecision({ ...base, now: 5100, outputAfterPaste: false }), 'manual', '출력이 끝내 없음');
  assert.equal(submitDecision({ ...base, now: 5100, outputAfterPaste: true, lastOutputAt: 5000 }), 'manual', '계속 출력 중(작업 중인 에이전트)');
});

test('대상이 바뀌었거나 한글 조합 중이면 보내지 않는다', async () => {
  const { submitDecision } = await load();
  const ready = { pastedAt: 1000, now: 2000, outputAfterPaste: true, lastOutputAt: 1200, timeoutMs: 4000 };
  assert.equal(submitDecision({ ...ready, sameTarget: false }), 'manual', '닫힌 터미널');
  assert.equal(submitDecision({ ...ready, composing: true }), 'wait', '조합이 끝나길 기다린다');
  assert.equal(submitDecision({ ...ready, composing: true, now: 5100 }), 'manual', '조합이 끝나지 않으면 보내지 않는다');
  assert.equal(submitDecision({ ...ready }), 'submit');
});

test('긴 글은 확인 대기 시간을 늘린다(1,000자마다 1초, 최대 30초)', async () => {
  const { submitTimeout } = await load();
  assert.equal(submitTimeout(10), 4000);
  assert.equal(submitTimeout(9000), 12000, 'Codex는 9,000자를 받는 데 약 7.8초 걸렸다');
  assert.equal(submitTimeout(500000), 30000);
});

test('출력이 와도 글이 다 들어간 표시가 화면에 없으면 보내지 않는다(Codex가 한 글자씩 받는 중)', async () => {
  const { submitDecision } = await load();
  const ready = { pastedAt: 1000, now: 2000, outputAfterPaste: true, lastOutputAt: 1200, timeoutMs: 4000 };
  assert.equal(submitDecision({ ...ready, shown: false }), 'wait', '첫 글자만 그린 뒤 조용한 동안');
  assert.equal(submitDecision({ ...ready, shown: false, now: 5100 }), 'manual', '끝내 보이지 않으면 맡긴다');
  assert.equal(submitDecision({ ...ready, shown: true }), 'submit');
});

test('다 들어간 표지: 글 끝 8자나 [Pasted …] 자리표시가 붙여 넣기 전보다 많이 보이는가', async () => {
  const { pasteMarker, countPasteMarks } = await load();
  const text = '맥락 1: 참고 내용\n요청: 한 단어만 답하세요.';
  const marker = pasteMarker(text);
  assert.equal(marker, '단어만답하세요.', '공백을 빼고 끝 8자');
  // Codex: 받는 중에는 첫 글자만, 다 받으면 자리표시로 묶는다.
  assert.equal(countPasteMarks('› 맥락', marker), 0);
  assert.equal(countPasteMarks('› [Pasted Content 4276 chars]', marker), 1);
  // Claude: [Pasted text #1 +60 lines]
  assert.equal(countPasteMarks('❯ [Pasted text #1 +60 lines]', marker), 1);
  // agy·셸: 글이 그대로 보인다. 줄이 접혀도(들여쓰기·상자 테두리) 이어서 찾는다.
  assert.equal(countPasteMarks('  요청: 한 단어\n│ 만 답하세요. │', marker), 1);
  // 같은 글이 이미 화면에 있으면(앞서 보낸 요청) 그만큼을 빼고 비교하도록 개수를 센다.
  assert.equal(countPasteMarks('요청: 한 단어만 답하세요.\n> 요청: 한 단어만 답하세요.', marker), 2);
});

test('여러 줄 글을 Claude·Codex에 붙여 넣을 때만 bracketed paste 모드를 기다린다', async () => {
  const { needsBracketedPaste } = await load();
  assert.equal(needsBracketedPaste('codex', '맥락\n요청'), true);
  assert.equal(needsBracketedPaste('claude', '맥락\r요청'), true);
  assert.equal(needsBracketedPaste('codex', '한 줄 요청'), false, '한 줄은 줄바꿈이 없어 기다리지 않는다');
  assert.equal(needsBracketedPaste('shell', '여러\n줄'), false, '셸은 줄바꿈을 명령으로 받는 것이 정상');
  assert.equal(needsBracketedPaste('agy', '여러\n줄'), false);
});
