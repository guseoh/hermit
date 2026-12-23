// 변경 수의 정본(F5): 왼쪽 목록·변경 탭·관제·상태줄·정리 확인이 모두 이 셈을 쓴다. 비교 기준은 HEAD → 작업 트리다.
//  - 파일: 경로마다 하나. 같은 파일의 staged·unstaged는 한 개로 세고, 새 폴더 안의 파일도 하나씩 센다.
//  - 줄: 기준과 마지막 내용의 차이. 중간에 넣었다 지운 줄은 세지 않는다. 새 글 파일은 모든 줄이 추가다.
//  - 바이너리와 너무 큰 새 파일은 줄 수를 모른다. 0줄로 적지 않고 몇 개인지 따로 돌려준다.
const fs = require('node:fs/promises');
const path = require('node:path');

const emptyTree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const maxFileBytes = 1024 * 1024;
const maxNewFiles = 400;
const cache = new Map(); // 전체 경로 → { stamp, added }. 바뀌지 않은 새 파일은 다시 읽지 않는다.

function parseNumstat(output) {
  const counts = new Map();
  const tokens = output.split('\0');
  for (let index = 0; index < tokens.length; index++) {
    const [added, removed, file] = tokens[index].split('\t');
    if (removed === undefined) continue;
    const name = file || tokens[(index += 2)];
    if (name) counts.set(name, { added: added === '-' ? null : Number(added), removed: removed === '-' ? null : Number(removed) });
  }
  return counts;
}

// 새 파일의 줄 수. null은 바이너리, undefined는 읽지 못했거나 너무 큼.
async function newFileLines(file) {
  let info;
  try { info = await fs.lstat(file); } catch { return undefined; }
  if (info.isSymbolicLink()) return 1; // Git은 링크를 대상 경로 한 줄로 저장한다
  if (!info.isFile() || info.size > maxFileBytes) return undefined;
  const stamp = info.mtimeMs + ':' + info.size;
  const known = cache.get(file);
  if (known?.stamp === stamp) return known.added;
  let added;
  try {
    const data = await fs.readFile(file);
    if (data.subarray(0, 8000).includes(0)) added = null;
    else {
      added = 0;
      for (let at = data.indexOf(10); at >= 0; at = data.indexOf(10, at + 1)) added++;
      if (data.length && data.at(-1) !== 10) added++;
    }
  } catch { return undefined; }
  if (cache.size > 5000) cache.clear();
  cache.set(file, { stamp, added });
  return added;
}

// 새 파일 항목에 줄 수를 붙인다. 너무 많으면 앞의 것만 읽고 나머지는 모름으로 둔다.
async function countNewFiles(root, files) {
  const fresh = files.filter(file => file.kind === 'new').slice(0, maxNewFiles);
  for (let index = 0; index < fresh.length; index += 32) {
    await Promise.all(fresh.slice(index, index + 32).map(async file => {
      const added = await newFileLines(path.join(root, file.name));
      if (added !== undefined) Object.assign(file, { added, removed: added === null ? null : 0 });
    }));
  }
}

// files: changes.status()의 항목. 겹치는 항목이 없으면 항목 합이 곧 답이라 git을 더 부르지 않는다.
async function changeTotals(git, root, files) {
  const names = new Set(files.map(file => file.name));
  const tracked = files.filter(file => file.kind !== 'new');
  const overlaps = tracked.length !== new Set(tracked.map(file => file.name)).size || tracked.some(file => file.kind === 'conflict');
  const stats = new Map();
  if (overlaps) {
    const args = base => ['diff', base, '--numstat', '-z', '--no-ext-diff', '--no-textconv'];
    const net = await git(root, args('HEAD')).catch(() => git(root, args(emptyTree))).then(parseNumstat, () => null);
    // 넣었다 되돌려 결과가 같은 파일은 이 목록에 없다. 파일로는 세고 줄은 0이다.
    for (const file of tracked) stats.set(file.name, net ? net.get(file.name) ?? { added: 0, removed: 0 } : {});
  } else for (const file of tracked) stats.set(file.name, file);
  for (const file of files) if (file.kind === 'new') stats.set(file.name, file);
  const totals = { files: names.size, added: 0, removed: 0, binary: 0, unknown: 0 };
  for (const { added, removed } of stats.values()) {
    if (added === null) totals.binary++;
    else if (!Number.isFinite(added)) totals.unknown++;
    else { totals.added += added; totals.removed += removed ?? 0; }
  }
  return totals;
}

module.exports = { changeTotals, countNewFiles, parseNumstat };
