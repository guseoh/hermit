// 대화에서 읽던 자리(이어 읽기). 화면 맨 위에 걸친 차례의 ID와 그 안에서 내려온 비율만 둔다. 글은 저장하지 않는다.
// 픽셀 자리는 폭이나 접힘이 바뀌면 어긋나므로 쓰지 않는다. 맨 끝을 보고 있었으면 저장한 자리가 없는 것과 같다.
import { durationText } from './time-format.mjs';
import { STATE_NAMES } from './state-names.mjs';

export const PLACES_KEY = 'hermit-chat-places-v1';
export const MAX_PLACES = 100;
const valid = row => Array.isArray(row) && Boolean(row[0]) && typeof row[0] === 'string' && Boolean(row[1]) && typeof row[1] === 'string' && row[2] >= 0 && row[2] <= 1;

/** 저장한 글 → [[대화 ID, 차례 ID, 비율], …]. 최근에 읽은 대화가 앞이다. 깨진 값은 버린다. */
export function readPlaces(text) {
  try {
    const rows = JSON.parse(text || '[]');
    return Array.isArray(rows) ? rows.filter(valid).slice(0, MAX_PLACES) : [];
  } catch { return []; }
}
/** 자리를 맨 앞에 둔다. place가 null이면(맨 끝을 봄) 지운다. */
export function keepPlace(rows, id, place) {
  const rest = rows.filter(row => row[0] !== id);
  return (id && place ? [[id, place.turn, place.at], ...rest] : rest).slice(0, MAX_PLACES);
}
export function placeOf(rows, id) {
  const row = rows.find(item => item[0] === id);
  return row ? { turn: row[1], at: row[2] } : null;
}
/** 맨 위에 걸친 차례. boxes: [{ id, top, height }] 위에서 아래 순서, top: 지금 스크롤 자리. */
export function placeAt(boxes, top) {
  const box = boxes.find(item => item.height > 0 && item.top + item.height > top);
  return box ? { turn: box.id, at: Math.round(Math.min(1, Math.max(0, (top - box.top) / box.height)) * 10000) / 10000 } : null;
}
/** 저장한 자리의 스크롤 값. 그 차례가 사라졌으면 null(맨 끝으로 간다). */
export function placeTop(boxes, place) {
  const box = place && boxes.find(item => item.id === place.turn);
  return box ? Math.round(box.top + box.height * place.at) : null;
}

export const QUIET_MS = 180000;
const minutes = ms => Math.floor(ms / 60000);
const span = ms => (ms >= 60000 ? ` · ${minutes(ms)}분` : '');
const ENDS = { done: STATE_NAMES.done, error: STATE_NAMES.failed, aborted: STATE_NAMES.aborted };
/**
 * 위로 올라가 읽는 동안 '아래로' 단추에 적는 한 줄. 관찰한 것만 말한다: 소식이 없는 것은 실패가 아니다.
 * asking: 답할 것이 있음, busy: 차례가 도는 중, doing: 지금 도는 도구의 글, doingAt·startedAt·lastAt: 도구·차례가 시작한 때와 마지막 소식,
 * end: 그사이 끝난 차례 { status, ms }.
 */
export function nowLine({ asking = false, busy = false, doing = '', doingAt = 0, startedAt = 0, lastAt = 0, end = null, now = Date.now() } = {}) {
  if (asking) return '답할 것이 있습니다';
  if (busy) {
    if (doing) return doing + (doingAt ? span(now - doingAt) : '');
    if (lastAt && now - lastAt >= QUIET_MS) return `${minutes(now - lastAt)}분째 소식 없음`;
    return STATE_NAMES.working + (startedAt ? span(now - startedAt) : '');
  }
  if (end && ENDS[end.status]) return ENDS[end.status] + (end.ms >= 1000 ? ' · ' + durationText(end.ms) : '');
  return '새 내용';
}
