// 터미널 목록의 브랜치: git을 실행하지 않고 .git/HEAD 파일만 읽는다(터미널마다 프롬프트가 바뀔 때 불리므로 가볍게).
//  - 폴더에서 위로 올라가며 .git을 찾는다. 폴더면 그 안의 HEAD, 파일(worktree·서브모듈)이면 "gitdir: <경로>"의 HEAD.
//  - 결과: { root, branch } 또는 null(저장소가 아님). 분리된 HEAD는 커밋 앞 7자.
const fs = require('node:fs/promises');
const path = require('node:path');

function branchFromHead(text) {
  const value = String(text ?? '').trim();
  const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(value);
  if (ref) return ref[1];
  return /^[0-9a-f]{7,40}$/i.test(value) ? value.slice(0, 7) : '';
}

async function gitHead(cwd) {
  if (typeof cwd !== 'string' || !cwd || !path.isAbsolute(cwd)) return null;
  let folder = path.resolve(cwd);
  for (let depth = 0; depth < 40; depth++) {
    const dotGit = path.join(folder, '.git');
    const stat = await fs.stat(dotGit).catch(() => null);
    if (stat) {
      let gitDir = dotGit;
      if (stat.isFile()) {
        const pointer = /^gitdir:\s*(.+)$/m.exec(await fs.readFile(dotGit, 'utf8').catch(() => ''));
        if (!pointer) return null;
        gitDir = path.resolve(folder, pointer[1].trim());
      }
      const head = await fs.readFile(path.join(gitDir, 'HEAD'), 'utf8').catch(() => null);
      return head === null ? null : { root: folder, branch: branchFromHead(head) };
    }
    const parent = path.dirname(folder);
    if (parent === folder) return null;
    folder = parent;
  }
  return null;
}

module.exports = { gitHead, branchFromHead };
