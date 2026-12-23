// 지침 보기(v3 3.2): 지침 파일이 있는지(발견)와, 이 대화의 기록에 그 글이 남아 있는지(전달)를 따로 확인한다.
// 공급자는 지침을 실제로 따랐는지 알려 주지 않으므로 '적용'은 여기서 판정하지 않는다. 파일 내용은 화면으로 넘기지 않는다.
const fs = require('node:fs/promises');
const path = require('node:path');
const { readJsonlIncremental } = require('./jsonl-chunk-reader.cjs');
const { listInstructions } = require('./agent-hub.cjs');

// 기록에서 지침이 든 줄만 고르는 표시. 없는 공급자는 기록을 남기지 않는 것이다.
const MARKS = { claude: '"instructions"', codex: 'AGENTS.md instructions' };
const plain = text => String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();
const keyOf = file => path.resolve(file).toLowerCase();

/** 기록 한 줄 → 전달된 지침 조각들. Claude는 파일마다, Codex는 합친 글 하나로 남긴다. */
function deliveredIn(provider, rec) {
  const at = Date.parse(rec?.timestamp ?? '') || null;
  if (provider === 'claude') {
    if (rec?.attachment?.type !== 'instructions' || !Array.isArray(rec.attachment.files)) return [];
    return rec.attachment.files.filter(file => typeof file?.path === 'string' && typeof file.content === 'string').map(file => ({ path: file.path, kind: file.type ?? '', text: plain(file.content), at }));
  }
  if (rec?.payload?.type !== 'message' || rec.payload.role !== 'user' || !Array.isArray(rec.payload.content)) return [];
  return rec.payload.content.filter(part => typeof part?.text === 'string' && part.text.startsWith('# AGENTS.md instructions')).map(part => ({ path: null, kind: 'merged', text: plain(part.text), at }));
}

/** 파일 하나의 전달 상태: sent(같은 글) · changed(전달 뒤 파일이 바뀜) · differs(글이 다른데 까닭을 모름) · none(기록에 없음). */
function deliveryOf(file, content, delivered) {
  const text = plain(content);
  const own = delivered.filter(part => part.path && keyOf(part.path) === keyOf(file.path));
  const merged = delivered.filter(part => !part.path);
  const same = [...own, ...merged].filter(part => text && (part.path ? part.text === text : part.text.includes(text))).at(-1);
  if (same) return { state: 'sent', at: same.at };
  const last = own.at(-1) ?? null;
  if (last) return { state: last.at && file.mtimeMs > last.at ? 'changed' : 'differs', at: last.at };
  // 합친 글에는 파일 이름이 없다. 첫 줄이 남아 있으면 옛 내용이 갔던 것으로 본다.
  const head = text.split('\n').find(line => line.trim().length >= 8);
  const part = head && merged.filter(entry => entry.text.includes(head)).at(-1);
  return part ? { state: part.at && file.mtimeMs > part.at ? 'changed' : 'differs', at: part.at } : { state: 'none', at: null };
}

async function readDelivered(provider, file) {
  const out = [], mark = MARKS[provider];
  const { size } = await fs.stat(file);
  await readJsonlIncremental({ file, fileSize: size, onLineBuf: line => {
    if (!line.includes(mark)) return;
    try { out.push(...deliveredIn(provider, JSON.parse(line.toString('utf8')))); } catch { /* 쓰는 중이라 끊긴 줄 */ }
  } });
  return out;
}

/**
 * recorded=false면 이 CLI는 기록을 남기지 않는다. files: [{ path, label, scope, exists, state, at }]
 * @param {any} spec { provider, id, cwd }
 * @param {any} tools { locate(대화 파일 찾기), homeDir(시험용) }
 */
async function traceInstructions(spec, tools) {
  const { provider, id, cwd } = spec, { locate, homeDir } = tools;
  const { items } = listInstructions(cwd, homeDir ? { homeDir } : {});
  // 저절로 전달될 수 있는 파일만. .agents 아래 문서는 에이전트가 찾아 읽는 것이라 뺀다.
  const found = items.filter(item => item.exists && item.format === 'markdown' && item.kind !== 'agents' && (item.scope === 'project' || item.kind === provider));
  const recorded = Object.hasOwn(MARKS, provider);
  const file = recorded && id ? await locate({ provider, id }) : null;
  const delivered = file ? await readDelivered(provider, file) : [];
  /** @type {any[]} */
  const files = [];
  for (const item of found) {
    const base = { path: item.path, label: item.label, scope: item.scope, exists: true };
    if (!file) { files.push({ ...base, state: 'unknown', at: null }); continue; }
    try { files.push({ ...base, ...deliveryOf(item, await fs.readFile(item.path, 'utf8'), delivered) }); }
    catch (error) { files.push({ ...base, state: 'unreadable', at: null, error: error.code ?? error.message }); }
  }
  // 목록에 없던 것도 전달되었으면 보인다(하위 폴더의 지침, 자동 메모리).
  const known = new Set(files.map(entry => keyOf(entry.path)));
  for (const part of delivered) {
    if (!part.path || known.has(keyOf(part.path))) continue;
    known.add(keyOf(part.path));
    const stat = await fs.stat(part.path).catch(() => null);
    const extra = { path: part.path, label: path.basename(part.path), scope: /mem/i.test(part.kind) ? 'memory' : 'other', exists: Boolean(stat) };
    files.push({ ...extra, ...(stat ? deliveryOf({ path: part.path, mtimeMs: stat.mtimeMs }, await fs.readFile(part.path, 'utf8').catch(() => ''), delivered) : { state: 'sent', at: part.at }) });
  }
  return { recorded, conversation: Boolean(file), files };
}

module.exports = { traceInstructions };
