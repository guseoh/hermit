// 실행 계약(설계 3.3·3.6): 이 실행을 누가 지휘하고, 무엇을 지켜야 하고, 그 가운데 무엇을 실제로 강제하는가.
// 담당은 agent-policy.mjs가, 검사는 dag.mjs가, 한도는 auto-repair.mjs가 정한다. 여기서는 정해진 것을 한곳에 모아 보이고, 지휘자가 아닌 실행을 건드리지 못하게 한다.
import { normalizeRepairLimit, repairUse } from './auto-repair.mjs';
import { goalsOf } from './goal-verification.mjs';

export const RUN_OWNERS = Object.freeze(['hermit', 'service', 'external']);
// 옛 저장본에는 지휘자가 없다. 그때는 Hermit 창만 실행을 만들었다. 모르는 값은 Hermit의 것으로 치지 않는다.
export const ownerOf = run => (run?.owner == null ? 'hermit' : RUN_OWNERS.includes(run.owner) ? run.owner : 'external');
/** 단계를 시작하거나 다시 시도하거나 고침 단계를 더할 수 있는가. 지휘자는 하나뿐이다(설계 3.1). */
export const commands = (run, who = 'hermit') => ownerOf(run) === who;
const OWNER_NAMES = { hermit: 'Hermit', service: '실행 서비스', external: '외부 하네스' };

const REASONS = { pinned: '직접 고정', 'project-role': '프로젝트 역할', role: '전역 역할', plan: '계획의 제안', default: '기본값' };
export function assignmentSource(node) {
  const given = node?.assignment;
  if (!given) return node?.pinned ? REASONS.pinned : '시작할 때 정함';
  if (given.reason === 'once') return '이번만 바꿈';
  if (given.pinned || node.pinned) return REASONS.pinned;
  const reason = String(given.reason ?? '');
  if (reason.startsWith('fallback:')) return '대체 규칙';
  return REASONS[reason] ?? '알 수 없음';
}

/**
 * 실행 전체의 규칙. enforced: 'before' 시작 전에 막는다, 'after' 끝난 뒤 위반을 찾아 멈춘다, 'none' 강제하지 않는다.
 * @returns {{ label: string, value: string, enforced: string }[]}
 */
export function runRules(run) {
  if (!run) return [];
  const nodes = run.nodes ?? [];
  const writes = nodes.filter(node => node.kind !== 'cli' && node.scope?.write?.length);
  const open = nodes.filter(node => node.kind !== 'cli' && node.role !== 'review' && !node.scope?.write?.length);
  const required = nodes.filter(node => node.verify?.required);
  const optional = nodes.filter(node => node.verify && !node.verify.required);
  const goals = goalsOf(run), limit = normalizeRepairLimit(run.repairLimit), use = repairUse(run);
  return [
    { label: '지휘', value: OWNER_NAMES[ownerOf(run)], enforced: 'before' },
    { label: '동시 실행', value: `${run.maxParallel ?? 1}개까지`, enforced: 'before' },
    // CLI가 파일을 쓰는 것을 미리 막지는 못한다. worktree로 나누고, 끝난 뒤 범위 밖 변경을 찾는다.
    { label: '쓰기 범위', value: writes.length ? `${writes.length}단계 지정${open.length ? ` · ${open.length}단계 제한 없음` : ''}` : '제한 없음', enforced: writes.length ? 'after' : 'none' },
    { label: '필수 검사', value: required.length ? [...new Set(required.map(node => node.verify.profile))].join(', ') : '없음', enforced: required.length ? 'after' : 'none' },
    ...(optional.length ? [{ label: '선택 검사', value: [...new Set(optional.map(node => node.verify.profile))].join(', '), enforced: 'after' }] : []),
    ...(nodes.some(node => node.role === 'review' && node.assignment?.provider === 'codex' && node.assignment.permission === 'plan') ? [{ label: '리뷰 권한', value: 'Codex 읽기 전용', enforced: 'before' }] : []),
    ...(goals.length ? [{ label: '병합 전 확인', value: `목표 ${goals.length}개`, enforced: 'before' }] : []),
    { label: '자동 고침', value: limit ? `${use.used}/${limit}번 씀${use.waiting ? ` · ${use.waiting}개 승인 대기` : ''}` : '끔', enforced: 'before' }
  ];
}
export const enforcedText = kind => ({ before: '시작 전에 막음', after: '끝난 뒤 확인', none: '강제 안 함' }[kind] ?? '알 수 없음');
