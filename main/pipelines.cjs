// 파이프라인 실행 저장소 v2(docs/design/u5-u7-design.md §2.4, F10).
//   runs\pipelines\<runId>\run.json                       실행 하나(단계형 steps[] 또는 DAG nodes[])
//   runs\pipelines\<runId>\receipts\<nodeId>-<attempt>.json  DAG 노드 시도 하나의 결과(덮어쓰지 않는다)
//   runs\pipelines\<runId>.json                            v1 한 파일. 읽을 때 v2 폴더로 옮기고 .migrated로 남긴다
// 렌더러가 상태가 바뀔 때마다 실행을 통째로 저장하고, 앱을 다시 켜면 목록을 읽어 복원한다. 끝난 실행은 최근 keep개만 남긴다.
// 내용은 렌더러가 만든 것이라 모양·크기만 확인한다. 읽지 못한 파일은 .broken으로 옮겨 다시 읽지 않게 하고 problems()로 알린다.
const fs = require('node:fs/promises');
const path = require('node:path');

const idPattern = /^pipe-\d{10,16}-[a-z0-9]{3,12}$/;
const nodeIdPattern = /^[a-z0-9][a-z0-9-]{0,39}$/;
const maxBytes = 512 * 1024;
const maxReceiptBytes = 128 * 1024;
const finished = new Set(['completed', 'failed', 'aborted']);
const runFile = 'run.json';

// 단계형(steps[]) 또는 DAG(kind: 'dag', nodes[]).
function validShape(run) {
  if (!run || typeof run !== 'object') return false;
  if (run.kind === 'dag') return Array.isArray(run.nodes);
  return Array.isArray(run.steps);
}

