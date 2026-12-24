// 한도 회복 알림(v3 7단계, 기본 꺼짐)의 규칙. 풀렸다고 확인한 것과 시각만 지난 것을 나눠 말한다. 저절로 보내지 않는다.
const CLOCK = /^\s*(\d{1,2}):(\d{2})\s*(am|pm)?/i;
const FULL = 98;

/** 풀릴 시각(ms). 다 쓴 창의 초기화 시각이 먼저이고, 없으면 CLI가 말한 시각. 모르면 null. */
export function recoveryAt(entry, resetText, now = Date.now()) {
  const ends = [entry?.session, entry?.weekly].filter(win => win?.usedPercent >= FULL && Number.isFinite(win.resetsAt)).map(win => win.resetsAt * 1000).filter(at => at > now);
  if (ends.length) return Math.max(...ends);
  const found = CLOCK.exec(String(resetText ?? ''));
  if (!found) return null;
  let hour = Number(found[1]);
  const half = found[3]?.toLowerCase();
  if (Number(found[2]) > 59 || hour > (half ? 12 : 23) || (half && hour < 1)) return null;
  if (half) hour = (hour % 12) + (half === 'pm' ? 12 : 0);
  const at = new Date(now);
  at.setHours(hour, Number(found[2]), 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return at.getTime();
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
