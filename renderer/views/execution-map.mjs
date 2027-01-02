// Phase 8A & 8B & 8C: Execution Map workspace dialog with zoom/pan/fit, keyboard list,
// topological levels preserving plan order, selected path highlight, observed timing & bottlenecks, and goal verdict.
import { goalList } from './goal-list.mjs';
import { summarizeRunCost } from '../core/workflow-cost.mjs';
import { executionPath, analyzeExecutionTiming } from '../core/execution-path.mjs';
import { goalsOf } from '../core/goal-verification.mjs';
import { MAX_NODES } from '../core/dag.mjs';
import { durationText } from '../core/time-format.mjs';

// Pure layout & validation model for unit testing (1/4/12 nodes, >12 rejection, cycle safety, broken history).
export function buildExecutionMapModel(run) {
  const nodes = Array.isArray(run?.nodes) ? run.nodes : [];
  if (nodes.length > MAX_NODES) {
    return {
      ok: false,
      error: `노드 한도(${MAX_NODES}개)를 초과했습니다(${nodes.length}개). 잘라 실행하지 않습니다.`,
      nodes: [],
      levels: [],
      edges: [],
      cycleDetected: false
    };
  }
  const byId = new Map(nodes.map(n => [n.id, n]));
  const order = Array.isArray(run?.order) && run.order.length ? run.order : nodes.map(n => n.id);
  const orderIndex = new Map(order.map((id, i) => [id, i]));

  // Detect cycles safely without infinite recursion
  const indeg = new Map(nodes.map(n => [n.id, (n.dependsOn || []).filter(d => byId.has(d)).length]));
  const levelOf = new Map();
  const placed = new Set();
  while (placed.size < nodes.length) {
    const batch = nodes
      .filter(n => !placed.has(n.id) && indeg.get(n.id) === 0)
      .sort((a, b) => (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0));
    if (!batch.length) break;
    for (const n of batch) {
      const deps = (n.dependsOn || []).filter(d => levelOf.has(d));
      levelOf.set(n.id, deps.length ? Math.max(...deps.map(d => levelOf.get(d))) + 1 : 0);
      placed.add(n.id);
      for (const other of nodes) {
        if ((other.dependsOn || []).includes(n.id)) indeg.set(other.id, indeg.get(other.id) - 1);
      }
    }
  }
  const cycleIds = nodes.filter(n => !placed.has(n.id)).map(n => n.id);
  const cycleDetected = cycleIds.length > 0;
  const maxLvl = levelOf.size ? Math.max(...levelOf.values()) : 0;
  for (const id of cycleIds) levelOf.set(id, maxLvl + 1);

  const levels = [];
  for (const n of nodes) {
    const lvl = levelOf.get(n.id) ?? 0;
    if (!levels[lvl]) levels[lvl] = [];
    levels[lvl].push(n.id);
  }
  const compactLevels = levels.filter(Boolean);
  for (const lvl of compactLevels) {
    lvl.sort((a, b) => (orderIndex.get(a) ?? 0) - (orderIndex.get(b) ?? 0));
  }

  const edges = [];
  for (const n of nodes) {
    for (const dep of n.dependsOn || []) {
      if (byId.has(dep)) edges.push({ from: dep, to: n.id });
    }
  }

  const timing = analyzeExecutionTiming(nodes, { planOrder: order });
  const cost = summarizeRunCost(nodes.flatMap(n => n.history || []));
  const goalEval = goalsOf(run);
  const doneCount = nodes.filter(n => n.status === 'done' || n.status === 'skipped').length;
  const blockedCount = nodes.filter(n => n.status === 'blocked' || n.status === 'failed').length;

  return {
    ok: true,
    nodes,
    levels: levels.filter(Boolean),
    edges,
    cycleDetected,
    cycleIds,
    timing,
    cost,
    goalEval,
    doneCount,
    totalCount: nodes.length,
    blockedCount
  };
}

