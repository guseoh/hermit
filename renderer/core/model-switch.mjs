// U4-B: 터미널 실행 중 모델 변경 가드, inputDirty 판정, 대화 기록 적용 확인(순수 함수).
// DOM 없이 node --test로 검증한다.

export const VALID_MODEL_RE = /^[A-Za-z0-9._:-]{1,64}$/;
export const VALID_EFFORT_VALUES = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);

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

// U3 세션 리더의 대화 기록에서 모델 변경이 확인됐는지 판정한다.
// ① 로컬 명령 출력("Set model to …")이 전송 시각 이후 기록됨
// ② assistant의 model이 기준 모델에서 대상 모델로 바뀜
export function didModelSwitchConfirm({ targetModel, baselineModel = null, baselineSwitchAt = 0, session = null } = {}) {
  if (!session || typeof targetModel !== 'string' || !targetModel.trim()) return false;
  const target = targetModel.trim().toLowerCase();
  const sw = session.lastModelSwitch;
  if (sw && Number.isFinite(sw.at) && sw.at > (baselineSwitchAt || 0)) {
    return true;
  }
  if (typeof session.model === 'string' && session.model) {
    const cur = session.model.toLowerCase();
    const base = typeof baselineModel === 'string' ? baselineModel.toLowerCase() : '';
    if (cur !== base && (cur === target || cur.includes(target))) return true;
  }
  return false;
}

// E3: 재개 재시작 뒤 세션 기록에서 새 모델 또는 추론 수준이 확인됐는지 판정한다.
export function didConfigSwitchConfirm({
  targetModel = null,
  targetEffort = null,
  baselineModel = null,
  baselineSwitchAt = 0,
  session = null
} = {}) {
  if (!session) return false;
  if (targetModel && typeof targetModel === 'string' && targetModel.trim()) {
    const target = targetModel.trim().toLowerCase();
    if (didModelSwitchConfirm({ targetModel, baselineModel, baselineSwitchAt, session })) return true;
    if (typeof session.model === 'string' && session.model.toLowerCase().includes(target)) return true;
    return false;
  }
  if (targetEffort && typeof targetEffort === 'string' && targetEffort.trim()) {
    if (typeof session.effort === 'string' && session.effort.toLowerCase() === targetEffort.trim().toLowerCase()) return true;
    if (Number.isFinite(session.updatedAt) && session.updatedAt > (baselineSwitchAt || 0) && session.model) return true;
    return false;
  }
  return Boolean(session.sessionId || session.model);
}
