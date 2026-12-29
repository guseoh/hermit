// 왼쪽 패널 순수 로직(프로젝트 요약 스케줄러, 줄 이름·이유·위치, 확인이 필요한 것).
// DOM 없이 node --test로 검증한다.

import { stateName, waitName } from './state-names.mjs';
import { spanText } from './time-format.mjs';
import { blockedInfo } from './blocked-reasons.mjs';
import { pullNeeds } from './pull-model.mjs';

// 프로젝트 요약 스케줄러: 접힌 프로젝트는 읽지 않고, 프로젝트마다 30초에 1회까지, 동시 2개까지만 실행한다.
export function createProjectSummaryScheduler({
  fetchSummary = undefined,
  now = Date.now,
  minIntervalMs = 30000,
  maxConcurrent = 2,
  onUpdate = () => {}
} = {}) {
  const cache = new Map();     // key -> { data, fetchedAt }
  const inflight = new Set();  // key
  const queuedKeys = new Set();// key
  const queue = [];            // { key, folder }

  const keyOf = folder => String(folder ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

  function get(folder) {
    const k = keyOf(folder);
    return k && cache.has(k) ? cache.get(k).data : undefined;
  }

  function pump() {
    while (inflight.size < maxConcurrent && queue.length > 0) {
      const task = queue.shift();
      queuedKeys.delete(task.key);
      inflight.add(task.key);
      Promise.resolve()
        .then(() => fetchSummary(task.folder))
        .then(result => {
          const prev = cache.get(task.key);
          cache.set(task.key, { data: result, fetchedAt: now() });
          if (JSON.stringify(prev?.data) !== JSON.stringify(result)) onUpdate(task.folder, result);
        })
        .catch(() => {
          // 실패하면 이전 값을 유지하되, 즉시 재시도 폭주를 막기 위해 시각만 기록한다.
          const prev = cache.get(task.key);
          cache.set(task.key, { data: prev?.data, fetchedAt: now() });
        })
        .finally(() => {
          inflight.delete(task.key);
          pump();
        });
    }
  }

  function request(folder, { expanded = true } = {}) {
    if (!folder || !expanded || typeof fetchSummary !== 'function') return false;
    const key = keyOf(folder);
    if (!key || inflight.has(key) || queuedKeys.has(key)) return false;
    const entry = cache.get(key);
    if (entry && entry.fetchedAt && (now() - entry.fetchedAt) < minIntervalMs) return false;
    queuedKeys.add(key);
    queue.push({ key, folder });
    pump();
    return true;
  }

  // 다른 화면이 방금 읽은 값을 받는다. 같은 폴더를 두 번 묻지 않고, 숫자가 30초 동안 어긋나지 않는다(F5).
  function accept(folder, data) {
    const key = keyOf(folder), prev = cache.get(key);
    if (!key || !prev?.data || !data) return false;
    const next = { ...prev.data, ...data };
    cache.set(key, { data: next, fetchedAt: now() });
    if (JSON.stringify(prev.data) !== JSON.stringify(next)) onUpdate(folder, next);
    return true;
  }

  return {
    get,
    accept,
    request,
    inflightCount: () => inflight.size,
    queuedCount: () => queue.length
  };
}

// B3: 분할 트리 사각형 목록에서 12x12 위치 글리프와 위치 설명을 계산한다.
export function describeSplitPosition(panelRects, targetIndex) {
  if (!Array.isArray(panelRects) || targetIndex < 0 || targetIndex >= panelRects.length) return '';
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of panelRects) {
    if (!r) continue;
    const x1 = Number(r.left) || 0;
    const y1 = Number(r.top) || 0;
    const x2 = x1 + Math.max(0, Number(r.width) || 0);
    const y2 = y1 + Math.max(0, Number(r.height) || 0);
    if (x1 < minX) minX = x1;
    if (y1 < minY) minY = y1;
    if (x2 > maxX) maxX = x2;
    if (y2 > maxY) maxY = y2;
  }
  const totalW = maxX - minX;
  const totalH = maxY - minY;
  if (totalW <= 0 || totalH <= 0) return '';
  const target = panelRects[targetIndex];
  const cx = (Number(target.left) || 0) + (Math.max(0, Number(target.width) || 0) / 2);
  const cy = (Number(target.top) || 0) + (Math.max(0, Number(target.height) || 0) / 2);
  const hasHoriz = panelRects.some(r => (Math.max(0, Number(r?.width) || 0)) < totalW * 0.85);
  const hasVert = panelRects.some(r => (Math.max(0, Number(r?.height) || 0)) < totalH * 0.85);

  const rx = (cx - minX) / totalW;
  const ry = (cy - minY) / totalH;
  const hPos = !hasHoriz ? '' : rx < 0.42 ? '왼쪽' : rx > 0.58 ? '오른쪽' : '가운데';
  const vPos = !hasVert ? '' : ry < 0.42 ? '위' : ry > 0.58 ? '아래' : '가운데';
  if (hPos && vPos) {
    if (hPos === '가운데' && vPos === '가운데') return '가운데';
    if (hPos === '가운데') return vPos;
    if (vPos === '가운데') return hPos;
    return hPos + ' ' + vPos;
  }
  return hPos || vPos || '가운데';
}

