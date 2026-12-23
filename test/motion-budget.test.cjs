// 끝없이 도는 애니메이션은 초당 12번까지만 다시 그린다(v3 7.3).
// 작업 표시 6개가 부드럽게 돌 때 앱 CPU가 21~28%였고, 초당 11번으로 끊으면 9%였다(2026-12-24 측정).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const files = [path.join(root, 'styles.css'), ...fs.readdirSync(path.join(root, 'renderer/styles')).filter(name => name.endsWith('.css')).map(name => path.join(root, 'renderer/styles', name))];
const css = files.map(file => ({ name: path.basename(file), text: fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '') }));

// steps()는 키프레임 구간마다 적용된다. 구간이 둘이면 한 바퀴에 두 배로 그린다.
function segments(name) {
  for (const { text } of css) {
    const start = text.indexOf(`@keyframes ${name} `) >= 0 ? text.indexOf(`@keyframes ${name} `) : text.indexOf(`@keyframes ${name}{`);
    if (start < 0) continue;
    let depth = 0, end = text.indexOf('{', start);
    do { if (text[end] === '{') depth++; if (text[end] === '}') depth--; end++; } while (depth > 0);
    const stops = new Set([0, 100]);
    for (const [selector] of text.slice(text.indexOf('{', start) + 1, end - 1).matchAll(/[^{}]+(?=\{)/g))
      for (const part of selector.split(',')) stops.add({ from: 0, to: 100 }[part.trim()] ?? parseFloat(part));
    return stops.size - 1;
  }
  return null;
}

test('끝없이 도는 애니메이션은 초당 12번까지만 다시 그린다', () => {
  let seen = 0;
  for (const { name: file, text } of css) for (const [value] of text.matchAll(/animation:[^;}]*\binfinite\b[^;}]*/g)) {
    seen++;
    const [, name, seconds] = /animation:\s*([\w-]+)\s+([\d.]+)s/.exec(value) ?? [];
    const steps = Number(/steps\((\d+)/.exec(value)?.[1]);
    assert.ok(name && steps, `${file}: ${value} — steps()로 끊어야 한다`);
    const count = segments(name);
    assert.ok(count, `${file}: @keyframes ${name}이 없다`);
    assert.ok(steps * count / Number(seconds) <= 12, `${file}: ${value} — 초당 ${(steps * count / Number(seconds)).toFixed(1)}번`);
  }
  assert.ok(seen >= 10, String(seen));
});
