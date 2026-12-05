// 파이프라인 실행 저장소(설계 §7.2 '저장'): 실행 하나 = runs\pipelines\<id>.json 파일 하나.
// 렌더러가 단계 상태가 바뀔 때마다 통째로 저장하고, 앱을 다시 켜면 목록을 읽어 단계·게이트를 복원한다.
// 끝난 실행은 최근 keep개만 남긴다. 내용은 렌더러가 만든 것이라 모양·크기만 확인한다.
// 읽지 못한 파일(깨진 JSON·모양이 다름)은 <이름>.broken으로 옮겨 다시 읽지 않게 하고, problems()로 알린다
// (예전에는 조용히 건너뛰어, 진행 중이던 실행이 사라져도 알 수 없었다).
const fs = require('node:fs/promises');
const path = require('node:path');

const idPattern = /^pipe-\d{10,16}-[a-z0-9]{3,12}$/;
const maxBytes = 512 * 1024;
const finished = new Set(['completed', 'failed', 'aborted']);

function createPipelineStore({ folder, keep = 30 }) {
  const fileOf = id => {
    if (typeof id !== 'string' || !idPattern.test(id)) throw new Error('잘못된 파이프라인 ID입니다.');
    return path.join(folder, id + '.json');
  };

  // 쓰기는 파일마다 순서대로(늦게 시작한 저장이 먼저 끝나 옛 내용으로 덮지 않게).
  const writing = new Map();
  async function save(run) {
    if (!run || typeof run !== 'object' || !Array.isArray(run.steps)) throw new Error('파이프라인 내용을 확인하세요.');
    const file = fileOf(run.id);
    const text = JSON.stringify({ version: 1, savedAt: Date.now(), run });
    if (Buffer.byteLength(text) > maxBytes) throw new Error('파이프라인 기록이 너무 큽니다.');
    const previous = writing.get(file) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(async () => {
      await fs.mkdir(folder, { recursive: true });
      const temp = file + '.tmp';
      await fs.writeFile(temp, text, 'utf8');
      await fs.rename(temp, file);
    });
    writing.set(file, next);
    try { await next; } finally { if (writing.get(file) === next) writing.delete(file); }
    if (finished.has(run.status)) await prune().catch(() => {});
    return true;
  }

  let broken = [];
  async function list() {
    const names = await fs.readdir(folder).catch(() => []);
    const runs = [];
    for (const name of names) {
      if (!name.endsWith('.json') || !idPattern.test(name.slice(0, -5))) continue;
      const file = path.join(folder, name);
      let data = null;
      try { data = JSON.parse(await fs.readFile(file, 'utf8')); } catch {}
      if (data?.run?.id === name.slice(0, -5) && Array.isArray(data.run.steps)) {
        runs.push({ ...data.run, savedAt: data.savedAt });
        continue;
      }
      // 쓰는 중인 파일은 건드리지 않는다(임시 파일에 쓰고 이름을 바꾸므로 보통은 없다).
      if (writing.has(file)) continue;
      await fs.rename(file, file + '.broken').catch(() => {});
      if (!broken.includes(name)) broken.push(name);
    }
    return runs.sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
  }

  // 지금까지 읽지 못해 .broken으로 옮긴 파일 이름(읽으면 비운다).
  function problems() {
    const names = broken;
    broken = [];
    return names;
  }

  async function remove(id) {
    await fs.rm(fileOf(id), { force: true });
    return true;
  }

  // 끝난 실행은 최근 keep개만 남긴다(진행 중인 실행은 지우지 않는다).
  async function prune() {
    const done = (await list()).filter(run => finished.has(run.status));
    for (const run of done.slice(keep)) await remove(run.id);
  }

  return { save, list, remove, prune, problems };
}

module.exports = { createPipelineStore, idPattern };