export function computeLocationGlyph(panelRects, targetIndex, { visible = true, size = 12 } = {}) {
  if (!Array.isArray(panelRects) || panelRects.length <= 1) return null;
  if (targetIndex < 0 || targetIndex >= panelRects.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of panelRects) {
    if (!r) continue;
    const x1 = Number(r.left) || 0;
    const y1 = Number(r.top) || 0;
    const x2 = x1 + Math.max(0, Number(r.width) || 0);
    const y2 = y1 + Math.max(0, Number(r.height) || 0);
    if (x1 < minX) minX = x1;
    if (y1 < minY) minY = y1;
    if (x2 > maxX) maxX = x2;
    if (y2 > maxY) maxY = y2;
  }
  const totalW = maxX - minX;
  const totalH = maxY - minY;
  if (totalW <= 0 || totalH <= 0) return null;

  const pad = 0.75;
  const inner = size - pad * 2;
  const gap = 0.65;
  const cells = panelRects.map((r, index) => {
    const rx = ((Number(r.left) || 0) - minX) / totalW;
    const ry = ((Number(r.top) || 0) - minY) / totalH;
    const rw = Math.max(0, Number(r.width) || 0) / totalW;
    const rh = Math.max(0, Number(r.height) || 0) / totalH;
    const x = Number((pad + rx * inner + gap / 2).toFixed(2));
    const y = Number((pad + ry * inner + gap / 2).toFixed(2));
    const width = Number(Math.max(1.8, rw * inner - gap).toFixed(2));
    const height = Number(Math.max(1.8, rh * inner - gap).toFixed(2));
    const target = index === targetIndex;
    return { x, y, width, height, target, visible: target && Boolean(visible) };
  });

  const position = describeSplitPosition(panelRects, targetIndex);
  const label = `패널 ${targetIndex + 1}` + (position ? ` · ${position}` : '');
  const tooltip = `${label} · ${visible ? '보이는 중' : '가려짐'}`;
  return { size, cells, position, label, tooltip };
}

const UNSAFE_TITLE_PATTERNS = [
  /^(?:claude\s*code|codex|antigravity|agy|openai|anthropic|powershell|pwsh|cmd\.exe|windows powershell)\b/i,
  /^(?:update available|new version|npm warn|warning:|error:|handoff|인계|자동 인계|목표:|바꾼 파일:)/i,
  /(?:sk-[a-zA-Z0-9_-]{12,}|ghp_[a-zA-Z0-9]{16,}|Bearer\s+\S+|API_KEY=|TOKEN=|SECRET=|PASSWORD=)/i,
  /^(?:[A-Za-z]:\\|\\\\|\/(?:Users|home|etc|var|opt|tmp)\/)/
];

export function sanitizeSessionTitle(raw, maxLen = 64) {
  if (typeof raw !== 'string') return '';
  let s = raw
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/^셸\s*·\s*/u, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  for (const re of UNSAFE_TITLE_PATTERNS) {
    if (re.test(s)) return '';
  }
  return s.length > maxLen ? s.slice(0, maxLen - 1) + '…' : s;
}

