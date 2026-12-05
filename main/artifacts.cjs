// Phase 5 리뷰 산출물(재분석 V2 '리뷰 산출물: 로그·캡처 보존 및 용량 제한, 수정 전후와 해당 검증을 다시 열기'):
// 작업별로 검증 로그와 미리보기 캡처를 앱 데이터(userData/artifacts)에 남긴다. 각 항목은 그때의 작업 트리 지문(tree)·HEAD를 함께 적어
// 같은 코드 상태끼리 묶어 볼 수 있다(수정 전후 비교). 보존 한도: 기간·작업당 개수·전체 개수·전체 용량. 넘으면 오래된 것부터 지운다.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const day = 24 * 60 * 60 * 1000;
const defaultLimits = Object.freeze({ maxBytes: 200 * 1024 * 1024, maxAgeMs: 30 * day, maxEntries: 300, perTask: 40, maxText: 256 * 1024, maxImage: 10 * 1024 * 1024 });
const kinds = new Set(['verify', 'capture']);
const idPattern = /^[0-9a-f-]{36}$/;
const taskPattern = /^[\w.:-]{1,80}$/;

// 지울 항목 ID. 순서: 기간 지남 → 작업당 개수 → 전체 개수 → 전체 용량(모두 오래된 것부터).
function planPrune(entries, limits = defaultLimits, now = Date.now()) {
  const drop = new Set();
  const live = () => entries.filter(entry => !drop.has(entry.id)).sort((a, b) => a.at - b.at);
  for (const entry of entries) if (now - entry.at > limits.maxAgeMs) drop.add(entry.id);
  const byTask = new Map();
  for (const entry of live()) byTask.set(entry.taskId, [...(byTask.get(entry.taskId) ?? []), entry]);
  for (const list of byTask.values()) for (const entry of list.slice(0, Math.max(0, list.length - limits.perTask))) drop.add(entry.id);
  const rest = live();
  for (const entry of rest.slice(0, Math.max(0, rest.length - limits.maxEntries))) drop.add(entry.id);
  let total = live().reduce((sum, entry) => sum + (entry.bytes || 0), 0);
  for (const entry of live()) {
    if (total <= limits.maxBytes) break;
    drop.add(entry.id);
    total -= entry.bytes || 0;
  }
  return [...drop];
}

const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';

function createArtifactStore({ directory, attachments, now = () => Date.now(), limits = defaultLimits }) {
  const indexFile = path.join(directory, 'index.json');
  let entries = null;
  function load() {
    if (entries) return entries;
    try {
      const parsed = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
      entries = Array.isArray(parsed?.entries) ? parsed.entries.filter(entry => idPattern.test(entry?.id) && kinds.has(entry.kind)) : [];
    } catch { entries = []; }
    return entries;
  }
  function save() {
    fs.mkdirSync(directory, { recursive: true });
    const temp = indexFile + '.tmp';
    fs.writeFileSync(temp, JSON.stringify({ version: 1, entries }, null, 1));
    fs.renameSync(temp, indexFile);
  }
  const fileOf = entry => path.join(directory, entry.id + (entry.kind === 'capture' ? '.png' : '.log'));
  function prune() {
    const drop = new Set(planPrune(load(), limits, now()));
    if (!drop.size) return 0;
    for (const entry of entries) if (drop.has(entry.id)) fs.rmSync(fileOf(entry), { force: true });
    entries = entries.filter(entry => !drop.has(entry.id));
    save();
    return drop.size;
  }
  function find(id) {
    const entry = typeof id === 'string' && idPattern.test(id) ? load().find(item => item.id === id) : null;
    if (!entry) throw new Error('산출물을 찾지 못했습니다(보존 기간이 지났거나 지워짐).');
    return entry;
  }

  return {
    // value: { taskId, kind, label, result, tree, head, branch, cwd, text(검증 로그) | source(첨부 폴더의 PNG 경로) }
    add(value = {}) {
      if (!taskPattern.test(String(value.taskId ?? ''))) throw new Error('작업 ID가 올바르지 않습니다.');
      if (!kinds.has(value.kind)) throw new Error('알 수 없는 산출물 종류입니다.');
      let body;
      if (value.kind === 'verify') {
        body = Buffer.from(text(value.text, limits.maxText), 'utf8');
      } else {
        const source = typeof value.source === 'string' ? path.resolve(value.source) : '';
        const root = path.resolve(attachments) + path.sep;
        if (!source.toLowerCase().startsWith(root.toLowerCase()) || !/\.png$/i.test(source)) throw new Error('캡처는 Hermit 첨부 폴더의 PNG만 보존합니다.');
        body = fs.readFileSync(source);
        if (body.length > limits.maxImage) throw new Error('캡처가 너무 큽니다.');
      }
      const entry = {
        id: randomUUID(), taskId: value.taskId, kind: value.kind, label: text(value.label, 120), result: text(value.result, 20),
        tree: /^[0-9a-f]{40,64}$/i.test(value.tree ?? '') ? value.tree : null, head: /^[0-9a-f]{40,64}$/i.test(value.head ?? '') ? value.head : null,
        branch: text(value.branch, 120), cwd: text(value.cwd, 400), at: now(), bytes: body.length
      };
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(fileOf(entry), body);
      load().push(entry);
      save();
      prune();
      return entry;
    },
    list(taskId) {
      prune();
      const all = load();
      const chosen = typeof taskId === 'string' && taskId ? all.filter(entry => entry.taskId === taskId) : all;
      return { entries: [...chosen].sort((a, b) => b.at - a.at), totalBytes: all.reduce((sum, entry) => sum + (entry.bytes || 0), 0), count: all.length, limits: { ...limits } };
    },
    read(id) {
      const entry = find(id);
      const file = fileOf(entry);
      if (!fs.existsSync(file)) throw new Error('산출물 파일이 없습니다.');
      return entry.kind === 'capture'
        ? { entry, dataUrl: 'data:image/png;base64,' + fs.readFileSync(file).toString('base64') }
        : { entry, text: fs.readFileSync(file, 'utf8') };
    },
    remove(id) {
      const entry = find(id);
      fs.rmSync(fileOf(entry), { force: true });
      entries = entries.filter(item => item.id !== entry.id);
      save();
      return true;
    },
    file: id => fileOf(find(id)),
    prune
  };
}

module.exports = { createArtifactStore, planPrune, defaultLimits };
