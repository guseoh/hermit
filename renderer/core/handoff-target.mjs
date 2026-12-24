// 이어받을 대상(에이전트·모델·추론)의 규칙. DOM 없이 node --test로 검사한다.
// 모델을 앱이 추천하거나 고르지 않는다. 처음 값은 사용자가 그 에이전트로 지난번 이어받을 때 고른 값뿐이다.
import efforts from './efforts.cjs';
import { VALID_MODEL_RE } from './model-switch.mjs';

export const HANDOFF_AGENTS = Object.freeze(['claude', 'codex', 'agy']);

// 저장해 둔 지난번 값({ codex: { model, effort } }). 틀린 항목은 그 에이전트만 버린다. null은 'CLI 기본값'을 골랐다는 뜻이다.
export function normalizeTargets(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const id of HANDOFF_AGENTS) {
    const item = raw[id];
    if (!item || typeof item !== 'object' || (item.model != null && !(typeof item.model === 'string' && VALID_MODEL_RE.test(item.model)))) continue;
    out[id] = { model: item.model ?? null, effort: efforts.isEffort(id, item.effort) ? item.effort : null };
  }
  return out;
}

// 고른 값을 모델 목록(main/model-catalog.cjs의 결과)에 맞춘다. 바꾼 것이 있으면 note에 까닭을 적는다.
// 목록이 아직 없으면 그대로 둔다. CLI가 준 목록(source 'cli')에 없을 때만 사라진 모델로 본다.
export function checkTarget({ provider, model = null, effort = null, catalog = null }) {
  const notes = [];
  const entry = model ? catalog?.models?.find(item => item.id === model) ?? null : null;
  if (model && catalog?.source === 'cli' && (!entry || entry.removed)) {
    notes.push(`모델(${model})을 목록에서 찾지 못해 CLI 기본값으로 바꿨습니다.`);
    model = null;
  }
  // CLI 기본 모델이 무엇을 받는지는 모르므로 흔한 단계만 남긴다.
  const levels = model ? entry?.efforts : efforts.effortChoices(provider);
  if (effort && Array.isArray(levels) && !levels.includes(effort)) {
    notes.push(`${model ? '고른 모델이' : 'CLI 기본 모델이'} 받는 추론 수준에 '${efforts.effortLabel(effort)}'이(가) 없어 CLI 기본값으로 바꿨습니다.`);
    effort = null;
  }
  return { model, effort, note: notes.join(' ') };
}

export const modelName = (provider, model, displayModel) => (model ? String(displayModel?.(provider, model) || model).replace(/ · 별칭$/, '') : '');
export function targetDetail({ provider, model, effort }, displayModel) {
  if (!model && !effort) return 'CLI 기본값';
  return [modelName(provider, model, displayModel) || 'CLI 기본 모델', effort && '추론 ' + efforts.effortLabel(effort)].filter(Boolean).join(' · ');
}

// 배너 단추와 자동 전환 예고에 붙일 지난번 값. 고른 적이 없으면 빈 글이다.
export const lastDetail = (provider, targets, displayModel) => {
  const last = targets?.[provider];
  return last?.model || last?.effort ? targetDetail({ provider, ...last }, displayModel) : '';
};

// 한도에 걸렸을 때 자동으로 넘길지. blocked: 넘길 수 있지만 사용자가 고른 모델을 지키려고 멈춘 경우(배너에 적는다).
export function autoSwitchPlan({ source, enabled, hasAvailable, recommended, done = false }) {
  if (!enabled || !hasAvailable || !recommended || done) return { run: false, blocked: false };
  return keepsModel(source) ? { run: false, blocked: true } : { run: true, blocked: false };
}

// 새 작업에 넣을 칸. lastModel은 지난번 값을 그대로 썼을 때만 적는다. 없거나 지금 모델과 다르면 사용자가 고른 모델이다(옛 작업도 그렇게 읽는다).
export function taskTarget(target) {
  if (!target) return {};
  return {
    ...(target.model ? { model: target.model, ...(target.from === 'last' ? { lastModel: target.model } : {}) } : {}),
    ...(target.effort ? { effort: target.effort } : {})
  };
}
// 사용자가 모델을 직접 고른 작업인가. 한도 자동 전환은 이런 작업을 넘기지 않는다.
export const keepsModel = task => Boolean(task?.model && task.model !== task.lastModel);
// 이미 만든 작업이 쓰던 값을 그대로 다시 넘길 때.
export const targetOf = task => ({ model: task?.model ?? null, effort: task?.effort ?? null, from: keepsModel(task) ? 'user' : 'last' });

const FIELD = { model: '모델', effort: '추론 수준', permission: '권한' };
const REASON = { unsupported: '이 CLI가 받지 않는 값', invalid: '형식이 올바르지 않은 값', unknown: 'CLI가 받는지 확인하지 못함' };
// main/launch-values.cjs가 돌려준 dropped를 한 줄로.
export function droppedText(dropped) {
  if (!Array.isArray(dropped) || !dropped.length) return '';
  const names = dropped.map(item => `${FIELD[item.field] ?? item.field}(${item.field === 'effort' ? efforts.effortLabel(item.value) : item.value})`);
  const last = dropped.at(-1).field;
  return `요청한 ${names.join(', ')}${last === 'model' ? '로' : '으로'} 시작하지 못함 · ${REASON[dropped[0].reason] ?? REASON.unknown}`;
}

if (typeof window !== 'undefined') window.hermitHandoffTarget = { checkTarget, taskTarget, targetOf, keepsModel, droppedText, targetDetail, modelName };
