// 실행 탭의 '지침'(v3 3.2, 7단계): 발견됨 → 전달됨 → 적용 확인. 펼칠 때만 대화 기록을 읽는다.
import { el, icon } from '../ui/morph.mjs';
import { spanText } from '../core/side-model.mjs';

const words = {
  sent: ['done', '전달됨', '지금 파일과 같은 글이 이 대화의 기록에 있습니다'],
  changed: ['waiting', '전달 뒤 바뀜', '이 대화는 옛 내용을 받았습니다. 새 대화를 시작하거나 에이전트에게 다시 읽게 하세요'],
  differs: ['idle', '내용이 다름', '기록에 남은 글이 파일과 다릅니다. 일부만 전달되었거나 CLI가 글을 바꿔 넣었을 수 있습니다'],
  none: ['idle', '기록 없음', '파일은 있지만 이 대화의 기록에서 찾지 못했습니다'],
  unknown: ['idle', '확인 불가', '대화 기록이 없어 전달되었는지 알 수 없습니다'],
  unreadable: ['failed', '읽지 못함', '파일을 열지 못했습니다']
};
const scopes = { project: '프로젝트', global: '사용자', memory: '자동 메모리', other: '그 밖' };
let open = false;
let now = { key: null, data: null, error: null, busy: false };

export const specOf = item => {
  const run = item.pane?.runId ? liveRuns.get(item.pane.runId) : null;
  return { provider: item.agent, id: run?.session ?? item.pane?.session?.id ?? item.task?.sessionId ?? item.task?.threadId ?? null, cwd: item.cwd };
};
async function load(spec, key, redraw) {
  now = { key, data: null, error: null, busy: true };
  redraw();
  const result = await api.instructionTrace(spec).then(data => ({ data }), error => ({ error: window.ipcMessage?.(error) ?? error.message }));
  if (now.key !== key) return; // 기다리는 사이 다른 대화로 갔다
  now = { key, data: result.data ?? null, error: result.error ?? null, busy: false };
  redraw();
}

function line(file) {
  const [state, name, why] = words[file.state] ?? words.unknown;
  const when = file.at ? spanText(Date.now() - file.at, { ago: true }) : '';
  return el('li', { data: { state: file.state }, title: [file.path, why, file.error].filter(Boolean).join('\n') },
    el('span', { class: 'rp-mark', data: { state } }, icon({ done: 'check', waiting: 'alert', failed: 'alert' }[state] ?? 'file')),
    el('span', {}, file.label, el('small', {}, ' ' + (scopes[file.scope] ?? ''))),
    el('small', {}, [name, when].filter(Boolean).join(' · ')));
}

export function instructionBox(item, redraw) {
  if (!window.hermitFeatures?.isOn('instructionView') || !item.cwd || !window.hermitAgents?.isAgent(item.agent)) return null;
  const spec = specOf(item), key = JSON.stringify(spec);
  if (open && now.key !== key) queueMicrotask(() => { if (open && now.key !== key) load(spec, key, redraw); });
  const shown = open && now.key === key ? now : null;
  const files = shown?.data?.files ?? [];
  const sent = files.filter(file => file.state === 'sent').length;
  const toggle = el('button', { class: 'rp-fold', 'aria-expanded': String(open), data: { act: 'instructions' } }, icon('chevron'), '지침');
  const body = !open ? [] : shown?.error ? [el('p', { class: 'rp-empty' }, '지침을 확인하지 못했습니다: ' + shown.error)]
    : !shown || shown.busy ? [el('p', { class: 'rp-empty' }, '대화 기록에서 찾는 중…')]
    : [files.length ? el('ol', { class: 'rp-steps rp-instructions' }, files.map(line)) : el('p', { class: 'rp-empty' }, '이 폴더에 적용될 지침 파일이 없습니다.'),
      el('p', { class: 'rp-note' }, !shown.data.recorded ? '이 CLI는 지침 기록을 남기지 않아 전달 여부를 확인할 수 없습니다.' : !shown.data.conversation ? '이 대화의 기록 파일을 아직 찾지 못했습니다.' : '지침을 실제로 따랐는지는 CLI가 알려 주지 않아 확인할 수 없습니다.')];
  return el('section', { class: 'rp-box', data: { key: 'instructions' } },
    el('h3', {}, toggle, open && files.length ? el('small', {}, `발견 ${files.length} · 전달 ${sent}`) : null,
      open && shown && !shown.busy ? el('button', { class: 'nx-icon rp-again', data: { act: 'instructions-again' }, title: '다시 확인', 'aria-label': '지침 다시 확인' }, icon('refresh')) : null),
    ...body);
}

export function handleInstructionAct(act, item, redraw) {
  if (act === 'instructions') open = !open;
  else if (act === 'instructions-again') { const spec = specOf(item); load(spec, JSON.stringify(spec), redraw); return true; }
  else return false;
  redraw();
  return true;
}
