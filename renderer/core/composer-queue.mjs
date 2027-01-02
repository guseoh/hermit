// M2: 스마트 컴포저 순수 로직 — @멘션·/슬래시 트리거 파서, 프롬프트 프리셋, 패인별 프롬프트 대기열(Queue).
// DOM 없이 node --test로 검증하며, M3 네이티브 채팅 UI에서도 동일 모듈을 재사용한다.

export const presetsStorageKey = 'hermit-composer-presets-v1';

export const defaultSlashPresets = Object.freeze([
  { id: 'review', command: '/review', label: '변경사항 리뷰', desc: '현재 Git 변경분의 버그·회귀·보안 검토', prompt: '현재 Git 변경사항을 버그, 회귀 위험, 보안 관점에서 검토하고 핵심 개선점을 정리해 줘.' },
  { id: 'fix-error', command: '/fix-error', label: '최근 에러 수정', desc: '방금 실패한 명령 에러 원인 분석·수정', prompt: '방금 실패한 명령의 에러 원인을 분석하고 수정한 뒤 검증까지 진행해 줘.' },
  { id: 'test', command: '/test', label: '테스트 작성·실행', desc: '변경 코드의 회귀 테스트 추가 및 실행', prompt: '변경한 코드에 대한 핵심 테스트를 작성하고 실행 결과를 알려 줘.' },
  { id: 'commit', command: '/commit', label: '커밋 메시지 요약', desc: '변경 내용 분석 후 한국어 커밋 메시지 제안', prompt: '현재 Git 변경사항을 요약하고 명확한 한국어 커밋 메시지를 제안해 줘.' },
  { id: 'explain', command: '/explain', label: '구조 설명', desc: '핵심 구조와 데이터 흐름 요약', prompt: '관련 코드의 핵심 구조와 데이터 흐름을 간결하게 설명해 줘.' }
]);

export function detectTrigger(text, cursorPos) {
  const src = String(text ?? '');
  const pos = Math.max(0, Math.min(src.length, Number.isFinite(cursorPos) ? cursorPos : src.length));
  const before = src.slice(0, pos);

  // 1) 슬래시 명령: 입력 맨 앞의 /token
  const slashMatch = /^\/([^\s]*)$/.exec(before);
  if (slashMatch) {
    return { kind: 'slash', start: 0, end: pos, query: slashMatch[1] };
  }

  // 2) @멘션: 시작 또는 공백 뒤의 @token
  const mentionMatch = /(?:^|\s)@([^\s]*)$/.exec(before);
  if (mentionMatch) {
    const atIndex = before.lastIndexOf('@');
    return { kind: 'mention', start: atIndex, end: pos, query: mentionMatch[1] };
  }

  return null;
}

export function composePayload(text, attachments = []) {
  const body = String(text ?? '').trim();
  const files = (Array.isArray(attachments) ? attachments : [])
    .map(item => (typeof item === 'string' ? item : item?.path))
    .filter(Boolean);
  if (!files.length) return body;
  const suffix = files.map(p => '@' + p).join(' ');
  return body ? `${body}\n\n${suffix}` : suffix;
}

// 작업 세션 패인(task 연결)은 turns-queue 하나만 자동 전송을 맡고, 일반 터미널은 composer-queue가 맡는다.
export function queueOwnerForPane(pane) {
  return pane?.tab?.task?.id ? 'turns-queue' : 'composer';
}

/**
 * 대기열이 스스로 다음 요청을 보내도 되는지 볼 때의 상태. 상태 신호(OSC 7501)만으로 안 완료·유휴는 근거로 쓰지 않는다.
 * 훅이나 입력이 알려 주는 실행이면 그 알림을 기다리고, 아무 알림도 없는 실행이면 신호가 없을 때처럼 화면으로 본다.
 */
export function sendingState(state, run, screenState = null) {
  if (run?.evidence !== 'osc') return state;
  return run.hook || (run.turn && run.turn.source !== 'osc') ? 'working' : screenState ?? 'idle';
}

