// 실행 탭의 '하위 에이전트': 이 대화가 띄운 에이전트의 이름과 끝났는지. 펼쳐 둔 동안만 기록을 읽는다.
import { el, icon } from '../ui/morph.mjs';
import { spanText } from '../core/side-model.mjs';

const AGAIN_MS = 3000; // 펼쳐 둔 채 실행 탭이 다시 그려질 때, 이보다 오래된 목록이면 다시 읽는다
let open = false;
let now = { key: '', data: null, error: '', busy: false, at: 0 };

async function load(spec, key, redraw) {
  now = { ...(now.key === key ? now : { data: null, error: '' }), key, busy: true, at: Date.now() };
  const result = await window.workbench.subagentList(spec).then(data => ({ data, error: '' }), error => ({ data: null, error: window.ipcMessage?.(error) ?? error.message }));
  if (now.key !== key) return; // 기다리는 사이 다른 대화로 갔다
  const changed = JSON.stringify([now.data, now.error]) !== JSON.stringify([result.data, result.error]);
  now = { key, ...result, busy: false, at: now.at };
  if (changed) redraw();
}

function line(agent) {
  const done = agent.state === 'done', moved = Number.isFinite(agent.lastAt) ? spanText(Date.now() - agent.lastAt, { ago: true }) : '';
  const took = done && agent.startedAt && agent.lastAt > agent.startedAt ? spanText(agent.lastAt - agent.startedAt) : '';
  return el('li', { data: { key: agent.id, state: done ? 'done' : 'idle' }, title: [agent.name, agent.model, done ? '끝났습니다. 잘됐는지는 기록에 없습니다' : 'CLI가 끝났다고 적지 않았습니다. 하는 중이거나 멈췄을 수 있습니다'].filter(Boolean).join('\n') },
    el('span', { class: 'rp-mark' }, icon(done ? 'check' : 'agents')),
    el('span', {}, agent.name || '이름 없음', el('small', {}, ' ' + [agent.type, agent.background ? '뒤에서' : ''].filter(Boolean).join(' · '))),
    el('small', {}, done ? ['끝남', took].filter(Boolean).join(' · ') : ['확인 안 됨', moved && '마지막 활동 ' + moved].filter(Boolean).join(' · ')));
}

/** spec: { provider, id }. 기록을 읽을 줄 아는 CLI(Claude)의 대화에만 보인다. */
export function subagentBox(spec, redraw) {
  if (spec?.provider !== 'claude' || !spec.id) return null;
  const key = spec.provider + ':' + spec.id, mine = now.key === key;
  if (open && !(mine && (now.busy || Date.now() - now.at < AGAIN_MS))) queueMicrotask(() => { if (open && !(now.key === key && now.busy)) load(spec, key, redraw); });
  const data = open && mine ? now.data : null, agents = data?.agents ?? [], left = agents.filter(agent => agent.state !== 'done').length;
  const body = !open ? [] : mine && now.error ? [el('p', { class: 'rp-empty' }, '목록을 읽지 못했습니다: ' + now.error)]
    : !data ? [el('p', { class: 'rp-empty' }, '대화 기록에서 찾는 중…')]
    : !data.conversation ? [el('p', { class: 'rp-empty' }, '이 대화의 기록 파일을 아직 찾지 못했습니다.')]
    : !agents.length ? [el('p', { class: 'rp-empty' }, '이 대화가 띄운 하위 에이전트가 없습니다.')]
    : [el('ol', { class: 'rp-steps rp-subagents' }, agents.map(line)), data.more ? el('p', { class: 'rp-note' }, `오래된 ${data.more}개는 보이지 않습니다.`) : null];
  return el('section', { class: 'rp-box', data: { key: 'subagents' } },
    el('h3', {}, el('button', { class: 'rp-fold', 'aria-expanded': String(open), data: { act: 'subagents' } }, icon('chevron'), '하위 에이전트'),
      agents.length ? el('small', {}, left ? `${agents.length + data.more}개 · 확인 안 됨 ${left}` : `${agents.length + data.more}개`) : null,
      data ? el('button', { class: 'nx-icon rp-again', data: { act: 'subagents-again' }, title: '다시 확인', 'aria-label': '하위 에이전트 다시 확인' }, icon('refresh')) : null),
    ...body.filter(Boolean));
}

export function handleSubagentAct(act, redraw) {
  if (act === 'subagents') open = !open;
  else if (act === 'subagents-again') now = { ...now, at: 0 };
  else return false;
  redraw();
  return true;
}
