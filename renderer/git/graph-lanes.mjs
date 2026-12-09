// G5 커밋 그래프의 레인 계산(순수 함수). 입력은 화면 순서(위가 최신)의 커밋 [{ hash, parents: [...] }].
// 레인(열)은 한 번 정해지면 옮기지 않는다. 비면 다음 커밋이 다시 쓴다.
// 행마다 선분을 돌려준다. y는 0(행 위), 0.5(커밋 점), 1(행 아래)이다.
//   - 지나가는 레인: (j,0) → (j,1)
//   - 이 커밋으로 들어오는 레인: (j,0) → (col,0.5)
//   - 부모로 나가는 선: (col,0.5) → (k,1)
// 목록 안에 없는 부모(필터나 200개 제한)는 아래로 계속 내려가다가 목록 끝에서 끊긴다.

export function computeLanes(commits) {
  const lanes = [];
  const rows = [];
  let width = 0;
  const free = () => { const index = lanes.indexOf(null); return index >= 0 ? index : lanes.length; };
  for (const commit of Array.isArray(commits) ? commits : []) {
    const hash = String(commit?.hash ?? '');
    const parents = Array.isArray(commit?.parents) ? commit.parents.filter(Boolean).map(String) : [];
    const before = lanes.slice();
    let col = lanes.indexOf(hash);
    if (col < 0) col = free();
    const segments = [];
    for (let j = 0; j < before.length; j++) {
      if (before[j] === null || before[j] === undefined) continue;
      if (before[j] === hash) { segments.push({ x1: j, y1: 0, x2: col, y2: 0.5, lane: j }); lanes[j] = null; }
    }
    lanes[col] = parents[0] ?? null;
    const targets = parents.length ? [col] : [];
    for (const parent of parents.slice(1)) {
      let k = lanes.indexOf(parent);
      if (k < 0) { k = free(); lanes[k] = parent; }
      targets.push(k);
    }
    for (let j = 0; j < before.length; j++) {
      if (before[j] === null || before[j] === undefined || before[j] === hash) continue;
      segments.push({ x1: j, y1: 0, x2: j, y2: 1, lane: j });
    }
    for (const k of targets) segments.push({ x1: col, y1: 0.5, x2: k, y2: 1, lane: k === col ? col : k });
    while (lanes.length && lanes.at(-1) === null) lanes.pop();
    width = Math.max(width, col + 1, lanes.length, before.length);
    rows.push({ hash, col, segments, merge: parents.length > 1, root: !parents.length });
  }
  return { rows, width };
}

// "HEAD -> main, origin/main, tag: v1" → [{ kind, name }]. remotes: 원격 이름 목록(feature/x 같은 로컬 브랜치와 구분).
export function parseRefs(decoration, remotes = ['origin']) {
  const remote = name => remotes.some(item => name.startsWith(item + '/'));
  const refs = [];
  for (const raw of String(decoration ?? '').split(',').map(part => part.trim()).filter(Boolean)) {
    if (raw.startsWith('HEAD -> ')) { refs.push({ kind: 'head', name: 'HEAD' }, { kind: 'branch', name: raw.slice(8), current: true }); continue; }
    if (raw === 'HEAD') { refs.push({ kind: 'head', name: 'HEAD' }); continue; }
    if (raw.startsWith('tag: ')) { refs.push({ kind: 'tag', name: raw.slice(5) }); continue; }
    if (raw.endsWith('/HEAD')) continue;
    refs.push({ kind: remote(raw) ? 'remote' : 'branch', name: raw });
  }
  return refs;
}

// 불러온 목록 안에서 찾기: 해시 앞부분, 제목, 작성자, ref 이름(대소문자 무시).
export function matchCommit(commit, query) {
  const text = String(query ?? '').trim().toLowerCase();
  if (!text) return true;
  if (String(commit?.hash ?? '').toLowerCase().startsWith(text)) return true;
  const fields = [commit?.subject, commit?.author, ...(commit?.refs ?? []).map(ref => ref.name)];
  return fields.some(field => String(field ?? '').toLowerCase().includes(text));
}

if (typeof window !== 'undefined') window.hermitGraphLanes = { computeLanes, parseRefs, matchCommit };
