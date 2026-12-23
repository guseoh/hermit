// 상태 전환 관찰(재설계 1C): 옛 판정과 작업 저장소의 판정을 날마다 세어 둔다.
// 옛 판정을 지우려면 최소 일주일 동안 원인 미상 차이와 비교 누락이 0이어야 한다. 비교한 대상이 없는 것도 '통과'가 아니다.
// 상태 이름과 개수만 남긴다. 이름·폴더·글·세션 ID는 저장하지 않는다.
const DAY = 86400000;
const KEEP_DAYS = 21;
export const OBSERVE_DAYS = 7;
export const OBSERVE_KINDS = ['terminal', 'chat', 'pipeline'];
const blank = () => ({ targets: 0, compared: 0, matched: 0, missing: 0, intended: 0, unknown: 0 });
const dayOf = at => { const date = new Date(at); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); };

export function createStateObserver({ now = Date.now, saved = null, onChange = () => {} } = {}) {
  const days = new Map(); // 날 시작 시각 → { kinds: { terminal: {...} }, diffs: { '설명': 횟수 } }
  const seen = new Set(); // 오늘 센 대상(날이 바뀌면 다시 센다). 다시 켜면 새로 센다.
  try {
    const raw = typeof saved === 'string' ? JSON.parse(saved) : saved;
    for (const [key, value] of Object.entries(raw?.days ?? {})) {
      const at = Number(key);
      if (!Number.isFinite(at) || now() - at > KEEP_DAYS * DAY) continue;
      const kinds = {};
      for (const kind of OBSERVE_KINDS) if (value?.kinds?.[kind]) kinds[kind] = Object.fromEntries(Object.keys(blank()).map(name => [name, Math.max(0, Number(value.kinds[kind][name]) || 0)]));
      days.set(at, { kinds, diffs: Object.fromEntries(Object.entries(value?.diffs ?? {}).slice(0, 100).map(([name, count]) => [String(name).slice(0, 160), Number(count) || 0])) });
    }
  } catch { /* 깨진 기록은 버리고 새로 센다. 모자란 날짜는 '관찰 부족'으로 남는다 */ }

  function count(kind, id, outcome, note = '') {
    const at = dayOf(now());
    let day = days.get(at);
    if (!day) {
      for (const key of days.keys()) if (at - key > KEEP_DAYS * DAY) days.delete(key);
      seen.clear();
      days.set(at, day = { kinds: {}, diffs: {} });
    }
    const box = day.kinds[kind] ??= blank();
    if (!seen.has(kind + id)) { seen.add(kind + id); box.targets++; }
    if (outcome !== 'missing') box.compared++;
    box[outcome]++;
    if (note) day.diffs[outcome + ' · ' + note] = (day.diffs[outcome + ' · ' + note] ?? 0) + 1;
    onChange();
  }

  function report() {
    const kinds = Object.fromEntries(OBSERVE_KINDS.map(kind => [kind, blank()])), total = blank(), diffs = {};
    let active = 0;
    for (const day of days.values()) {
      let any = false;
      for (const [kind, box] of Object.entries(day.kinds)) for (const name of Object.keys(total)) { kinds[kind][name] += box[name]; total[name] += box[name]; if (box.compared) any = true; }
      if (any) active++;
      for (const [name, times] of Object.entries(day.diffs)) diffs[name] = (diffs[name] ?? 0) + times;
    }
    const since = days.size ? Math.min(...days.keys()) : null;
    const missing = [];
    if (active < OBSERVE_DAYS) missing.push(`관찰한 날 ${active}/${OBSERVE_DAYS}`);
    for (const kind of OBSERVE_KINDS) if (!kinds[kind].compared) missing.push({ terminal: '터미널', chat: '채팅', pipeline: '파이프라인' }[kind] + ' 비교 0건');
    if (total.missing) missing.push(`비교 누락 ${total.missing}건`);
    if (total.unknown) missing.push(`원인 미상 차이 ${total.unknown}건`);
    return { since, activeDays: active, total, kinds, diffs, ready: !missing.length, missing };
  }

  return { count, report, serialize: () => JSON.stringify({ version: 1, days: Object.fromEntries(days) }) };
}

// 진단 글에 붙이는 요약. 준비가 안 됐으면 무엇이 모자란지 적는다.
export function observeSummary(report) {
  if (!report) return '';
  const line = (name, box) => `  ${name}: 대상 ${box.targets} · 비교 ${box.compared} · 일치 ${box.matched} · 누락 ${box.missing} · 의도한 차이 ${box.intended} · 원인 미상 ${box.unknown}`;
  const names = { terminal: '터미널', chat: '채팅', pipeline: '파이프라인' };
  return ['상태 판정 비교(옛 판정 ↔ 작업 저장소)', '  ' + (report.ready ? '전환 조건을 채웠습니다.' : '아직 전환할 수 없음: ' + report.missing.join(', ')),
    ...OBSERVE_KINDS.map(kind => line(names[kind], report.kinds[kind])),
    ...Object.entries(report.diffs).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([name, count]) => `  ${count}회 ${name}`)].join('\n');
}