// 6A·A07·B6: 표시명 우선순위: 사용자 지정(customName) > 연결된 작업·이슈 제목 > 첫 사용자 문장 > 정제된 터미널 제목 > 폴백(공급자·폴더).
export function resolveRowName(item, agentLabelFn = a => String(a || '셸')) {
  if (!item) return '셸';
  const customName = String(item.customName ?? item.tab?.customName ?? '').trim();
  if (customName) return customName;
  const taskName = String(item.task?.name ?? item.issueTitle ?? '').trim();
  if (taskName) return taskName;
  const firstPrompt = sanitizeSessionTitle(item.firstUserPrompt ?? item.task?.firstPrompt ?? '');
  if (firstPrompt) return firstPrompt;
  const termTitle = sanitizeSessionTitle(item.terminalTitle ?? '');
  if (termTitle) return termTitle;
  const rawName = sanitizeSessionTitle(item.name ?? '');
  const project = String(item.project ?? '').trim();
  const isAgent = item.agent && item.agent !== 'shell';
  if (isAgent) {
    if (rawName && rawName !== project && rawName !== 'PowerShell' && rawName !== '셸') return rawName;
    return agentLabelFn(item.agent);
  }
  if (rawName && rawName !== project && rawName !== 'PowerShell' && rawName !== '셸') return rawName;
  return agentLabelFn('shell');
}

// 보기의 정렬 순서가 바뀌어도 같은 이름의 작업에 붙인 번호를 지킨다.
export function distinctTitles(items, title) {
  const groups = new Map(), names = new Map();
  for (const item of items) {
    const name = title(item), key = name.toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item.id);
    names.set(item.id, name);
  }
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    ids.sort().forEach((id, index) => names.set(id, names.get(id) + ' (' + (index + 1) + ')'));
  }
  return names;
}