export function showExecutionMap(run, labels = {}, summary = n => n.status) {
  const opener = typeof document !== 'undefined' ? document.activeElement : null;
  const dialog = document.createElement('dialog');
  dialog.className = 'exec-map-dialog';
  dialog.setAttribute('aria-label', '의존 관계와 실행 이력');

  const add = (parent, tag, text, className) => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (className) el.className = className;
    parent.append(el);
    return el;
  };

  let zoom = 1;
  let viewMode = 'graph'; // 'graph' | 'list'

  const model = buildExecutionMapModel(run);
  const header = add(dialog, 'header', '', 'exec-map-header');
  add(header, 'strong', (run?.goal ? run.goal.slice(0, 70) + ' · ' : '') + '실행 지도', 'exec-map-title');
  const close = add(header, 'button', '닫기', 'ghost exec-map-close');
  close.onclick = () => dialog.close();
  dialog.onclose = () => {
    dialog.remove();
    if (opener instanceof HTMLElement) opener.focus();
  };

  if (!model.ok) {
    add(dialog, 'p', model.error, 'exec-map-metrics');
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  }

  const { nodes, levels, timing, cost, goalEval, doneCount, totalCount, blockedCount } = model;
  const path = executionPath(nodes);

  const metrics = add(dialog, 'div', '', 'exec-map-metrics');
  add(metrics, 'span', `진행 ${doneCount}/${totalCount}`);
  if (blockedCount) add(metrics, 'span', `차단·실패 ${blockedCount}`);
  add(metrics, 'span', `목표 · ${goalEval.label}`);
  add(metrics, 'span', path.ms
    ? `최장 경로(${timing.label}) · ${path.ids.join(' → ')} · ${durationText(path.ms, { precise: true })}`
    : '최장 경로(완료 시도 기준) · 기록 대기');
  if (timing.wallClockMs > 0) add(metrics, 'span', `벽시계 경과 ${durationText(timing.wallClockMs, { precise: true })} · 작업량 합 ${durationText(timing.totalWorkMs, { precise: true })}`);
  if (timing.unknownCount > 0) add(metrics, 'span', `시각 미확인 ${timing.unknownCount}건`);
  const costParts = [];
  if (cost.billedUsd > 0) costParts.push(`실청구 $${cost.billedUsd.toFixed(4)}`);
  if (cost.estimatedUsd > 0) costParts.push(`API 추정 $${cost.estimatedUsd.toFixed(4)}`);
  if (cost.reusedOriginUsd > 0) costParts.push(`재사용 원본 $${cost.reusedOriginUsd.toFixed(4)}(별도)`);
  if (cost.unknown > 0) costParts.push(`미확인 ${cost.unknown}건`);
  if (costParts.length) add(metrics, 'span', `비용 · ${costParts.join(' · ')}`);
  if (timing.bottlenecks.length) {
    const top = timing.bottlenecks[0];
    add(metrics, 'span', `병목 · ${top.title} (${top.cause} ${durationText(top.waitMs, { precise: true })} · ${top.action})`);
  }

  if (run.goals?.length) dialog.append(goalList(run, goalEval));
  const controls = add(dialog, 'div', '', 'exec-map-controls');
  const zoomLabel = add(controls, 'span', '100%');
  const body = add(dialog, 'div', '', 'exec-map-body');
  const grid = add(body, 'div', '', 'exec-map-grid');
  const detail = add(body, 'section', '', 'exec-map-detail');

  const width = Math.max(1, ...levels.map(l => l.length)) * 188;
  const height = Math.max(1, levels.length) * 100;
  const canvas = add(grid, 'div', '', 'exec-map-canvas');
  canvas.style.width = width + 'px';
  canvas.style.height = height + 'px';

  const applyZoom = nextZoom => {
    zoom = Math.max(0.5, Math.min(2, Number(nextZoom.toFixed(2))));
    canvas.style.transform = `scale(${zoom})`;
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
  };
  const zOut = add(controls, 'button', '축소 (−)', 'ghost');
  zOut.onclick = () => applyZoom(zoom - 0.15);
  const zIn = add(controls, 'button', '확대 (+)', 'ghost');
  zIn.onclick = () => applyZoom(zoom + 0.15);
  const zFit = add(controls, 'button', '맞춤', 'ghost');
  zFit.onclick = () => {
    const avail = Math.max(240, grid.clientWidth - 16);
    applyZoom(Math.min(1, avail / Math.max(1, width)));
  };
  const zReset = add(controls, 'button', '100%', 'ghost');
  zReset.onclick = () => applyZoom(1);

  const kbdList = add(grid, 'div', '', 'exec-map-kbd-list');
  kbdList.hidden = true;
  const modeBtn = add(controls, 'button', '키보드 목록', 'ghost');
  modeBtn.onclick = () => {
    viewMode = viewMode === 'graph' ? 'list' : 'graph';
    canvas.hidden = viewMode !== 'graph';
    kbdList.hidden = viewMode !== 'list';
    for (const control of [zoomLabel, zIn, zOut, zFit, zReset]) control.hidden = viewMode === 'list';
    modeBtn.textContent = viewMode === 'graph' ? '키보드 목록' : '그래프 보기';
  };

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  canvas.append(svg);

  const positions = new Map();
  const edgeEls = [];

  const byId = new Map(nodes.map(node => [node.id, node]));
  function relations(label, ids) {
    const row = add(detail, 'div', label + ' · ' + (ids.length ? '' : '없음'), 'exec-map-links');
    for (const id of ids) {
      const target = byId.get(id);
      if (!target) { add(row, 'span', id + ' · 대상 없음'); continue; }
      const link = add(row, 'button', target.title + ' · ' + (labels[target.status] || target.status || '미확인'), 'ghost');
      link.dataset.id = id;
      link.onclick = () => {
        select(target);
        const view = viewMode === 'graph' ? canvas : kbdList;
        const button = view.querySelector('button[aria-pressed="true"]');
        button?.focus();
        button?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      };
    }
  }

  function select(n) {
    if (!n) return;
    detail.replaceChildren();
    add(detail, 'strong', n.title + ' · ' + summary(n));
    add(detail, 'div', '노드 ID · ' + n.id + ' · 시도 ' + (n.attempt || 0) + '회');
    relations('선행 작업', n.dependsOn ?? []);
    relations('후속 작업', nodes.filter(v => v.dependsOn?.includes(n.id)).map(v => v.id));
    add(detail, 'div', '담당 · ' + [n.assignment?.provider || n.provider, n.assignment?.model || n.model].filter(Boolean).join(' / ') + ' · 변경 파일 ' + (n.changed?.length ?? 0) + '개');
    if (n.scope?.write?.length) add(detail, 'div', '쓰기 범위 · ' + n.scope.write.join(', '));
    if (n.verify) add(detail, 'div', (n.verify.required ? '필수' : '선택') + ' 검사 · ' + n.verify.profile + ' · ' + (n.verifyResult?.verdict || '기록 없음'));
    for (const item of n.verifyResult?.concerns ?? []) add(detail, 'div', ['확인할 것', item.file, item.text].filter(Boolean).join(' · '));
    const nm = timing.nodeMetrics[n.id];
    if (nm) {
      add(detail, 'div', `작업 ${durationText(nm.workMs, { precise: true })} · 슬롯 대기 ${durationText(nm.slotWaitMs, { precise: true })} · 검증 ${durationText(nm.verifyMs, { precise: true })}`);
    }
    const nCost = summarizeRunCost(n.history || []);
    if (n.history?.length) {
      add(detail, 'div', `비용 · 실청구 $${nCost.billedUsd.toFixed(4)} · 추정 $${nCost.estimatedUsd.toFixed(4)} · 미확인 ${nCost.unknown}건`);
    }
    for (const h of n.history || []) if (h.failure) add(detail, 'div', h.attempt + '차 실패 · ' + h.failure);
    if (n.worktreePath) add(detail, 'div', '작업 폴더 · ' + n.worktreePath);
    if (n.changed?.length) add(detail, 'div', '변경 · ' + n.changed.slice(0, 8).join(', ') + (n.changed.length > 8 ? ' 외 ' + (n.changed.length - 8) + '개' : ''));
    if (n.error) add(detail, 'div', String(n.error).slice(0, 350));

    for (const b of canvas.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.id === n.id));
    for (const b of kbdList.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.id === n.id));
    for (const { from, to, line, isCritical } of edgeEls) {
      const linked = from === n.id || to === n.id;
      line.setAttribute('class', isCritical
        ? 'exec-map-edge exec-map-edge-critical'
        : linked ? 'exec-map-edge exec-map-edge-highlight' : 'exec-map-edge');
    }
  }

  levels.forEach((level, y) => level.forEach((id, x) => {
    const n = nodes.find(item => item.id === id);
    if (!n) return;
    const left = (width - level.length * 188) / 2 + x * 188 + 4;
    const top = y * 100;
    positions.set(id, { x: left + 90, y: top });
    const b = add(canvas, 'button', n.title + '\n' + (labels[n.status] || n.status), 'exec-map-node');
    b.title = id + ' · ' + n.title;
    b.dataset.id = id;
    b.dataset.status = n.status;
    if (path.ids.includes(id)) b.dataset.critical = 'true';
    b.style.left = left + 'px';
    b.style.top = top + 'px';
    b.onclick = () => select(n);

    const listBtn = add(kbdList, 'button', `${n.title} (${labels[n.status] || n.status})`, 'ghost');
    listBtn.dataset.id = id;
    listBtn.onclick = () => select(n);
  }));

  for (const n of nodes) for (const parent of n.dependsOn || []) {
    const a = positions.get(parent), b = positions.get(n.id);
    if (!a || !b) continue;
    const line = document.createElementNS(svg.namespaceURI, 'path');
    line.setAttribute('d', 'M' + a.x + ' ' + (a.y + 58) + ' V' + (a.y + 78) + ' H' + b.x + ' V' + b.y);
    const isCritical = path.ids.includes(parent) && path.ids[path.ids.indexOf(parent) + 1] === n.id;
    line.setAttribute('class', isCritical ? 'exec-map-edge exec-map-edge-critical' : 'exec-map-edge');
    svg.append(line);
    edgeEls.push({ from: parent, to: n.id, line, isCritical });
  }

  if (window.innerWidth <= 820) modeBtn.click();
  select(nodes.find(n => ['failed', 'blocked'].includes(n.status)) || nodes[0]);

  const timelineWrap = add(dialog, 'section', '', 'exec-map-timeline');
  add(timelineWrap, 'h3', '시도별 타임라인');
  const events = nodes.flatMap(n => (n.history || []).flatMap(h => [
    [h.startedAt, '시작'],
    [h.endedAt, labels[h.status] || h.status || '종료']
  ].filter(([t]) => Number.isFinite(t)).map(([at, s]) => ({ at, label: n.title + ' · ' + h.attempt + '차 · ' + s }))));
  if (!events.length) add(timelineWrap, 'p', '기록된 시도가 없습니다.');
  for (const event of events.sort((a, b) => a.at - b.at)) {
    add(timelineWrap, 'div', new Date(event.at).toLocaleString('ko-KR') + ' · ' + event.label, 'exec-map-timeline-row');
  }

  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
