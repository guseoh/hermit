// 작업 이름의 정본(F9·설계 4.4): 직접 지은 이름 → 첫 요청의 첫 줄 → 에이전트 이름. 에이전트와 프로젝트는 이름에 붙이지 않고 표식으로 보인다.
const ALIAS = { claude: 'claude(?: code)?', codex: 'codex(?: cli)?', agy: '(?:antigravity|agy)', shell: '셸' };
const ANY = '(?:' + Object.values(ALIAS).join('|') + ')';
const HANDOFF = /^\[Hermit 인계\]/;

// 예전 앱은 인계하거나 새 worktree를 만들 때마다 이름 뒤에 에이전트를 덧붙였다("csforge · Antigravity · Codex").
// 앱이 만든 이름이 확실하고(인계·worktree, 또는 '폴더 이름 · 에이전트' 꼴) 맨 끝이 그 작업 자신의 에이전트일 때만 걷어 낸다.
// 사용자가 지은 이름(named)은 그대로다.
export function stripAgentSuffix(task) {
  const name = String(task?.name ?? '').trim();
  if (task?.named || !ALIAS[task?.provider]) return name;
  const own = new RegExp(`^(.+?)(?: · ${ANY})* · ${ALIAS[task.provider]}( \\d+)?$`, 'i').exec(name);
  const folder = String(task.cwd ?? '').replace(/[\\/]+$/, '').split(/[\\/]/).at(-1).toLowerCase();
  const byApp = task.handoffFrom || task.worktree || (own && folder && own[1].toLowerCase() === folder);
  return own && byApp ? own[1] + (own[2] ?? '') : name;
}

// 저장본을 읽을 때 한 번 거른다. 두 번 읽어도 같고, 원래 글은 legacyName에 남는다.
export function cleanTaskNames(tasks) {
  let changed = 0;
  for (const task of tasks) {
    const name = stripAgentSuffix(task);
    if (!name || name === task.name) continue;
    task.legacyName ??= task.name;
    task.name = name;
    changed++;
  }
  return changed;
}

// 요청 글 → 한 줄 이름. 마크다운 기호·명령 접두사를 걷어 내고 40자 안에서 단어 경계로 자른다. 인계 글은 이름이 아니다.
export function nameFromPrompt(text) {
  const line = String(text ?? '').split('\n').map(item => item.trim()).find(Boolean) ?? '';
  if (HANDOFF.test(line)) return '';
  const clean = line.replace(/^(?:[#>*\-+]+|\d+[.)]|\/\w+)\s*/, '').replace(/[`*_~]/g, '').replace(/\s+/g, ' ').trim();
  if ([...clean].length <= 40) return clean;
  const cut = [...clean].slice(0, 40).join('');
  const space = cut.lastIndexOf(' ');
  return (space >= 20 ? cut.slice(0, space) : cut).trimEnd() + '…';
}

if (typeof window !== 'undefined') window.hermitWorkName = { stripAgentSuffix, cleanTaskNames, nameFromPrompt };
