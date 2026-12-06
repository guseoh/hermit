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

export function createPromptQueue() {
  const queues = new Map(); // paneId -> Array<entry>
  const paused = new Set(); // paneId
  let seq = 1;

  function ensure(paneId) {
    if (!queues.has(paneId)) queues.set(paneId, []);
    return queues.get(paneId);
  }

  function enqueue(paneId, { text, attachments = [] }) {
    if (!paneId) return null;
    const clean = String(text ?? '').trim();
    if (!clean && !attachments.length) return null;
    const item = {
      id: 'q-' + (seq++),
      text: clean,
      attachments: [...attachments],
      createdAt: Date.now()
    };
    ensure(paneId).push(item);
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
    if (!arr.length) paused.delete(paneId);
    return true;
  }

  function clear(paneId) {
    if (!paneId) return;
    queues.delete(paneId);
    paused.delete(paneId);
  }

  function isPaused(paneId) {
    return paused.has(paneId);
  }

  function setPaused(paneId, value) {
    if (!paneId) return;
    if (value) paused.add(paneId);
    else paused.delete(paneId);
  }

  // 패인 상태가 바뀔 때 호출: waiting/failed이면 안전 일시정지, done/idle이면 다음 대기 항목을 꺼낸다.
  function nextReady(paneId, state) {
    if (!paneId) return { action: 'none' };
    const arr = queues.get(paneId);
    if (!arr || !arr.length) {
      paused.delete(paneId);
      return { action: 'none' };
    }
    if (state === 'waiting' || state === 'failed') {
      const newlyPaused = !paused.has(paneId);
      paused.add(paneId);
      return newlyPaused ? { action: 'paused', reason: state } : { action: 'none' };
    }
    if (paused.has(paneId)) return { action: 'none' };
    if (state === 'done' || state === 'idle') {
      const item = arr.shift();
      return { action: 'dispatch', item };
    }
    return { action: 'none' };
  }

  return { enqueue, list, remove, clear, isPaused, setPaused, nextReady };
}
