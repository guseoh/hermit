// Markdown 노트 파일 저장 IPC(main/ipc/notes.cjs, ui-stage-13 §8):
// 모든 노트는 사용자가 지정한 노트 폴더(또는 미지정 시 앱 데이터의 notes-pending/)의 .md 파일로 원자적 저장한다.
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function sanitizeFileName(title) {
  const cleaned = String(title ?? '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '')
    .slice(0, 80)
    .trim();
  return cleaned || '제목 없는 노트';
}

function isInside(parent, target) {
  if (!parent || !target) return false;
  const rel = path.relative(path.resolve(parent), path.resolve(target));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function uniqueMdPath(folder, title) {
  const base = sanitizeFileName(title);
  let candidate = path.join(folder, base + '.md');
  for (let n = 2; n < 1000; n++) {
    try {
      await fs.access(candidate);
      candidate = path.join(folder, `${base} ${n}.md`);
    } catch {
      return candidate;
    }
  }
  return path.join(folder, `${base}-${randomUUID().slice(0, 6)}.md`);
}

async function atomicWrite(filePath, text) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = filePath + '.tmp-' + randomUUID().slice(0, 8);
  await fs.writeFile(tmp, text, 'utf8');
  await fs.rename(tmp, filePath);
  const stat = await fs.stat(filePath);
  return stat.mtimeMs;
}

function createNotesService({ userDataDir, trashItem = async p => fs.rm(p, { force: true }) }) {
  const configPath = path.join(userDataDir, 'notes-config.json');
  const pendingDir = path.join(userDataDir, 'notes-pending');
  const allowedExternal = new Set();

  async function readConfig() {
    try {
      const data = JSON.parse(await fs.readFile(configPath, 'utf8'));
      return { folder: typeof data?.folder === 'string' && data.folder.trim() ? data.folder.trim() : '' };
    } catch {
      return { folder: '' };
    }
  }

  async function writeConfig(cfg) {
    await fs.mkdir(userDataDir, { recursive: true });
    await fs.writeFile(configPath, JSON.stringify({ folder: cfg.folder || '' }, null, 2), 'utf8');
  }

  async function activeFolder() {
    const cfg = await readConfig();
    return cfg.folder || pendingDir;
  }

  async function assertAllowed(filePath) {
    if (!filePath || typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
      throw new Error('유효한 파일 경로가 아닙니다.');
    }
    const resolved = path.resolve(filePath);
    if (!resolved.toLowerCase().endsWith('.md')) throw new Error('Markdown(.md) 파일만 다룰 수 있습니다.');
    const cfg = await readConfig();
    if (isInside(pendingDir, resolved)) return resolved;
    if (cfg.folder && isInside(cfg.folder, resolved)) return resolved;
    if (allowedExternal.has(resolved.toLowerCase())) return resolved;
    throw new Error('노트 폴더 밖의 파일에는 접근할 수 없습니다.');
  }

  function allowExternal(filePath) {
    if (typeof filePath === 'string' && path.isAbsolute(filePath)) {
      allowedExternal.add(path.resolve(filePath).toLowerCase());
    }
  }

  async function getFolder() {
    const cfg = await readConfig();
    return { folder: cfg.folder, pendingDir };
  }

  async function setFolder(folder) {
    const clean = typeof folder === 'string' && folder.trim() ? path.resolve(folder.trim()) : '';
    if (clean) await fs.mkdir(clean, { recursive: true });
    await writeConfig({ folder: clean });
    return { folder: clean, pendingDir };
  }

  async function listNotes() {
    const folder = await activeFolder();
    try {
      const entries = await fs.readdir(folder, { withFileTypes: true });
      const results = [];
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
        const full = path.join(folder, entry.name);
        try {
          const [stat, content] = await Promise.all([fs.stat(full), fs.readFile(full, 'utf8')]);
          const firstLine = content.split(/\r?\n/).find(l => l.trim())?.trim().slice(0, 120) ?? '';
          results.push({
            file: full,
            name: entry.name.replace(/\.md$/i, ''),
            firstLine,
            mtimeMs: stat.mtimeMs,
            size: stat.size
          });
        } catch {}
      }
      results.sort((a, b) => b.mtimeMs - a.mtimeMs);
      return { folder, isPending: folder === pendingDir, notes: results };
    } catch {
      return { folder, isPending: folder === pendingDir, notes: [] };
    }
  }

  async function readNote(filePath) {
    const resolved = await assertAllowed(filePath);
    const [stat, text] = await Promise.all([fs.stat(resolved), fs.readFile(resolved, 'utf8')]);
    return {
      file: resolved,
      name: path.basename(resolved).replace(/\.md$/i, ''),
      text,
      mtimeMs: stat.mtimeMs
    };
  }

  async function writeNote({ file, suggestedTitle, text = '', expectedMtimeMs, force = false } = {}) {
    const content = String(text ?? '');
    let target;
    let created = false;
    if (file) {
      target = await assertAllowed(file);
      if (!force && Number.isFinite(expectedMtimeMs)) {
        try {
          const stat = await fs.stat(target);
          if (stat.mtimeMs > expectedMtimeMs + 50) {
            const diskText = await fs.readFile(target, 'utf8');
            if (diskText !== content) {
              return { conflict: true, file: target, diskMtimeMs: stat.mtimeMs, diskText };
            }
          }
        } catch {}
      }
    } else {
      const folder = await activeFolder();
      await fs.mkdir(folder, { recursive: true });
      target = await uniqueMdPath(folder, suggestedTitle);
      created = true;
    }
    const mtimeMs = await atomicWrite(target, content);
    return {
      conflict: false,
      created,
      file: target,
      name: path.basename(target).replace(/\.md$/i, ''),
      mtimeMs
    };
  }

  async function renameNote({ file, newTitle }) {
    const resolved = await assertAllowed(file);
    const dir = path.dirname(resolved);
    const desired = path.join(dir, sanitizeFileName(newTitle) + '.md');
    if (desired.toLowerCase() === resolved.toLowerCase()) {
      const stat = await fs.stat(resolved);
      return { file: resolved, name: path.basename(resolved).replace(/\.md$/i, ''), mtimeMs: stat.mtimeMs };
    }
    const target = await uniqueMdPath(dir, newTitle);
    await fs.rename(resolved, target);
    if (allowedExternal.has(resolved.toLowerCase())) {
      allowedExternal.delete(resolved.toLowerCase());
      allowedExternal.add(target.toLowerCase());
    }
    const stat = await fs.stat(target);
    return { file: target, name: path.basename(target).replace(/\.md$/i, ''), mtimeMs: stat.mtimeMs };
  }

  async function trashNote(filePath) {
    const resolved = await assertAllowed(filePath);
    await trashItem(resolved);
    return { ok: true, file: resolved };
  }

  async function migrateDrafts({ folder, drafts = [] } = {}) {
    const dest = path.resolve(folder);
    await fs.mkdir(dest, { recursive: true });
    let moved = 0;
    const files = [];
    // 1. notes-pending/의 임시 노트 옮기기
    try {
      const entries = await fs.readdir(pendingDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
        const src = path.join(pendingDir, entry.name);
        const target = await uniqueMdPath(dest, entry.name.replace(/\.md$/i, ''));
        await fs.rename(src, target).catch(async () => {
          await fs.copyFile(src, target);
          await fs.rm(src, { force: true });
        });
        moved++;
        files.push(target);
      }
    } catch {}
    // 2. 기존 localStorage 초안(파일 연결 없는 것) 옮기기
    for (const draft of Array.isArray(drafts) ? drafts : []) {
      if (!draft || draft.file || !String(draft.text ?? '').trim()) continue;
      const target = await uniqueMdPath(dest, draft.name || '제목 없는 노트');
      await atomicWrite(target, String(draft.text));
      moved++;
      files.push(target);
    }
    return { moved, files };
  }

  return { getFolder, setFolder, listNotes, readNote, writeNote, renameNote, trashNote, migrateDrafts, allowExternal };
}

module.exports = context => {
  const { handle, app, shell, dialog, getWindow } = context;
  let service = null;
  const getService = () => (service ??= createNotesService({
    userDataDir: app.getPath('userData'),
    trashItem: filePath => shell.trashItem(filePath)
  }));

  handle('notes-folder-get', () => getService().getFolder());
  handle('notes-folder-set', folder => getService().setFolder(folder));
  handle('notes-folder-pick', async () => {
    const result = await dialog.showOpenDialog(getWindow(), {
      title: '노트 폴더 선택',
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return getService().setFolder(result.filePaths[0]);
  });
  handle('note-list', () => getService().listNotes());
  handle('note-read', filePath => getService().readNote(filePath));
  handle('note-write', payload => getService().writeNote(payload));
  handle('note-rename', payload => getService().renameNote(payload));
  handle('note-trash', filePath => getService().trashNote(filePath));
  handle('note-migrate-drafts', payload => getService().migrateDrafts(payload));
  handle('note-allow-external', filePath => { getService().allowExternal(filePath); return true; });
};

module.exports.createNotesService = createNotesService;
module.exports.sanitizeFileName = sanitizeFileName;
