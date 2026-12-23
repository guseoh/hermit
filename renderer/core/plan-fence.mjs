// U5: 리드 답의 ```hermit-plan 펜스(계획 JSON) 읽기와 리드 지시문.
// 펜스는 assistant 글에서만 찾는다(사용자 입력·시스템 턴·Issue 인용은 호출하는 쪽이 넘기지 않는다).
// DOM 없이 node --test로 검증한다.

export const PLAN_LANG = 'hermit-plan';
export const MAX_PLAN_BYTES = 32 * 1024;

const openPattern = /^ {0,3}(`{3,}|~{3,})[ \t]*hermit-plan[ \t]*$/;

// 마지막 hermit-plan 펜스. 닫히지 않았으면(스트리밍 중) open: true.
export function findPlanFence(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  let found = null;
  for (let i = 0; i < lines.length; i++) {
    const open = openPattern.exec(lines[i]);
    if (!open) continue;
    const marker = open[1];
    const close = new RegExp('^ {0,3}' + (marker[0] === '`' ? '`' : '~') + '{' + marker.length + ',}[ \\t]*$');
    let end = -1;
    for (let j = i + 1; j < lines.length; j++) if (close.test(lines[j])) { end = j; break; }
    if (end < 0) { found = { raw: lines.slice(i + 1).join('\n'), open: true }; break; }
    found = { raw: lines.slice(i + 1, end).join('\n'), open: false };
    i = end;
  }
  return found;
}

// 32비트 FNV-1a 두 번(씨앗이 다름) → 16자리 hex. 같은 계획을 두 번 시작하지 않게 비교하는 데만 쓴다.
export function planHash(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const fnv = seed => {
    let hash = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
  };
  return fnv(0x811c9dc5) + fnv(0x01000193 ^ 0x5bd1e995);
}

// 반환: { ok: true, plan, raw, hash } | { ok: false, error, raw? }
// error: 'none'(펜스 없음) | 'incomplete'(아직 닫히지 않음) | 그 밖의 읽을 수 있는 문장.
export function parsePlanFence(text) {
  const fence = findPlanFence(text);
  if (!fence) return { ok: false, error: 'none' };
  if (fence.open) return { ok: false, error: 'incomplete', raw: fence.raw };
  const raw = fence.raw.trim();
  if (new TextEncoder().encode(raw).length > MAX_PLAN_BYTES) return { ok: false, error: '계획이 32KB를 넘습니다.', raw };
  let data;
  try { data = JSON.parse(raw); }
  catch (error) { return { ok: false, error: 'JSON을 읽지 못했습니다: ' + String(error?.message ?? error).slice(0, 160), raw }; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, error: '계획은 JSON 객체여야 합니다.', raw };
  if (data.version !== undefined && data.version !== 1) return { ok: false, error: '지원하지 않는 계획 버전입니다: ' + String(data.version).slice(0, 20), raw };
  if (!Array.isArray(data.nodes)) return { ok: false, error: '계획에 nodes 배열이 없습니다.', raw };
  if (data.goals !== undefined && !Array.isArray(data.goals)) return { ok: false, error: '계획의 goals는 배열이어야 합니다.', raw };
  const plan = {
    version: 1,
    goal: String(data.goal ?? '').trim().slice(0, 2000),
    ...(Number.isInteger(data.maxParallel) ? { maxParallel: data.maxParallel } : {}),
    ...(data.goals?.length ? { goals: data.goals } : {}),
    nodes: data.nodes
  };
  return { ok: true, plan, raw, hash: planHash(plan) };
}

// 리드 지시문. Claude는 --append-system-prompt로, 그 밖의 CLI는 첫 턴 앞에 붙인다.
// providers: 쓸 수 있는 CLI id, profiles: 이 폴더 실행 프로필 이름, roles: [{ id, title }].
export function leadInstructions({ providers = [], profiles = [], roles = [] } = {}) {
  const list = items => (items.length ? items.join(', ') : '(없음)');
  return [
    '## Hermit 리드 지시',
    '당신은 Hermit의 리드다. 코드를 직접 고치지 말고, 저장소를 읽어 일을 나누는 계획만 낸다.',
    '계획은 답의 끝에 아래 형식의 펜스 하나로 낸다. 사용자가 계획 카드에서 승인해야 실행된다. 계획을 고쳐 달라는 요청을 받으면 펜스 전체를 다시 낸다.',
    '```' + PLAN_LANG,
    JSON.stringify({
      version: 1,
      goal: '전체 목표 한 줄',
      maxParallel: 2,
      nodes: [
        { id: 'db-schema', title: '스키마 추가', role: 'implement', instruction: '무엇을 어떻게', scope: { write: ['db/**'] }, dependsOn: [], verify: { profile: '단위 테스트' } },
        { id: 'api', title: 'API', role: 'implement', instruction: '...', scope: { write: ['src/api/**', 'test/api/**'] }, dependsOn: ['db-schema'] }
      ]
    }, null, 2),
    '```',
    '규칙:',
    '- 노드는 1–12개. id는 소문자·숫자·하이픈(최대 40자)이고 서로 달라야 한다.',
    '- 노드마다 scope.write(저장소 기준 상대 glob)를 적는다. 동시에 돌 수 있는 노드끼리 범위가 겹치지 않게 나눈다.',
    '- dependsOn은 앞 노드의 결과(커밋)가 필요할 때만 적는다. 순환은 안 된다.',
    '- provider·model은 꼭 필요할 때만 적는다. 생략하면 Hermit의 역할별 정책이 정한다.',
    '- 각 노드는 자기 worktree에서 일하고 끝나기 전에 커밋한다. 리뷰·분석만 하는 노드는 scope.write를 빈 배열로 둔다.',
    `쓸 수 있는 CLI: ${list(providers)}`,
    '필수 검사에는 verify.required=true와 사용 가능한 verify.profile을 함께 지정한다. 필수 검사 노드는 건너뛸 수 없다.',
    '전체 결과에 걸 조건은 goals에 적는다(없으면 생략): {"id":"tests","type":"profilePassed","profile":"단위 테스트"}, {"id":"doc","type":"artifactExists","path":"docs/api.md"}, {"id":"look","type":"manualReview","prompt":"화면 확인"}. 셸 명령은 적을 수 없다. 모두 확인되기 전에는 병합되지 않는다.',
    `실행 프로필(verify.profile에 쓸 수 있는 이름): ${list(profiles)}`,
    `역할(role): ${list(roles.map(role => role.id + (role.title ? `(${role.title})` : '')))}`
  ].join('\n');
}