function createPipelineStore({ folder, keep = 30 }) {
  const dirOf = id => {
    if (typeof id !== 'string' || !idPattern.test(id)) throw new Error('잘못된 파이프라인 ID입니다.');
    return path.join(folder, id);
  };

  // 쓰기는 파일마다 순서대로(늦게 시작한 저장이 먼저 끝나 옛 내용으로 덮지 않게).
  const writing = new Map();
  function queued(file, work) {
    const previous = writing.get(file) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(work);
    writing.set(file, next);
    return next.finally(() => { if (writing.get(file) === next) writing.delete(file); });
  }

  async function atomicWrite(file, text) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = file + '.tmp';
    const handle = await fs.open(temp, 'w');
    try {
      await handle.writeFile(text, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await fs.copyFile(file, file + '.previous');
    } catch {}
    await fs.rename(temp, file);
  }

  async function save(run) {
    if (!validShape(run)) throw new Error('파이프라인 내용을 확인하세요.');
    const file = path.join(dirOf(run.id), runFile);
    const text = JSON.stringify({ version: 2, savedAt: Date.now(), run });
    if (Buffer.byteLength(text) > maxBytes) throw new Error('파이프라인 기록이 너무 큽니다.');
    await queued(file, () => atomicWrite(file, text));
    if (finished.has(run.status)) await prune().catch(() => {});
    return true;
  }

  // DAG 노드 시도 하나의 결과. 같은 (runId, nodeId, attempt)는 한 번만 쓴다(늦게 온 중복 보고를 막는다).
  async function addReceipt(receipt) {
    const { runId, nodeId, attempt } = receipt ?? {};
    if (typeof nodeId !== 'string' || !nodeIdPattern.test(nodeId) || !Number.isInteger(attempt) || attempt < 1 || attempt > 99) {
      throw new Error('잘못된 결과 기록입니다.');
    }
    const file = path.join(dirOf(runId), 'receipts', `${nodeId}-${attempt}.json`);
    const text = JSON.stringify({ version: 1, savedAt: Date.now(), receipt });
    if (Buffer.byteLength(text) > maxReceiptBytes) throw new Error('결과 기록이 너무 큽니다.');
    await fs.mkdir(path.dirname(file), { recursive: true });
    try { await fs.writeFile(file, text, { encoding: 'utf8', flag: 'wx' }); }
    catch (error) {
      if (error.code === 'EEXIST') return false;
      throw error;
    }
    return true;
  }

  async function receipts(runId, nodeId = null) {
    const dir = path.join(dirOf(runId), 'receipts');
    const names = await fs.readdir(dir).catch(() => []);
    const out = [];
    for (const name of names) {
      const match = /^([a-z0-9][a-z0-9-]{0,39})-(\d{1,2})\.json$/.exec(name);
      if (!match || (nodeId && match[1] !== nodeId)) continue;
      try {
        const data = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8'));
        if (data?.receipt?.nodeId === match[1] && data.receipt.attempt === Number(match[2])) out.push(data.receipt);
      } catch {}
    }
    return out.sort((a, b) => a.nodeId.localeCompare(b.nodeId) || a.attempt - b.attempt);
  }

  let broken = [];
  const noteBroken = name => { if (!broken.includes(name)) broken.push(name); };

  async function readRun(file, id) {
    try {
      const data = JSON.parse(await fs.readFile(file, 'utf8'));
      if (data?.run?.id === id && validShape(data.run)) return data;
    } catch {}
    return null;
  }

  async function list() {
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
    const runs = new Map();
    // v2 폴더 먼저.
    for (const entry of entries) {
      if (!entry.isDirectory() || !idPattern.test(entry.name)) continue;
      const file = path.join(folder, entry.name, runFile);
      if (writing.has(file)) continue;
      try { await fs.access(file); } catch { continue; } // 결과 기록만 있고 실행 파일이 아직 없음
      const data = await readRun(file, entry.name);
      if (data) { runs.set(entry.name, { ...data.run, savedAt: data.savedAt }); continue; }
      await fs.rename(file, file + '.broken').catch(() => {});
      noteBroken(entry.name + '/' + runFile);
      // Phase 9B: 손상된 최신 파일은 .broken으로 격리하고 직전 정상 스냅샷(.previous)이 있으면 복원한다.
      const prevData = await readRun(file + '.previous', entry.name);
      if (prevData) { runs.set(entry.name, { ...prevData.run, savedAt: prevData.savedAt, recoveredFromPrevious: true }); }
    }
    // v1 한 파일: v2 폴더로 옮긴다. 폴더가 이미 있으면(옮기다 멈춘 경우) 폴더를 따르고 옛 파일만 치운다.
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const id = entry.name.slice(0, -5);
      if (!idPattern.test(id)) continue;
      const file = path.join(folder, entry.name);
      if (runs.has(id)) { await fs.rename(file, file + '.migrated').catch(() => {}); continue; }
      const data = await readRun(file, id);
      if (!data) {
        await fs.rename(file, file + '.broken').catch(() => {});
        noteBroken(entry.name);
        continue;
      }
      const target = path.join(folder, id, runFile);
      await queued(target, () => atomicWrite(target, JSON.stringify({ version: 2, savedAt: data.savedAt ?? Date.now(), run: data.run })));
      await fs.rename(file, file + '.migrated').catch(() => {});
      runs.set(id, { ...data.run, savedAt: data.savedAt });
    }
    return [...runs.values()].sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
  }

  // 지금까지 읽지 못해 .broken으로 옮긴 파일 이름(읽으면 비운다).
  function problems() {
    const names = broken;
    broken = [];
    return names;
  }

  async function remove(id) {
    const dir = dirOf(id);
    await fs.rm(dir, { recursive: true, force: true });
    await fs.rm(dir + '.json', { force: true });
    return true;
  }

  // 끝난 실행은 최근 keep개만 남긴다(진행 중인 실행은 지우지 않는다).
  async function prune() {
    const done = (await list()).filter(run => finished.has(run.status));
    for (const run of done.slice(keep)) await remove(run.id);
  }

  return { save, list, remove, prune, problems, addReceipt, receipts };
}

module.exports = { createPipelineStore, idPattern, nodeIdPattern };
