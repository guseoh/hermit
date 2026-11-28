// 병렬 비교 결과의 파일 단위 선별 병합(Cherry-pick).
// 여러 worktree에서 고른 파일만 대상 작업 폴더(원본 저장소 또는 특정 worktree)로 안전하게 복사/삭제한다.
const fs = require('node:fs/promises');
const path = require('node:path');

function safeRelative(file) {
  if (typeof file !== 'string' || !file.trim()) throw new Error('유효한 파일 경로가 아닙니다.');
  const normalized = file.replace(/\\/g, '/').replace(/^\/+/, '');
  if (path.isAbsolute(file) || /^[a-zA-Z]:/.test(file)) throw new Error('절대 경로는 허용되지 않습니다: ' + file);
  const parts = normalized.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || part === '.git' || part.includes('\0') || part.includes(':'))) {
    throw new Error('허용되지 않은 파일 경로입니다: ' + file);
  }
  return parts.join(path.sep);
}

function resolveInside(root, relative) {
  const base = path.resolve(root);
  const target = path.resolve(base, relative);
  const rel = path.relative(base, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('작업 폴더 밖의 경로입니다: ' + relative);
  }
  return target;
}

async function exists(file) {
  try { await fs.lstat(file); return true; } catch { return false; }
}

// selections: [{ sourceCwd, file }]
async function applyFileSelections(targetCwd, selections) {
  if (typeof targetCwd !== 'string' || !path.isAbsolute(targetCwd)) throw new Error('대상 폴더 경로가 필요합니다.');
  if (!Array.isArray(selections) || !selections.length) throw new Error('합칠 파일을 하나 이상 고르세요.');
  if (selections.length > 200) throw new Error('한 번에 최대 200개 파일까지 합칠 수 있습니다.');

  const targetRoot = await fs.realpath(targetCwd);
  const copied = [];
  const deleted = [];
  const skipped = [];

  for (const entry of selections) {
    if (!entry || typeof entry.sourceCwd !== 'string' || !path.isAbsolute(entry.sourceCwd)) {
      throw new Error('원본 폴더 경로가 필요합니다.');
    }
    const rel = safeRelative(entry.file);
    const sourceRoot = await fs.realpath(entry.sourceCwd);
    const display = rel.split(path.sep).join('/');
    if (sourceRoot.toLowerCase() === targetRoot.toLowerCase()) {
      skipped.push({ file: display, reason: '같은 폴더' });
      continue;
    }
    const src = resolveInside(sourceRoot, rel);
    const dst = resolveInside(targetRoot, rel);
    if (await exists(src)) {
      const stat = await fs.lstat(src);
      if (!stat.isFile()) {
        skipped.push({ file: display, reason: '일반 파일이 아님' });
        continue;
      }
      await fs.mkdir(path.dirname(dst), { recursive: true });
      await fs.copyFile(src, dst);
      copied.push(display);
    } else if (await exists(dst)) {
      await fs.rm(dst, { force: true });
      deleted.push(display);
    } else {
      skipped.push({ file: display, reason: '원본·대상 모두 없음' });
    }
  }
  return { copied, deleted, skipped };
}

module.exports = { safeRelative, resolveInside, applyFileSelections };