export function createPromptQueue() {
  const queues = new Map();  // paneId -> Array<entry>
  const paused = new Set();  // paneId
  const sending = new Map(); // paneId -> itemId (보내는 중 중복 dispatch 방지)
  const held = new Map();    // paneId -> itemId (고치는 중. 저장하지 않는다)
  let seq = 1;

  function ensure(paneId) {
    if (!queues.has(paneId)) queues.set(paneId, []);
    return queues.get(paneId);
  }

  function makeItem({ text, attachments = [], meta = null }) {
    const clean = String(text ?? '').trim();
    if (!clean && !attachments.length) return null;
    return {
      id: 'q-' + (seq++),
      text: clean,
      attachments: [...attachments],
      ...(meta ? { meta } : {}),
      createdAt: Date.now()
    };
  }

  function enqueue(paneId, entry) {
    if (!paneId) return null;
    const item = makeItem(entry ?? {});
    if (!item) return null;
    ensure(paneId).push(item);
    return item;
  }

  function enqueueFront(paneId, entry) {
    if (!paneId) return null;
    const item = makeItem(entry ?? {});
    if (!item) return null;
    ensure(paneId).unshift(item);
    return item;
  }

  function list(paneId) {
    return paneId && queues.has(paneId) ? [...queues.get(paneId)] : [];
  }

  function remove(paneId, id) {
    if (!paneId || !queues.has(paneId)) return false;
    const arr = queues.get(paneId);
    const idx = arr.findIndex(item => item.id === id);
    if (idx < 0) return false;
    arr.splice(idx, 1);
    if (sending.get(paneId) === id) sending.delete(paneId);
    if (held.get(paneId) === id) held.delete(paneId);
    if (!arr.length) paused.delete(paneId);
    return true;
  }

  const free = (paneId, id) => (sending.get(paneId) === id ? null : queues.get(paneId)?.find(item => item.id === id) ?? null);
  /** 고치는 동안 그 글 앞에서 멈춘다. id가 null이면 푼다. 이미 보내는 중이면 거절한다. */
  function hold(paneId, id) {
    if (!id) { held.delete(paneId); return true; }
    if (!free(paneId, id)) return false;
    held.set(paneId, id);
    return true;
  }
  /** 글만 바꾼다. 자리와 첨부는 그대로다. 빈 글이나 보내는 중인 글은 바꾸지 않는다. */
  function replace(paneId, id, { text }) {
    const item = free(paneId, id), clean = String(text ?? '').trim();
    if (!item || (!clean && !item.attachments.length)) return null;
    item.text = clean;
    return item;
  }
  /** 차례를 기다리지 않고 꺼낸다. 보내지 못하면 putBack으로 제자리에 돌려놓는다. */
  function take(paneId, id) {
    const item = free(paneId, id);
    if (!item) return null;
    const index = queues.get(paneId).indexOf(item);
    remove(paneId, id);
    return { item, index };
  }
  function putBack(paneId, taken) {
    const list = ensure(paneId);
    if (!list.includes(taken.item)) list.splice(Math.min(taken.index, list.length), 0, taken.item);
  }

  function clear(paneId) {
    if (!paneId) return;
    queues.delete(paneId);
    paused.delete(paneId);
    sending.delete(paneId);
    held.delete(paneId);
  }

  function isPaused(paneId) {
    return paused.has(paneId);
  }

  function setPaused(paneId, value) {
    if (!paneId) return;
    if (value) paused.add(paneId);
    else paused.delete(paneId);
  }

  function isSending(paneId, id) {
    return id ? sending.get(paneId) === id : sending.has(paneId);
  }

  // 전송에 성공한 뒤에만 맨 앞 항목을 뺀다(사이에 목록이 바뀌어 맨 앞이 다르면 빼지 않는다).
  function ack(paneId, itemId) {
    if (!paneId) return false;
    if (sending.get(paneId) === itemId) sending.delete(paneId);
    const arr = queues.get(paneId);
    if (!arr || !arr.length || arr[0].id !== itemId) return false;
    arr.shift();
    if (!arr.length) paused.delete(paneId);
    return true;
  }

  // 전송에 실패하면 항목을 그대로 남기고 전송 중 표시를 푼다(기본으로 일시정지).
  function fail(paneId, itemId, { pause = true } = {}) {
    if (!paneId) return;
    if (!itemId || sending.get(paneId) === itemId) sending.delete(paneId);
    if (pause && queues.get(paneId)?.length) paused.add(paneId);
  }

  // 패인 상태가 바뀔 때 호출: waiting/failed이면 안전 일시정지, done/idle이면 꺼내지 않고 맨 앞 항목만 돌려준다.
  function nextReady(paneId, state) {
    if (!paneId) return { action: 'none' };
    const arr = queues.get(paneId);
    if (!arr || !arr.length) {
      paused.delete(paneId);
      sending.delete(paneId);
      return { action: 'none' };
    }
    if (state === 'waiting' || state === 'failed') {
      const newlyPaused = !paused.has(paneId);
      paused.add(paneId);
      return newlyPaused ? { action: 'paused', reason: state } : { action: 'none' };
    }
    if (paused.has(paneId) || sending.has(paneId) || held.get(paneId) === arr[0].id) return { action: 'none' };
    if (state === 'done' || state === 'idle') {
      const item = arr[0];
      sending.set(paneId, item.id);
      return { action: 'dispatch', item };
    }
    return { action: 'none' };
  }

  return { enqueue, enqueueFront, list, remove, hold, replace, take, putBack, clear, isPaused, setPaused, isSending, ack, fail, nextReady };
}
