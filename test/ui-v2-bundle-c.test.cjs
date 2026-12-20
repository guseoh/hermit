// v2 묶음 C: 채팅 빈 화면·컴포저·명령 블록·런치패드·사이드바 계약.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('C1: 채팅 빈 화면은 2×2 시작 카드와 최근 대화 3개를 바로 보인다', () => {
  const src = read('renderer/views/chat-tab.mjs');
  assert.match(src, /chat-starter-card/);
  assert.match(src, /다른 에이전트로 인계/);
  assert.match(src, /it\.id !== chatId\)\.slice\(0, 3\)/);
  assert.doesNotMatch(src, /chat-resume/, '최근 대화는 메뉴 단추가 아니라 목록으로 바로 보인다');
  const css = read('renderer/styles/workspace-v4.css');
  assert.match(css, /\.chat-empty \.chat-starters \{ display:grid; grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(read('renderer/styles/chat-tab.css'), /\.chat-empty \{[^}]*max-width: 660px/);
});

test('C1: 마지막 답에만 변경 보기·인계를 둔다', () => {
  const src = read('renderer/views/chat-tab.mjs');
  assert.match(src, /turn === turns\.at\(-1\) && turn\.status === 'done' && !leadState/);
  assert.match(src, /openReview\('changes'\)/);
  assert.match(src, /\|\$\{turn === turns\.at\(-1\)\}`/, '하단 바 서명에 마지막 턴 여부가 들어가 앞 턴이 다시 그려진다');
});

test('C1: worktree는 체크 상자가 아니라 [로컬 | Worktree] 두 칸 선택', () => {
  const src = read('renderer/views/composer-bar.mjs');
  assert.match(src, /segmented composer-loc-mode loc-worktree/);
  assert.doesNotMatch(src, /☐|☑/);
  assert.match(src, /option\.setAttribute\('aria-pressed', String\(on\)\)/);
  const css = read('renderer/styles/composer-bar.css');
  assert.match(css, /\.chat-composer:has\(\.composer-loc-mode\[data-active="true"\]\) \.composer-bar::before/);
});

test('C1: 위치 줄은 입력 카드 안에 있고 전송 단추는 확정 색', () => {
  const css = read('renderer/styles/workspace.css');
  assert.match(css, /0 6px 20px rgba\(0, 0, 0, 0\.28\);\r?\n  inset: 0;/);
  assert.match(css, /border-radius: 50%;\r?\n  background: var\(--primary\);\r?\n  color: var\(--primary-foreground\);/);
});
