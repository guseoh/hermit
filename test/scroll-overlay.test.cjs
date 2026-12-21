// Ricing v2 Phase 1: Copy-Mode 스크롤 오버레이 순수 로직 및 보안 가드 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'scroll-overlay.mjs')).href);

test('normalizeBufferLines: 제어 시퀀스(OSC/CSI 2 J/커서 이동)는 제거하고 SGR과 유효 텍스트만 남긴다', async () => {
  const { normalizeBufferLines, stripSgr } = await load();
  const raw = '\x1b]0;Window Title\x07\x1b[?25l\x1b[32mPASS\x1b[0m suite\x1b[2J\x1b[2;1Hline 2\r\nloading...\r\x1b[33mdone\x1b[0m\r\n';
  const lines = normalizeBufferLines(raw);
  assert.equal(lines.length, 3);
  assert.equal(stripSgr(lines[0]), 'PASS suite');
  assert.match(lines[0], /\x1b\[32m/);
  assert.equal(stripSgr(lines[1]), 'line 2');
  assert.equal(stripSgr(lines[2]), 'done');
});

test('parseSgrSegments: 16색·볼드·디밍·밑줄 토큰화 및 256/Truecolor 안전 건너뛰기', async () => {
  const { parseSgrSegments } = await load();
  const segs = parseSgrSegments('\x1b[1;31mERR\x1b[0m \x1b[2;96minfo\x1b[4m!\x1b[0m \x1b[38;5;208;48;2;1;2;3;32mok\x1b[m');
  assert.deepEqual(segs[0], { text: 'ERR', bold: true, dim: false, italic: false, underline: false, fg: 1, bg: null });
  assert.deepEqual(segs[1], { text: ' ', bold: false, dim: false, italic: false, underline: false, fg: null, bg: null });
  assert.deepEqual(segs[2], { text: 'info', bold: false, dim: true, italic: false, underline: false, fg: 14, bg: null });
  assert.deepEqual(segs[3], { text: '!', bold: false, dim: true, italic: false, underline: true, fg: 14, bg: null });
  assert.equal(segs.at(-1).text, 'ok');
  assert.equal(segs.at(-1).fg, 2);
});

test('createOverlayBufferState: 스트리밍 추가 시 +N줄을 정확히 집계하고 상한을 지킨다', async () => {
  const { createOverlayBufferState, stripSgr } = await load();
  const state = createOverlayBufferState({ maxLines: 5 });
  assert.equal(state.load('a\nb\nc\n'), 3);
  assert.equal(state.getNewLines(), 0);
  assert.equal(state.append('d\ne\nf\n'), 3);
  assert.equal(state.getNewLines(), 3);
  assert.deepEqual(state.getLines().map(stripSgr), ['b', 'c', 'd', 'e', 'f']);
  state.clearNewCount();
  assert.equal(state.getNewLines(), 0);
});

test('findSearchMatches & formatScrollBadge', async () => {
  const { findSearchMatches, formatScrollBadge } = await load();
  const matches = findSearchMatches(['\x1b[31mError\x1b[0m in foo', 'error again', 'clean'], 'error');
  assert.deepEqual(matches, [
    { lineIndex: 0, start: 0, end: 5 },
    { lineIndex: 1, start: 0, end: 5 }
  ]);
  assert.equal(formatScrollBadge({ mode: 'LIVE', percent: 42 }), 'LIVE');
  assert.equal(formatScrollBadge({ mode: 'COPY_OVERLAY', percent: 78.4 }), 'SCROLL (78%)');
  assert.equal(formatScrollBadge({ mode: 'COPY_OVERLAY', percent: 150 }), 'SCROLL (100%)');
});

test('보안 및 스타일 가드: innerHTML 미사용, 동결 파일·hex 미사용, virtual-list 재사용', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'views', 'scroll-overlay.mjs'), 'utf8');
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.equal(/\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/.test(codeOnly), false, 'HTML 문자열 주입 금지');
  assert.match(src, /textContent/, 'textContent 기반 DOM 생성 필수');
  assert.match(src, /computeVirtualWindow/, 'virtual-list.mjs 재사용 필수');

  const ricingCss = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles', 'ricing.css'), 'utf8');
  const phase1End = ricingCss.indexOf('/* ── 상태 움직임');
  const phase1Ricing = ricingCss.slice(ricingCss.indexOf('Ricing v2 Phase 1'), phase1End > 0 ? phase1End : undefined);
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(phase1Ricing), false, 'ricing.css 신규 규칙에 hex 직접 기재 금지');

  const wsCss = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles', 'workspace.css'), 'utf8');
  const phase1Ws = wsCss.slice(wsCss.indexOf('Ricing v2 Phase 1'));
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(phase1Ws), false, 'workspace.css 신규 규칙에 hex 직접 기재 금지');
});
