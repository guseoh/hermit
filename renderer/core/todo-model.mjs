// 할 일(설계 N-7): 아직 시작하지 않은 일. 제목·설명·프로젝트만 둔다(이슈 관리 도구가 되지 않게 담당·기한·상태는 두지 않는다).
// 시작하면 작업이 되고 목록에서 빠진다. 작업 템플릿(N-2)의 첫 요청을 합치는 규칙도 여기 있다.
export const todoKey = 'hermit-todos-v1';
export const MAX_TODOS = 300;
const line = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function normalizeTodo(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  const title = line(raw.title, 200), folder = String(raw.folder ?? '').trim().slice(0, 400);
  if (!title || !folder) return null;
  return { id: /^[\w-]{1,60}$/.test(raw.id ?? '') ? raw.id : 'todo-' + now.toString(36), title, note: String(raw.note ?? '').trim().slice(0, 4000), folder, createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : now };
}
export function normalizeTodos(raw) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).map(item => normalizeTodo(item)).filter(item => item && !seen.has(item.id) && seen.add(item.id)).slice(0, MAX_TODOS);
}
const key = folder => String(folder ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
export const todosIn = (todos, folder) => todos.filter(item => key(item.folder) === key(folder));

/** 에이전트에게 보낼 글: 제목, 그 아래 설명. */
export const todoPrompt = todo => [todo.title, todo.note].filter(Boolean).join('\n\n');

/** 템플릿의 첫 요청에 할 일을 합친다. {할 일} 자리가 있으면 거기에, 없으면 뒤에 붙인다. */
export function mergeRequest(template, text) {
  const base = String(template ?? '').trim(), own = String(text ?? '').trim();
  if (/\{할 일\}/.test(base)) return base.replaceAll('{할 일}', () => own).trim();
  return [base, own].filter(Boolean).join('\n\n');
}
export const templateHasSlot = template => /\{할 일\}/.test(String(template ?? ''));
/** 프로필이 준비까지 담고 있으면 작업 템플릿이다(첫 요청·새 worktree·여러 단계 순서 가운데 하나라도). */
export const isTemplate = profile => Boolean(profile && !profile.builtIn && (profile.prompt || profile.worktree || profile.presetId));
