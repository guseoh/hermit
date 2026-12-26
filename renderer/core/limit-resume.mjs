// 한도 회복 알림(v3 7단계, 기본 꺼짐)의 규칙. 풀렸다고 확인한 것과 시각만 지난 것을 나눠 말한다. 저절로 보내지 않는다.
const CLOCK = /^\s*(\d{1,2}):(\d{2})\s*(am|pm)?/i;
const DATED = /^\s*([A-Z][a-z]{2}) (\d{1,2})(?:st|nd|rd|th), (\d{4}) (.+)$/; // Codex: Dec 23rd, 2026 1:26 PM
const MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec';
const FULL = 98;

/** 풀릴 시각(ms). 다 쓴 창의 초기화 시각이 먼저이고, 없으면 CLI가 말한 시각. 모르면 null. */
export function recoveryAt(entry, resetText, now = Date.now()) {
  const ends = [entry?.session, entry?.weekly].filter(win => win?.usedPercent >= FULL && Number.isFinite(win.resetsAt)).map(win => win.resetsAt * 1000).filter(at => at > now);
  if (ends.length) return Math.max(...ends);
  const dated = DATED.exec(String(resetText ?? '')), month = dated ? MONTHS.indexOf(dated[1]) / 3 : 0;
  if (!Number.isInteger(month) || month < 0) return null;
  const found = CLOCK.exec(dated?.[4] ?? String(resetText ?? ''));
  if (!found) return null;
  let hour = Number(found[1]);
  const half = found[3]?.toLowerCase();
  if (Number(found[2]) > 59 || hour > (half ? 12 : 23) || (half && hour < 1)) return null;
  if (half) hour = (hour % 12) + (half === 'pm' ? 12 : 0);
  if (dated) {
    const day = new Date(Number(dated[3]), month, Number(dated[2]), hour, Number(found[2])).getTime();
    return day > now ? day : null;
  }
  const at = new Date(now);
  at.setHours(hour, Number(found[2]), 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return at.getTime();
}

export const limitWaitsKey = 'hermit-limit-waits-v1';
const KEEP_MS = 8 * 86400000; // 가장 긴 한도가 한 주다
/** 저장해 둔 기다림. 알아볼 수 없거나 오래된 것은 버리고, 모르는 값은 풀렸다고 읽지 않는다. */
export function readLimitWaits(raw, now = Date.now()) {
  let list;
  try { list = JSON.parse(raw ?? '[]'); } catch { return []; }
  if (!Array.isArray(list)) return [];
  return list.filter(entry => /^(task|tab|chat):./.test(entry?.key) && typeof entry.provider === 'string' && entry.hitAt <= now && entry.hitAt > now - KEEP_MS)
    .map(({ key, provider, hitAt, at, next, ready }) => ({ key, provider, hitAt, at: Number.isFinite(at) ? at : null, next: Number.isFinite(next) ? next : now, ready: ['recovered', 'passed'].includes(ready) ? ready : '' }));
}

const RETRY_MS = 10 * 60 * 1000;
/**
 * recovered: 한도에 걸린 뒤 조회한 사용량에 남은 몫이 있다. passed: 시각은 지났지만 사용량으로 확인하지 못했다. wait: 아직.
 * remaining은 0~100 또는 null(모름), checkedAt은 그 값을 조회한 시각.
 */
export function limitDecision({ hitAt, at, remaining, checkedAt }, now = Date.now()) {
  const fresh = Number.isFinite(remaining) && checkedAt > hitAt;
  if (fresh && remaining > 100 - FULL) return { state: 'recovered' };
  if (fresh) return { state: 'wait', next: Math.max(now + RETRY_MS, at ?? 0) };
  if (at && now >= at) return { state: 'passed' };
  return { state: 'wait', next: at ?? now + RETRY_MS };
}
