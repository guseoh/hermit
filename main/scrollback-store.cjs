// C1: 터미널 스크롤백 보존. 앱을 닫을 때 패인마다 마지막 1,000줄을 텍스트로만 저장한다(T-D3).
// 위치: userData/scrollback/<id>.txt, 메타 정보는 같은 폴더의 index.json. id는 UUID만 받는다(경로 조작 방지).
// 저장은 '지금 있는 전체 목록'으로 받는다: entries와 keep에 없는 기록은 지운다. 전체 8 MB를 넘으면 오래된 것부터 지운다.
const fs = require('node:fs');
const path = require('node:path');

const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const maxLines = 1000;
const maxEntryBytes = 1024 * 1024;
const maxTotalBytes = 8 * 1024 * 1024;
const maxEntries = 200;
const nameField = /^[a-z][a-z0-9-]{0,23}$/;

function validId(id) {
  return typeof id === 'string' && idPattern.test(id);
}

// 줄바꿈을 \n으로 맞추고 제어 문자(ESC 포함)를 빼서 마지막 maxLines줄만 남긴다. 한 기록은 1 MB를 넘지 않는다.
function tailText(text, limit = maxLines) {
  let lines = String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').split('\n');
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  lines = lines.slice(-limit);
  let result = lines.join('\n');
  while (Buffer.byteLength(result, 'utf8') > maxEntryBytes && lines.length > 1) {
    lines = lines.slice(Math.ceil(lines.length / 10));
    result = lines.join('\n');
  }
  return Buffer.byteLength(result, 'utf8') > maxEntryBytes ? '' : result;
}

function cleanMeta(meta = {}) {
  const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';
  return {
    cwd: text(meta.cwd, 1024),
    name: text(meta.name, 120),
    launcher: typeof meta.launcher === 'string' && nameField.test(meta.launcher) ? meta.launcher : 'shell',
    provider: typeof meta.provider === 'string' && nameField.test(meta.provider) ? meta.provider : '',
    sessionId: validId(meta.sessionId) ? meta.sessionId : ''
  };
}

const indexFile = directory => path.join(directory, 'index.json');

function readIndex(directory) {
  try {
    const parsed = JSON.parse(fs.readFileSync(indexFile(directory), 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([id, meta]) => validId(id) && meta && typeof meta === 'object'));
  } catch { return {}; }
}

function writeAtomic(file, data) {
  const temp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, data);
  fs.renameSync(temp, file);
}

function save(directory, entries, { keep = [], now = Date.now() } = {}) {
  fs.mkdirSync(directory, { recursive: true });
  const previous = readIndex(directory);
  const next = {};
  for (const entry of (Array.isArray(entries) ? entries : []).slice(0, maxEntries)) {
    if (!validId(entry?.id) || next[entry.id]) continue;
    const text = tailText(entry.text);
    if (!text.trim()) {
      // 새로 그린 것이 없으면(빈 화면) 예전 기록을 그대로 둔다.
      if (previous[entry.id]) next[entry.id] = previous[entry.id];
      continue;
    }
    writeAtomic(path.join(directory, entry.id + '.txt'), text);
    next[entry.id] = { ...cleanMeta(entry.meta), savedAt: now, bytes: Buffer.byteLength(text, 'utf8') };
  }
  for (const id of Array.isArray(keep) ? keep : []) {
    if (validId(id) && !next[id] && previous[id]) next[id] = previous[id];
  }
  // 전체 상한: 새것부터 담고 넘치는 오래된 기록은 버린다.
  let total = 0;
  for (const [id, meta] of Object.entries(next).sort((a, b) => (b[1].savedAt ?? 0) - (a[1].savedAt ?? 0))) {
    total += Number(meta.bytes) || 0;
    if (total > maxTotalBytes) delete next[id];
  }
  for (const name of fs.readdirSync(directory)) {
    const match = /^(.+)\.txt$/.exec(name);
    if (match && !next[match[1]]) fs.rmSync(path.join(directory, name), { force: true });
  }
  writeAtomic(indexFile(directory), JSON.stringify(next));
  return Object.keys(next).length;
}

function load(directory, id) {
  if (!validId(id)) return null;
  const meta = readIndex(directory)[id];
  if (!meta) return null;
  try {
    return { id, ...meta, text: fs.readFileSync(path.join(directory, id + '.txt'), 'utf8') };
  } catch { return null; }
}

function list(directory) {
  return Object.entries(readIndex(directory))
    .map(([id, meta]) => ({ id, ...meta }))
    .sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
}

module.exports = { save, load, list, tailText, validId, maxLines, maxTotalBytes };
