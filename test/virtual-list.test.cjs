// Phase 9E unit & benchmark tests:
// - 100 / 500 / 1,000 sessions virtualization (DOM row count proportional to viewport + overscan)
// - 1,000-session search + window slice latency p95 << 150ms (100 samples)
// - Scroll anchor preservation & focused key retention
// - Hidden terminal buffer lossless Korean + Emoji + ANSI replay & clean disposal (0 leaks)
// - Shared coalesced ticker (1 timer for N subscribers, pauses on hidden, stops at 0)
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { performance } = require('node:perf_hooks');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'virtual-list.mjs')).href);

test('9E virtual list: small list unvirtualized; 100/500/1000 sessions render only viewport + overscan; pinned focus preserved', async () => {
  const { computeVirtualWindow, adjustScrollForAnchor } = await load();

  const small = Array.from({ length: 20 }, (_, i) => ({ id: `s-${i}`, kind: 'row' }));
  const rSmall = computeVirtualWindow({ items: small, scrollTop: 0, viewportHeight: 600 });
  assert.equal(rSmall.virtualized, false);
  assert.equal(rSmall.visibleIndices.length, 20);

  for (const count of [100, 500, 1000]) {
    const items = Array.from({ length: count }, (_, i) => ({
      id: `s-${i}`,
      kind: i % 10 === 0 ? 'head' : 'row'
    }));
    const win = computeVirtualWindow({
      items,
      scrollTop: 8800,
      viewportHeight: 600,
      getHeight: it => (it.kind === 'head' ? 40 : 46),
      overscan: 6,
      pinnedKey: 's-3' // focused row scrolled far above viewport must stay mounted!
    });
    assert.equal(win.virtualized, true);
    assert.ok(win.visibleIndices.length <= 32, `rendered rows (${win.visibleIndices.length}) must be proportional to viewport+overscan, not ${count}`);
    assert.ok(win.visibleIndices.includes(3), 'focused pinnedKey must remain mounted');
    assert.ok(win.topSpacer > 0);
  }

  // Anchor scroll adjustment when items above expand by +120px
  assert.equal(adjustScrollForAnchor({ prevOffset: 400, nextOffset: 520, scrollTop: 450 }), 570);
});

test('9E 1,000-session search + virtual window benchmark: 100 samples p95 < 150ms', async () => {
  const { computeVirtualWindow } = await load();
  const sessions = Array.from({ length: 1000 }, (_, i) => ({
    id: `sess-${i}`,
    title: `작업 세션 ${i} · ${i % 2 === 0 ? '결제 모듈' : '인증 서비스'} 리팩터링`,
    project: `project-${i % 25}`,
    branch: `feat/branch-${i}`
  }));

  const samples = [];
  for (let run = 0; run < 100; run++) {
    const q = run % 2 === 0 ? '결제' : 'project-7';
    const t0 = performance.now();
    const filtered = sessions.filter(s =>
      s.title.includes(q) || s.project.includes(q) || s.branch.includes(q)
    );
    const win = computeVirtualWindow({ items: filtered, scrollTop: (run * 44) % 2000, viewportHeight: 640 });
    const dt = performance.now() - t0;
    samples.push(dt);
    assert.ok(win.visibleIndices.length > 0);
  }
  samples.sort((a, b) => a - b);
  const p95 = samples[Math.floor(samples.length * 0.95)];
  assert.ok(p95 < 150, `1000-session search+window p95=${p95.toFixed(2)}ms exceeded 150ms limit`);
});

test('9E hidden terminal buffer & shared ticker: lossless Hangul/Emoji/ANSI replay, clean dispose, single shared interval', async () => {
  const { createHiddenTerminalBuffer, createSharedTicker } = await load();
  const buf = createHiddenTerminalBuffer();
  const rendered = [];

  buf.setHidden('pane-1', true);
  const chunks = [
    '\x1b[32m한글 출력 시작\x1b[0m\r\n',
    '이모지 테스트 🚀✨🔥 완료\r\n',
    '세 번째 줄 12345'
  ];
  for (const c of chunks) {
    const r = buf.ingest('pane-1', c, text => rendered.push(text));
    assert.equal(r.buffered, true);
  }
  assert.equal(rendered.length, 0, 'hidden pane must defer xterm writes');

  // Reveal replays all buffered chunks losslessly in order
  buf.setHidden('pane-1', false, text => rendered.push(text));
  assert.equal(rendered.join(''), chunks.join(''), 'zero lost bytes across Hangul/Emoji/ANSI');
  assert.equal(buf.bufferedBytes('pane-1'), 0);

  // Close disposes cleanly
  buf.dispose('pane-1');
  assert.equal(buf.activePaneCount(), 0);

  // Shared ticker creates at most 1 interval across N subscribers and clears when empty or paused
  let activeIntervals = 0;
  let tickCallback = null;
  const ticker = createSharedTicker({
    intervalMs: 1000,
    setIntervalFn: fn => { activeIntervals++; tickCallback = fn; return 1; },
    clearIntervalFn: () => { activeIntervals--; tickCallback = null; }
  });
  let hitsA = 0, hitsB = 0;
  const unsubA = ticker.subscribe(() => hitsA++);
  const unsubB = ticker.subscribe(() => hitsB++);
  assert.equal(activeIntervals, 1, 'multiple subscribers share one interval');
  tickCallback();
  assert.equal(hitsA, 1);
  assert.equal(hitsB, 1);

  ticker.setPaused(true);
  assert.equal(activeIntervals, 0, 'paused ticker stops interval');
  ticker.setPaused(false);
  assert.equal(activeIntervals, 1);

  unsubA();
  assert.equal(activeIntervals, 1);
  unsubB();
  assert.equal(activeIntervals, 0, 'ticker cleans up interval at 0 subscribers');
});