export function markDuplicateRowNames(items, agentLabelFn = a => String(a || '셸')) {
  const list = Array.isArray(items) ? items : [];
  const names = list.map(item => resolveRowName(item, agentLabelFn));
  const counts = new Map();
  for (const name of names) {
    const key = name.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return list.map((item, idx) => ({
    ...item,
    resolvedName: names[idx],
    duplicateName: (counts.get(names[idx].toLowerCase()) ?? 0) > 1
  }));
}

// B2: 대기·작업 경과 시간 및 2줄 이유 문구.
export function formatWaitMinutes(since, now = Date.now()) {
  if (!Number.isFinite(since)) return '';
  const ms = Math.max(0, now - since);
  return ms < 60000 ? '방금' : spanText(ms) + '째';
}

export function formatElapsedBrief(ms) {
  if (!Number.isFinite(ms) || ms < 1000) return '';
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins}분`;
  return `${Math.floor(mins / 60)}h`;
}

export function formatReasonText(item, { displayState = item?.state, now = Date.now() } = {}) {
  if (!item) return '';
  const cleanSummary = String(item.detectedSummary ?? '').replace(/\s+/g, ' ').trim().slice(0, 64);
  if (item.state === 'waiting') {
    const fallback = stateName(displayState);
    const base = cleanSummary || fallback;
    const waitSince = Number.isFinite(item.waitingSince) ? item.waitingSince : item.since;
    const mins = Number.isFinite(waitSince) ? Math.max(0, Math.floor((now - waitSince) / 60000)) : -1;
    if (mins >= 1) return `${base} · ${formatWaitMinutes(waitSince, now)}`;
    if (cleanSummary && Number.isFinite(waitSince)) return `${base} · 방금`;
    return base;
  }
  if (item.state === 'working') {
    const base = cleanSummary || item.text || '작업 중';
    const elapsed = Number.isFinite(item.since) ? formatElapsedBrief(now - item.since) : '';
    return elapsed ? `${base} · ${elapsed}` : base;
  }
  if (item.state === 'failed') {
    if (item.exited && item.exitCode) return '종료 코드 ' + item.exitCode;
    if (cleanSummary) return cleanSummary;
    return item.text || '실패';
  }
  return item.text || '';
}

// Stage 2: 통합 "확인이 필요한 작업(Needs you)" 수집기.
// waiting(승인·질문) + failed(실패) + DAG/파이프라인 blocked 노드만 모으고, 완료(done)는 알림 피로 방지를 위해 제외한다.
export function collectNeedsYouItems(items = [], dagRuns = [], pulls = []) {
  const list = Array.isArray(items) ? items : [];
  const runs = Array.isArray(dagRuns) ? dagRuns : [];
  const out = [];
  const seenKeys = new Set();
  const seenTaskIds = new Set();

  for (const item of list) {
    if (!item || (item.state !== 'waiting' && item.state !== 'failed')) continue;
    const key = item.state === 'waiting' && item.pane?.runId
      ? `req:${item.id}:${item.pane.runId}:${item.waitSeq ?? 0}`
      : `item:${item.id}:${item.state}${item.ask ? ':' + item.ask.id : ''}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    if (item.task?.id) seenTaskIds.add(item.task.id);
    const kind = item.state === 'waiting' ? 'waiting' : 'failed';
    const badge = kind === 'waiting'
      ? (item.waitKind === 'approval' || item.waitKind === 'permission' ? '승인' : '질문')
      : '실패';
    const at = kind === 'waiting'
      ? (item.waitingSince || item.signalAt || item.since || 0)
      : (item.signalAt || item.since || 0);
    const summary = kind === 'waiting'
      ? (item.detectedSummary || item.text || waitName(item.waitKind))
      : (item.detectedSummary || item.text || (item.exitCode ? `종료 코드 ${item.exitCode}` : '실행 실패'));
    out.push({
      key,
      kind,
      badge,
      priority: kind === 'waiting' ? 0 : 1,
      at,
      title: item.project || item.resolvedName || item.name || '세션',
      summary,
      item,
      dagRun: null,
      dagNode: null
    });
  }

  for (const run of runs) {
    if (!run || !Array.isArray(run.nodes) || ['completed', 'aborted'].includes(run.status)) continue;
    for (const node of run.nodes) {
      if (!node || (node.status !== 'blocked' && node.status !== 'failed')) continue;
      if (node.taskId && seenTaskIds.has(node.taskId)) continue;
      const key = `dag:${run.id}:${node.id}:${node.status}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const kind = node.status === 'blocked' ? 'blocked' : 'failed';
      // 승인은 까닭이 gate일 때뿐이다(F2). 나머지는 까닭과 다음 조치를 함께 보인다.
      const info = kind === 'blocked' ? blockedInfo(node) : null;
      const badge = !info ? '단계 실패' : info.approval ? '승인' : '단계 막힘';
      out.push({
        key,
        kind,
        badge,
        priority: kind === 'blocked' ? 0 : 1,
        at: node.updatedAt || run.updatedAt || 0,
        title: node.title || run.goal?.split(/\r?\n/, 1)[0]?.slice(0, 32) || '파이프라인',
        summary: info ? info.label : node.error || '단계 실행 실패',
        next: info?.next ?? '',
        item: null,
        dagRun: run,
        dagNode: node
      });
    }
  }

  out.push(...pullNeeds(pulls));

  // 검사에 실패한 PR(priority 2)은 맨 뒤.
  // 대기/차단(priority 0) 먼저, 오래 기다린 것 우선; 실패(priority 1)는 최근 실패 우선.
  out.sort((a, b) => a.priority - b.priority || (a.priority === 0 ? a.at - b.at : b.at - a.at));
  const waitingCount = out.filter(e => e.kind === 'waiting').length;
  const blockedCount = out.filter(e => e.kind === 'blocked').length;
  const failedCount = out.filter(e => e.kind === 'failed').length;
  const total = out.length;
  const breakdown = [];
  if (waitingCount + blockedCount > 0) breakdown.push(`대기 ${waitingCount + blockedCount}`);
  if (failedCount > 0) breakdown.push(`실패 ${failedCount}`);
  const summaryText = total > 0
    ? `확인 필요 ${total}${breakdown.length ? ' · ' + breakdown.join(' · ') : ''}`
    : '';
  return { total, waitingCount, blockedCount, failedCount, summaryText, items: out };
}

if (typeof window !== 'undefined') {
  window.hermitSidebarModel = {
    createProjectSummaryScheduler,
    describeSplitPosition,
    computeLocationGlyph,
    resolveRowName,
    markDuplicateRowNames,
    formatWaitMinutes,
    formatElapsedBrief,
    formatReasonText,
    collectNeedsYouItems
  };
}
