// 폴더 → 작업 트리 최상위와 git 폴더. git을 띄우는 값(수십 ms, 띄우는 동안 메인도 멈춘다)이 커서 한 번 확인한 답을 다시 쓴다.
// 다시 쓰기 전에 폴더부터 최상위까지를 파일 시스템에서 본다: 폴더가 그대로 있고, 사이에 새 .git이 없고, 최상위의 .git이 같은 것이어야 한다.
// 실패(저장소가 아님·권한)와, 링크를 거치는 등 이렇게 확인할 수 없는 폴더는 기억하지 않고 매번 git에 묻는다.
const fs = require('node:fs/promises');
const path = require('node:path');

const maxKnown = 200;
const missing = error => error.code === 'ENOENT' || error.code === 'ENOTDIR';

/** 최상위 .git의 정체. worktree와 하위 모듈의 .git은 git 폴더를 적은 파일이라 내용이 바뀐 것도 본다. */
async function gitMark(directory) {
  try {
    const entry = await fs.lstat(path.join(directory, '.git'));
    return [entry.ino, entry.birthtimeMs, entry.isFile() ? entry.size + ':' + entry.mtimeMs : ''].join('|');
  } catch (error) {
    if (missing(error)) return '';
    throw error;
  }
}

/** cwd가 root 아래의 진짜 폴더이고 그 사이에 다른 저장소가 없을 때만 최상위 .git의 표시를 준다. 아니면 null. */
async function stampOf(cwd, root) {
  const top = path.resolve(root).toLowerCase();
  try {
    for (let at = path.resolve(cwd); ; at = path.dirname(at)) {
      const inside = at.toLowerCase() !== top;
      const [entry, mark] = await Promise.all([fs.lstat(at), gitMark(at)]);
      if (!entry.isDirectory()) return null;
      if (!inside) return mark || null;
      if (mark || path.dirname(at) === at) return null;
    }
  } catch { return null; }
}

function createRepoPaths(git) {
  const known = new Map(); // cwd → { root, gitDir, stamp }
  const running = new Map(); // cwd → 지금 도는 확인

  async function ask(cwd) {
    const [root, gitDir] = (await git(cwd, ['rev-parse', '--show-toplevel', '--absolute-git-dir'])).trim().split(/\r?\n/);
    if (!root || !gitDir) throw new Error('Git 작업 폴더를 확인하지 못했습니다.');
    const stamp = await stampOf(cwd, root);
    if (stamp) {
      if (known.size >= maxKnown) known.delete(known.keys().next().value);
      known.set(cwd, { root, gitDir, stamp });
    }
    return { root, gitDir };
  }

  // waited: 겹친 확인을 이미 한 번 기다렸다. 그것이 실패했으면 줄 서지 않고 저마다 묻는다.
  async function find(cwd, waited) {
    const busy = waited ? null : running.get(cwd);
    if (busy) { await busy.catch(() => {}); return find(cwd, true); }
    const entry = known.get(cwd);
    if (entry) {
      if (await stampOf(cwd, entry.root) === entry.stamp) return { root: entry.root, gitDir: entry.gitDir };
      if (known.get(cwd) === entry) known.delete(cwd);
      if (!waited && running.has(cwd)) return find(cwd, false); // 확인하는 사이 다른 물음이 먼저 시작했다
    }
    const asked = ask(cwd);
    running.set(cwd, asked);
    try { return await asked; } finally { if (running.get(cwd) === asked) running.delete(cwd); }
  }
  /** @returns {Promise<{ root: string, gitDir: string }>} git이 거절하면 그 오류를 그대로 던진다. */
  const locate = cwd => find(cwd, false);
  return { locate };
}

module.exports = { createRepoPaths };
