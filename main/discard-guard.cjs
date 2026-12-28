// 작업 트리 버리기는 선택한 파일이 실제 백업과 일치할 때만 허용한다.
const fs = require('node:fs/promises');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { git } = require('../changes.cjs');
const checkpoints = require('../checkpoints.cjs');

const taskId = '00000000-0000-0000-0000-000000000001';
const changed = () => new Error('파일이나 스테이지가 바뀌었습니다. 변경 목록을 다시 확인하세요.');

async function inspect(root, file) {
  const full = path.resolve(root, file);
  const rel = path.relative(root, full);
  if (!rel || rel.startsWith('..' + path.sep) || path.isAbsolute(rel) || rel === '..' ||
      file.split(/[\\/]/).some(part => !part || part === '.' || part === '..' || part.toLowerCase() === '.git')) {
    throw new Error('파일 경로를 확인하세요.');
  }
  // 파일이 지워진 경우도 상위 폴더가 링크인지 확인한다.
  let parent = root;
  for (const part of file.split('/').slice(0, -1)) {
    parent = path.join(parent, part);
    const item = await fs.lstat(parent).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    if (!item) break;
    if (!item.isDirectory() || item.isSymbolicLink()) throw new Error('연결된 폴더에서는 변경을 버릴 수 없습니다.');
  }
  const stat = await fs.lstat(full).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
  if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw new Error('일반 파일의 변경만 버릴 수 있습니다.');
  const index = await git(root, ['ls-files', '--stage', '-z', '--', file]);
  if (index && !/^100(?:644|755) [a-f0-9]+ 0\t[^\0]+\0$/.test(index)) throw new Error('스테이지 상태를 확인하세요.');
  const [oid, raw] = stat ? await Promise.all([git(root, ['hash-object', '--', file]),
    git(root, ['hash-object', '--no-filters', '--', file])]) : [null, null];
  return { index, oid: oid?.trim() ?? null, raw: raw?.trim() ?? null, modified: stat?.mtimeMs, size: stat?.size, mode: stat?.mode, ino: stat?.ino };
}

const undoEntries = new Map();
const active = new Set();
const copies = new Set();
process.once('exit', () => {
  const sync = require('node:fs');
  for (const dir of copies) {
    try { sync.rmSync(path.join(dir, 'original'), { force: true }); sync.rmdirSync(dir); }
    catch (error) { console.warn('복구용 파일 정리 실패', error.code); }
  }
});

async function preview(root, file, kind) {
  const before = await inspect(root, file);
  if (kind === 'new' ? before.index || !before.oid : kind !== 'unstaged' || !before.index) throw changed();
  return { root, file, kind, before };
}

async function backup({ root, file, before }) {
  let snap;
  try {
    snap = await checkpoints.createCheckpoint(root, taskId, file);
    if (!snap?.ref || !checkpoints.validRef(taskId, snap.ref)) throw new Error('체크포인트가 없습니다.');
    const entry = await git(root, ['ls-tree', '-z', snap.ref, '--', file]);
    const saved = /^100(?:644|755) blob ([a-f0-9]+)\t/.exec(entry)?.[1];
    if (before.oid ? before.oid !== saved : entry !== '') throw new Error('백업에 이 파일의 상태가 없습니다.');
  } catch (cause) {
    throw new Error('백업을 확인하지 못해 변경을 버리지 않았습니다. ' + cause.message, { cause });
  }
  if (JSON.stringify(before) !== JSON.stringify(await inspect(root, file))) throw changed();
  return snap.ref;
}

async function exclusive(root, file, run) {
  const key = path.resolve(root, file).toLowerCase();
  if (active.has(key)) throw new Error('이 파일을 처리하고 있습니다.');
  active.add(key);
  try { return await run(); } finally { active.delete(key); }
}

// Git의 clean 필터·자동 줄바꿈 변환 전 원본을 짧은 복구 시간 동안만 둔다.
async function release(dir) {
  if (!dir) return;
  try {
    await fs.rm(path.join(dir, 'original'), { force: true });
    await fs.rmdir(dir);
    copies.delete(dir);
  } catch (error) { console.warn('복구용 파일 정리 실패', error.code); }
}

async function discard(root, file, kind, expected, apply) {
  return exclusive(root, file, async () => {
    const target = await preview(root, file, kind);
    if (expected && JSON.stringify(expected) !== JSON.stringify(target)) throw changed();
    const backupRef = await backup(target);
    const dir = target.before.raw ? await fs.mkdtemp(path.join(os.tmpdir(), 'hermit-undo-')) : null;
    try {
      if (dir) {
        copies.add(dir);
        const copy = path.join(dir, 'original');
        await fs.copyFile(path.join(root, file), copy, fs.constants.COPYFILE_EXCL);
        if ((await git(root, ['hash-object', '--no-filters', '--', copy])).trim() !== target.before.raw) throw changed();
      }
      if (JSON.stringify(target.before) !== JSON.stringify(await inspect(root, file))) throw changed();
      await apply();
      const after = await inspect(root, file);
      const undoId = randomUUID();
      const timer = setTimeout(() => { undoEntries.delete(undoId); void release(dir); }, 60000);
      timer.unref();
      undoEntries.set(undoId, { ...target, dir, after, timer });
      return { backupRef, backupTaskId: taskId, undoId };
    } catch (error) { await release(dir); throw error; }
  });
}

async function undo(undoId) {
  const entry = undoEntries.get(undoId);
  if (!entry) throw new Error('복구 시간이 만료됐거나 이미 처리한 요청입니다.');
  const { root, file, before, after, dir, timer } = entry;
  return exclusive(root, file, async () => {
    undoEntries.delete(undoId);
    clearTimeout(timer);
    try {
      const copy = dir && path.join(dir, 'original');
      if (copy && (await git(root, ['hash-object', '--no-filters', '--', copy])).trim() !== before.raw) throw changed();
      if (JSON.stringify(await inspect(root, file)) !== JSON.stringify(after) || before.index !== after.index) throw changed();
      if (!copy) await fs.unlink(path.join(root, file));
      else await fs.copyFile(copy, path.join(root, file), after.oid ? 0 : fs.constants.COPYFILE_EXCL);
      return { file, ok: true };
    } finally { await release(dir); }
  });
}

module.exports = { preview, discard, undo };
