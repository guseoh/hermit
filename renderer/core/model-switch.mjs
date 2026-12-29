// U4-B: 터미널 실행 중 모델 변경 가드, inputDirty 판정, 대화 기록 적용 확인(순수 함수).
// DOM 없이 node --test로 검증한다.

export const VALID_MODEL_RE = /^[A-Za-z0-9._:-]{1,64}$/;

// 실행 중인 Claude 터미널에 /model 명령을 지금 바로 보내도 안전한지 판정한다.
// runStatus가 done 또는 running(진행 중인 턴 없음)이고, waitKind가 없고, 사용자가 치다 만 글(inputDirty)이 없을 때만 true.
export function canSendModelSwitch({ runStatus = 'done', waitKind = null, inputDirty = false } = {}) {
  if (inputDirty) return false;
  if (waitKind) return false;
  return runStatus === 'done' || runStatus === 'running';
}

// 사용자가 터미널에 직접 입력한 키 데이터로 inputDirty 상태를 갱신한다.
// Enter(\r/\n), Ctrl+C(\x03), 단독 Esc(\x1b)가 오면 false로 초기화하고,
// 출력 가능한 글자(인쇄 가능 문자)가 들어오면 true로 둔다. 화살표·CSI 시퀀스는 상태를 바꾸지 않는다.
export function nextInputDirty(prev, data) {
  let dirty = Boolean(prev);
  if (typeof data !== 'string' || !data) return dirty;
  if (data === '\x1b') return false;
  // ANSI CSI / SS3 시퀀스(화살표, Home/End 등)는 입력 글자로 치지 않는다.
  const stripped = data
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1bO[ -~]/g, '');
  if (!stripped) return dirty;
  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    const code = ch.charCodeAt(0);
    if (ch === '\r' || ch === '\n' || ch === '\x03' || ch === '\x1b') {
      dirty = false;
    } else if (code >= 0x20 && code !== 0x7f) {
      dirty = true;
    }
  }
  return dirty;
}

// 전환을 보낸 뒤(sentAt)에 나온 근거만 읽는다. same(원한 것, 본 것)은 agents.js의 sameModel이다(같음 true·다름 false·모름 null).
//  answered: 새 응답에 적힌 모델을 봤다 / accepted: CLI가 바꿨다고 출력했다(아직 답하지 않았다) / null: 근거 없음
// 추론(effort)은 기록에 있을 때만 true·false이고, 없으면 null(모름)이다.
export function switchEvidence({ targetModel = null, targetEffort = null, sentAt = 0, session = null } = {}, same) {
  if (!session) return null;
  if (session.modelSource !== 'screen' && session.model && session.modelAt > sentAt) {
    const seen = session.effort?.toLowerCase() || null, want = targetEffort?.trim().toLowerCase() || null;
    return { stage: 'answered', model: session.model, same: targetModel ? same(targetModel, session.model) : true, effort: want && seen ? want === seen : null };
  }
  const said = session.lastModelSwitch;
  if (targetModel && said?.model && said.at > sentAt) return { stage: 'accepted', model: said.model, same: same(targetModel, said.model), effort: null };
  return null;
}

// 근거를 화면의 말로. 받았다는 것과 응답에서 확인한 것을 같은 말로 적지 않는다.
export function switchStatusText({ stage, model, same, effort }, { targetEffort = null } = {}, nameOf = value => value) {
  if (same === false) return { text: '요청과 다름 · 실제 ' + nameOf(model), kind: 'warn' };
  if (stage === 'accepted') return { text: same ? '변경됨 · 다음 요청부터' : nameOf(model) + '(으)로 변경됨 · 다음 요청부터', kind: 'info' };
  if (effort === false) return { text: '추론이 요청과 다름', kind: 'warn' };
  if (same === null) return { text: '응답 모델 ' + nameOf(model), kind: 'info' };
  if (targetEffort && effort === null) return { text: '모델 확인됨 · 추론은 기록에 없음', kind: 'info' };
  return { text: '✓ 적용 확인됨', kind: 'ok' };
}
