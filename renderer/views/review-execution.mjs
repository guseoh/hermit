import { linkedRuns, progressModel, signal, activityRows, directEdgeHighlight, levelLayout, diffMeterCounts } from '../core/review-progress.mjs';
import { stateText } from './run-card.mjs';
import { STATE_NAMES } from '../core/state-names.mjs';
import { showExecutionMap } from './execution-map.mjs';
import { nodeActions } from './dag-view.mjs';
import { graphOf } from '../core/task-graph.mjs';
import { answerBox, failureBox, handleRunAct, mergeBox, requestBox, workBox } from './run-panel.mjs';
import { summarizeDiffTotals } from '../core/review-rules.mjs';
import { morphChildren } from '../ui/morph.mjs';

const panel = document.getElementById('results-panel');
const host = document.getElementById('progress-view');
const el = (tag, text = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
};
function action(label, click) {
  const button = el('button', label);
  button.type = 'button';
  button.onclick = click;
  return button;
}
const time = at => new Date(at).toLocaleTimeString('ko-KR');
// D2(2026-12-21): '활동'은 '실행' 탭 안의 하위 화면이다. 머리줄 왼쪽에 '‹ 실행'을 두어 돌아간다.
function activityHead(name, provider) {
  const head = el('div');
  head.className = 'progress-activity-head';
  const title = el('div');
  title.className = 'progress-activity-title';
  const back = action('‹ 실행', () => setReview('execution'));
  back.className = 'progress-activity-back';
  back.title = '실행 화면으로 돌아가기';
  title.append(back, el('strong', '세션 활동'));
  const who = el('span', name);
  const icon = window.hermitGlyphs?.agentTile?.(provider, { size:14, tile:false });
  if (icon) who.prepend(icon);
  head.append(title, who);
  return head;
}
let previewKey, previewText;
async function excerpt(node, name, output) {
  const entry = { kind:'base', base:node.startSha, target:node.headSha, name };
  const version = JSON.stringify([key, node.id, node.attempt, node.worktreePath, entry]);
  if (version !== previewKey) {
    previewKey = version;
    previewText = '변경 확인 중…';
    try {
      const text = await window.readBaseDiff(node.worktreePath,entry);
      if (version !== previewKey) return;
      previewText = String(text).split('\n').filter(s => /^[+-]/.test(s) && !/^(\+\+\+|---) /.test(s))
        .slice(0,6).join('\n') || '텍스트 발췌 없음';
    } catch {
      if (version !== previewKey) return;
      previewText = '변경을 불러오지 못했습니다.';
    }
  }
  if (version === previewKey && output.isConnected) paintDiff(output,previewText);
}

function diffMeterEl(added, removed) {
  const { add, del, rest } = diffMeterCounts(added, removed, 5);
  const meter = document.createElement('span');
  meter.className = 'diff-meter';
  meter.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < add; i++) { const b = document.createElement('i'); b.className = 'add'; meter.append(b); }
  for (let i = 0; i < del; i++) { const b = document.createElement('i'); b.className = 'del'; meter.append(b); }
  for (let i = 0; i < rest; i++) meter.append(document.createElement('i'));
  return meter;
}
window.hermitDiffMeter = diffMeterEl;

function paintDiff(output, text) {
  output.replaceChildren();
  for (const line of text.split('\n')) {
    const span = el('span', line.slice(0,240));
    span.className = line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : '';
    output.append(span);
  }
}

function changes(cwd) {
  const box = el('section');
  box.className = 'progress-changes';
  const heading = el('h3','작업 폴더 변경');
  const headRight = el('span');
  headRight.className = 'progress-changes-head-right';
  const totals = el('span');
  totals.className = 'progress-changes-totals';
  const list = el('div');
  const refresh = action('새로고침', load);
  headRight.append(totals, refresh);
  heading.append(headRight);
  box.append(heading,list);
  async function load() {
    if (!box.isConnected || refresh.disabled || !cwd) return;
    refresh.disabled = true;
    try {
      const snapshot = await readWorkspaceChanges(cwd);
      if (!box.isConnected) return;
      list.replaceChildren();
      totals.replaceChildren();
      const files = snapshot.files || [];
      const { added: totalAdd, removed: totalDel } = summarizeDiffTotals(files);
      if (totalAdd > 0) totals.append(el('b', '+' + totalAdd));
      if (totalDel > 0) totals.append(el('i', '−' + totalDel));
      if (!files.length) list.append(el('p',snapshot.root ? '변경된 파일이 없습니다.' : 'Git 저장소가 아닙니다.'));
      for (const entry of files.slice(0,4)) {
        const file = action('', () => openDiffTab(cwd,entry).catch(report));
        file.title = entry.name + ' · ' + entry.kind;
        window.setPanelIconSvg(file,'file');
        file.append(el('span',entry.name));
        if (Number.isFinite(entry.added)) {
          file.append(el('b','+' + entry.added), el('i','−' + entry.removed), diffMeterEl(entry.added, entry.removed));
        }
        list.append(file);
      }
      if (files.length > 4) list.append(el('small','외 ' + (files.length - 4) + '건'));
      if (files.length) {
        const diff = await readReviewPatch(cwd,files[0]);
        if (!box.isConnected) return;
        const lines = String(diff).split('\n').filter(s => /^[+-]/.test(s) && !/^(\+\+\+|---) /.test(s)).slice(0,4);
        if (lines.length) {
          const output = el('pre');
          paintDiff(output,lines.join('\n'));
          list.append(output);
        }
      }
    } catch {
      list.append(el('p','변경을 확인할 수 없습니다.'));
    } finally { refresh.disabled = false; }
  }
  queueMicrotask(load);
  return box;
}

const BLOCKED_LABELS = {
  gate: '단계 시작 승인 대기',
  uncommitted: '커밋되지 않은 변경이 있어 대기 중',
  scope: '허용된 수정 범위를 벗어남',
  conflict: '병합 충돌 해결 필요',
  'provider-unavailable': '담당 CLI를 사용할 수 없어 대기 중'
};

async function runDockNodeAction(run, node, actionId, anchor) {
  const api = window.hermitDag;
  if (!api || !run || !node) return;
  if (anchor) anchor.disabled = true;
  try {
    switch (actionId) {
      case 'open': {
        const info = window.taskSessionInfo?.(node.taskId);
        if (info?.tab) window.activateWorkAreaTab?.(info.tab);
        else await window.resumeTaskSession?.(node.taskId);
        return;
      }
      case 'approve': api.approveGate?.(run.id, node.id, node.attempt); return;
      case 'commit': await api.commitNode?.(run.id, node.id); return;
      case 'ask-commit': api.askCommit?.(run.id, node.id); return;
      case 'accept-scope': api.acceptScope?.(run.id, node.id); return;
      case 'resolved': await api.resolveConflict?.(run.id, node.id); return;
      case 'skip': api.skipNode?.(run.id, node.id); return;
      case 'rerun': {
        const result = api.rerun?.(run.id, node.id, { attempt: node.attempt });
        if (result && !result.ok) {
          const reason = { running: '노드가 아직 돌고 있습니다.', 'running-dependents': '뒤 노드가 돌고 있습니다. 끝난 뒤 다시 실행하세요.', 'not-started': '아직 시작하지 않은 노드입니다.' }[result.error];
          if (reason) toast(reason, { kind: 'info', timeout: 4000 });
        }
        return;
      }
      case 'reassign': {
        const current = node.assignment?.provider ?? node.provider;
        const rect = anchor?.getBoundingClientRect?.() ?? { left: 200, bottom: 120 };
        const names = { claude: 'Claude', codex: 'Codex', agy: 'agy' };
        showContextMenu(
          ['claude', 'codex', 'agy'].filter(id => id !== current).map(id => [(names[id] ?? id) + '로 다시 실행 (고정)', () => api.reassign?.(run.id, node.id, id)]),
          rect.left, rect.bottom + 4, `'${node.title}' 담당 CLI`
        );
        return;
      }
      case 'repair':
        window.openOrchestration?.();
        window.hermitOrchestrationView?.reveal?.(run.id);
        return;
      default:
    }
  } catch (error) {
    report(error);
  } finally {
    if (anchor?.isConnected) anchor.disabled = false;
  }
}

// Each connector spans one row gap (30px height, 1.5px stroke). Animate 1.25s glide ONLY on edge entering active running node.
function connectors(before, after, nodes, selectedId) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 100 30');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  let flowApplied = false;
  after.forEach((step, i) => {
    const stepNode = nodes.get(step.id);
    const isRunning = step.state === 'working' || step.state === 'running';
    for (const id of stepNode?.dependsOn || []) {
      const j = before.findIndex(parent => parent.id === id);
      if (j < 0) continue;
      const x = 100 * (j + 0.5) / before.length;
      const y = 100 * (i + 0.5) / after.length;
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', `M${x} 0 V9 Q${x} 15 ${x + Math.sign(y - x)} 15 H${y - Math.sign(y - x)} Q${y} 15 ${y} 21 V30`);
      path.setAttribute('vector-effect', 'non-scaling-stroke');
      if (directEdgeHighlight(id, step.id, selectedId)) path.dataset.highlight = 'true';
      if (isRunning && !flowApplied) {
        path.dataset.flow = 'true';
        flowApplied = true;
      }
      svg.append(path);
    }
  });
  return svg;
}

let activityFilter = 'all'; // R02: all | tool | file | error
function filterActivityRows(rows, filter) {
  if (!filter || filter === 'all') return rows;
  return rows.filter(r => {
    const text = String(r.text || '').toLowerCase();
    const src = String(r.source || '').toLowerCase();
    if (filter === 'error') return r.failed || r.status === 'failed' || /실패|오류|error|fail|종료 [1-9]/.test(text);
    if (filter === 'file') return /파일|읽기|수정|편집|read|edit|write|\.(js|mjs|cjs|ts|kt|py|css|html|md|json)/.test(text + ' ' + src);
    if (filter === 'tool') return !r.result || /도구|실행|tool|read|edit|bash|grep|search/.test(src + ' ' + text);
    return true;
  });
}

let folderBox;
let timer, key, picked, selected, previous, lastRows = [];
let lastTerminalPaneId = null;
function draw(force = false) {
  const mode = panel.dataset.review;
  // 07·09.5·D07.1: 접힌 패널이나 다른 도크 탭에서는 DOM/DAG 재계산을 멈춘다(원본 이벤트 수집은 유지).
  if (panel.dataset.collapsed === 'true' || (mode !== 'execution' && mode !== 'activity')) return;

  // 멀티 에이전트 '전체' 플릿 관제 뷰
  if (window.hermitReviewPin?.isFleetMode?.()) {
    const items = typeof terminalItems === 'function' ? terminalItems().filter(it => it.pane && !it.pane.exited) : [];
    const activeRuns = [...(window.hermitDag?.getRuns() ?? []), ...(window.hermitOrchestrator?.getRuns() ?? [])]
      .filter(r => !['completed', 'cancelled'].includes(r.status));
    const mergedRows = [];
    for (const it of items) {
      for (const r of activityRows(liveRuns.get(it.pane.runId), it.pane.records)) {
        mergedRows.push({ ...r, agent: it.agent, sessionName: it.customName || it.task?.name || it.project || it.name, item: it });
      }
    }
    mergedRows.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    const fleetSig = JSON.stringify(['fleet', mode, activityFilter, items.map(it => [it.id, it.state, it.signalAt, it.detectedSummary, it.branch]), activeRuns.map(r => [r.id, r.status]), mergedRows.slice(0, 12).map(r => r.at)]);
    if (!force && previous === fleetSig) return;
    previous = fleetSig;

    const body = document.createDocumentFragment();
    if (mode === 'activity') {
      const head = el('div');
      head.className = 'progress-activity-head';
      const title = el('div');
      title.className = 'progress-activity-title';
      const back = action('‹ 실행', () => setReview('execution'));
      back.className = 'progress-activity-back';
      title.append(back, el('strong', '전체 에이전트 활동'));
      head.append(title, el('span', items.length + '개 세션'));
      body.append(head);
      const filterBar = el('div');
      filterBar.className = 'progress-activity-filters';
      for (const [fid, flabel] of [['all', '전체'], ['tool', '도구'], ['file', '파일'], ['error', '오류']]) {
        const fbtn = action(flabel, () => { activityFilter = fid; draw(true); });
        fbtn.setAttribute('aria-pressed', String(activityFilter === fid));
        filterBar.append(fbtn);
      }
      body.append(filterBar);
      const shown = filterActivityRows(mergedRows, activityFilter);
      if (shown.length) {
        const tl = el('div');
        tl.className = 'progress-timeline';
        for (const r of shown.slice(0, 80)) {
          const ev = action('', () => goToTerminal(r.item));
          ev.className = 'progress-event';
          ev.append(el('small', time(r.at)), el('strong', r.sessionName + ' · ' + r.source), el('span', r.text));
          tl.append(ev);
        }
        body.append(tl);
      } else {
        body.append(el('p', '확인된 통합 활동 기록이 없습니다.'));
      }
      host.replaceChildren(body);
      return;
    }

    // 1) 상단 요약 & 멀티 액션
    const summaryBar = el('div');
    summaryBar.className = 'fleet-overview-head';
    const waiting = items.filter(it => it.state === 'waiting');
    const working = items.filter(it => it.state === 'working' || it.state === 'running');
    const failed = items.filter(it => it.state === 'failed');
    const metrics = el('div');
    metrics.className = 'fleet-metrics';
    const addMetric = (labelText, valueText, stateKind) => {
      const m = el('div');
      m.className = 'fleet-metric';
      if (stateKind) m.dataset.state = stateKind;
      m.append(el('strong', String(valueText)), el('span', labelText));
      metrics.append(m);
    };
    addMetric('활성', items.length, items.length ? 'working' : 'idle');
    addMetric('작업/실행', working.length, working.length ? 'working' : 'idle');
    addMetric('승인·입력 대기', waiting.length, waiting.length ? 'waiting' : 'idle');
    addMetric('실패', failed.length, failed.length ? 'failed' : 'idle');
    summaryBar.append(metrics);

    const quickRow = el('div');
    quickRow.className = 'fleet-quick-actions';
    quickRow.append(
      action('현황판 열기', () => window.openAgentsBoard?.()),
      action('파이프라인 실행', () => window.openOrchestration?.({ compose: true })),
      action('전체 변경 보기', () => window.hermitDock?.visit('changes'))
    );
    summaryBar.append(quickRow);
    body.append(summaryBar);

    // 2) 응답 필요 / 승인 대기 카드
    if (waiting.length) {
      const waitSec = el('section');
      waitSec.className = 'fleet-section';
      waitSec.append(el('h3', `승인·입력 대기 (${waiting.length})`));
      for (const it of waiting) {
        const card = el('div');
        card.className = 'fleet-card fleet-card-waiting';
        const top = el('div');
        top.className = 'fleet-card-top';
        const tile = window.hermitGlyphs?.agentTile?.(it.agent, { size: 22, tile: true });
        if (tile) top.append(tile);
        const info = el('div');
        info.className = 'fleet-card-info';
        info.append(el('strong', it.customName || it.task?.name || it.project || it.name), el('small', it.detectedSummary || '응답 필요'));
        top.append(info);
        card.append(top);
        const acts = el('div');
        acts.className = 'fleet-card-actions';
        const decisions = window.hermitApprovalDock?.decisionButtons?.(it, { onSent: () => draw(true) }) ?? [];
        acts.append(...decisions, action('이동', () => goToTerminal(it)));
        card.append(acts);
        waitSec.append(card);
      }
      body.append(waitSec);
    }

    // 3) 활성 에이전트 플릿 카드 목록
    const roster = el('section');
    roster.className = 'fleet-section';
    roster.append(el('h3', `활성 세션 (${items.length})`));
    if (!items.length) {
      roster.append(el('p', '실행 중인 세션이 없습니다. 왼쪽 상단 + 버튼으로 에이전트를 시작하세요.'));
    } else {
      for (const it of items) {
        const card = el('div');
        card.className = 'fleet-card';
        card.dataset.state = it.state || 'idle';
        const num = window.hermitReviewPin?.paneIndexOf?.(it.pane) || 0;
        const top = el('div');
        top.className = 'fleet-card-top';
        const tile = window.hermitGlyphs?.agentTile?.(it.agent, { size: 24, tile: true });
        if (tile) top.append(tile);
        const info = el('div');
        info.className = 'fleet-card-info';
        const nameRow = el('div');
        nameRow.className = 'fleet-card-name';
        if (num > 0) nameRow.append(el('span', '#' + num));
        nameRow.append(el('strong', it.customName || it.task?.name || it.project || it.name));
        const stBadge = el('span', window.hermitGlyphs?.stateDisplayLabel?.(window.hermitGlyphs?.glyphState?.(it) || it.state) || it.state);
        stBadge.className = 'fleet-card-state';
        stBadge.dataset.state = it.state || 'idle';
        nameRow.append(stBadge);
        const subText = [it.project, it.branch, it.detectedSummary || it.text].filter(Boolean).join(' · ');
        info.append(nameRow, el('small', subText));
        top.append(info);
        card.append(top);

        const acts = el('div');
        acts.className = 'fleet-card-actions';
        acts.append(
          action('상세 검토', () => window.hermitReviewPin?.selectPaneScope?.(it.pane)),
          action('터미널로', () => goToTerminal(it))
        );
        card.append(acts);
        roster.append(card);
      }
    }
    body.append(roster);

    // 4) 진행 중인 오케스트레이션/DAG
    if (activeRuns.length) {
      const pipeSec = el('section');
      pipeSec.className = 'fleet-section';
      pipeSec.append(el('h3', `실행 중인 흐름 (${activeRuns.length})`));
      for (const r of activeRuns.slice(0, 4)) {
        const btn = action(r.goal || r.id, () => { window.openOrchestration?.(); window.hermitOrchestrationView?.reveal?.(r.id); });
        btn.className = 'fleet-run-row';
        pipeSec.append(btn);
      }
      body.append(pipeSec);
    }

    // 5) 통합 최근 활동
    const actHead = el('h3', '통합 최근 활동');
    actHead.append(action('전체 보기 ›', () => setReview('activity')));
    body.append(actHead);
    if (mergedRows.length) {
      for (const r of mergedRows.slice(0, 5)) {
        const ev = action('', () => goToTerminal(r.item));
        ev.className = 'progress-event';
        ev.append(el('small', time(r.at)), el('strong', r.sessionName + ' · ' + r.source), el('span', r.text));
        body.append(ev);
      }
    } else {
      body.append(el('p', '아직 기록된 활동이 없습니다.'));
    }
    host.replaceChildren(body);
    return;
  }

  let pane = window.hermitReviewPin?.getPane() ?? currentPane();
  const active = workAreaFor()?.current;
  // B2: 현황판·복원 카드·문서처럼 터미널이 아닌 탭에 포커스가 가면 패널이 통째로 비었다. 마지막으로 본 터미널을 계속 보인다.
  if (pane) lastTerminalPaneId = pane.id;
  else if (!active?.isAgentChat && lastTerminalPaneId && typeof panes !== 'undefined') {
    const last = panes.get(lastTerminalPaneId);
    if (last && !last.exited) pane = last;
  }
  const chat = !window.hermitReviewPin?.isPinned() && active?.isAgentChat ? active : null;
  const cwd = chat?.cwd || pane?.promptDirectory || pane?.cwd;
  const next = JSON.stringify([mode, chat?.id, cwd, pane?.id, pane?.runId, pane?.cwd, pane?.tab?.task?.id]);
  if (key !== next) {
    key = next;
    folderBox = null;
    previous = picked = selected = null;
    lastRows = [];
    host.scrollTop = 0;
  }
  if (chat) {
    const turns = window.hermitAgentChat?.activeChats.get(chat.chatId)?.turns || [];
    const chatActivity = activityRows(null, null, turns);
    const signature = JSON.stringify([key,mode,turns.length,turns.at(-1)?.status,chatActivity.length,chatActivity[0]?.at]);
    if (!force && previous === signature) return;
    previous = signature;
    const folderName = (cwd || '').split(/[\\/]/).filter(Boolean).at(-1) || '';
    const branchName = (typeof gitHeadFor === 'function' ? gitHeadFor(cwd)?.branch : '') || '';
    if (mode === 'activity') {
      const actHead = activityHead(chat.name, chat.provider);
      const timeline = el('div');
      timeline.className = 'progress-timeline';
      for (const row of chatActivity.slice(0, 100)) {
        const event = el('div');
        event.className = 'progress-event';
        event.append(el('small',time(row.at)),el('strong',row.source),el('span',row.text));
        timeline.append(event);
      }
      host.replaceChildren(actHead, chatActivity.length ? timeline : el('p','확인된 실행 기록이 없습니다.'));
      return;
    }
    if (window.hermitUi?.isNext()) {
      const last = turns.at(-1);
      const live = last && { prompt: last.userText ? { text: last.userText, at: last.startedAt } : null, tools: last.tools.map(tool => ({ ...tool, target: typeof tool.input === 'string' ? tool.input.split('\n', 1)[0].slice(0, 160) : '' })),
        reply: last.assistantText ? { text: last.assistantText.slice(0, 600), at: last.startedAt + (last.durationMs ?? 0) } : null };
      const empty = el('p', '아직 보낸 메시지가 없습니다. 채팅을 시작하면 요청과 한 일이 여기에 보입니다.');
      empty.className = 'rp-empty';
      empty.dataset.key = 'empty';
      const working = last?.status === 'streaming';
      morphChildren(host, [last ? null : empty, requestBox(live), working ? null : answerBox(live), workBox(live, { working }), cwd ? folderBox ??= filesBox(cwd) : null].filter(Boolean));
      return;
    }
    const label = el('small', launcherName(chat.provider,true));
    label.className = 'progress-provider-label';
    const icon = window.hermitGlyphs?.agentTile?.(chat.provider, { size:14, tile:false });
    if (icon) label.prepend(icon);
    const heading = el('h2',chat.name);
    const sub = el('small', [folderName, branchName].filter(Boolean).join(' · '));
    const stateBox = el('section');
    stateBox.className = 'progress-state-box';
    stateBox.append(
      el('h3','현재 상태'),
      el('p', turns.length ? '대화 ' + turns.length + '건' : '입력 준비'),
      el('small','연결된 실행 계획이 없습니다.'),
      action('세션 활동 보기 ›', () => setReview('activity'))
    );
    host.replaceChildren(label, heading, ...(sub.textContent ? [sub] : []), stateBox);
    if (cwd) host.append(folderBox ??= changes(cwd));
    const actHeading = el('h3','최근 활동');
    actHeading.append(action('전체 보기 ›', () => setReview('activity')));
    host.append(actHeading);
    for (const row of chatActivity.slice(0, 4)) {
      const event = el('div');
      event.className = 'progress-event';
      event.append(el('small',time(row.at)),el('strong',row.source),el('span',row.text));
      host.append(event);
    }
    if (!chatActivity.length) {
      for (const turn of turns.slice(-4).reverse()) host.append(el('p',String(turn.userText || turn.status || '').slice(0,120)));
      if (!turns.length) host.append(el('p','아직 보낸 메시지가 없습니다.'));
    }
    return;
  }
  if (!pane) {
    previous = null;
    host.replaceChildren(el('p','열린 터미널이 없습니다. 새 세션을 열거나 목록에서 고르면 그 실행이 여기에 보입니다.'), action('세션 선택', () => openReview('agents')));
    return;
  }
  const item = paneItem(pane);
  const runs = linkedRuns([...(window.hermitDag?.getRuns() ?? []), ...(window.hermitOrchestrator?.getRuns() ?? [])], item.task?.id);
  const run = runs.find(r => r.id === picked) ?? runs[0];
  const model = run && progressModel(run);
  const rows = activityRows(liveRuns.get(pane.runId), pane.records);
  const status = signal(item);
  const live = liveRuns.get(pane.runId) ?? null;
  const next2 = window.hermitUi?.isNext();
  // 새 화면은 시간 글("3분 전")도 맞아야 하므로 1분마다 한 번은 다시 그린다.
  const signature = JSON.stringify([key, mode, status, item.signalAt, rows, runs.map(r => r.id), model, selected, ...(next2 ? [item.state, item.text, live?.prompt, live?.reply, live?.tools, live?.files, item.task?.verification, item.task && runtime(item.task).pullRequest, Math.floor(Date.now() / 60000)] : [])]);
  if (!force && previous === signature) return;
  if (!force && mode === 'activity' && host.scrollTop > 12 && lastRows.length) {
    const count = rows.filter(r => r.at > lastRows[0].at).length;
    if (count) {
      const more = host.querySelector('.new-activity') ?? action('', () => { host.scrollTop = 0; draw(true); });
      more.className = 'new-activity';
      more.textContent = '새 활동 ' + count + '개';
      host.prepend(more);
      return;
    }
  }
  previous = signature;
  lastRows = rows;
  const body = document.createDocumentFragment();
  const buttons = el('div');
  buttons.className = 'progress-quick-links';
  const activeFocused = typeof currentPane === 'function' ? currentPane() : null;
  // 이미 포커스 중인 터미널이면 중복 '터미널로' 버튼을 생략하고, 다른 패인에 고정돼 있을 때만 보인다.
  if (!activeFocused || activeFocused !== pane) {
    const go = action('터미널로', () => { if (panes.get(pane.id) === pane) goToTerminal(item); });
    buttons.append(go);
  }
  buttons.append(
    action('변경 보기', () => window.hermitDock.visit('changes')),
    action('세션 활동', () => setReview('activity')),
    action('전체 관제', () => window.hermitReviewPin?.setFleetMode?.(true))
  );
  if (mode === 'execution' && model) {
    if (runs.length > 1) {
      const choice = el('select');
      choice.ariaLabel = '실행 선택';
      for (const r of runs) choice.add(new Option(r.goal || r.id, r.id, false, r === run));
      choice.onchange = () => { picked = choice.value; selected = null; draw(true); };
      body.append(choice);
    }
    const planHead = el('div');
    planHead.className = 'progress-plan-head';
    planHead.append(el('small','실행 계획 / ' + ((cwd || '').split(/[\\/]/).filter(Boolean).at(-1) || '')));
    // v2 D2: 파이프라인도 선형 DAG로 바꿔 같은 실행 지도로 연다.
    if (!model.error) {
      const expandBtn = action('', () => showExecutionMap(graphOf(run)));
      expandBtn.className = 'icon-button progress-map-btn';
      expandBtn.title = expandBtn.ariaLabel = '실행 지도 열기';
      window.setPanelIconSvg?.(expandBtn, 'expand');
      planHead.append(expandBtn);
    }
    body.append(planHead, el('h2',model.title));
    const planMeta = el('div');
    planMeta.className = 'progress-plan-meta';
    const metaLeft = el('span');
    metaLeft.textContent = [model.stateLabel, model.progress + ' 완료'].filter(Boolean).join('  ');
    const blockedCount = (run.nodes ?? []).filter(n => n.status === 'blocked').length;
    if (blockedCount > 0) {
      const badge = el('span', STATE_NAMES.blocked + ' ' + blockedCount);
      badge.className = 'progress-blocked-badge';
      metaLeft.append(' ', badge);
    }
    planMeta.append(metaLeft);
    if (model.elapsed) planMeta.append(el('small', model.elapsed));
    body.append(planMeta);
    if (model.reason) body.append(el('p',model.reason.text));
    if (model.error) body.append(el('p',model.error + ' · 읽기 전용'));
    const steps = model.levels.flat();
    const chosen = steps.find(s => s.id === selected) ?? steps.find(s => s.current) ?? steps[0];
    const nodes = new Map(run.nodes?.map(n => [n.id,n]));
    const meter = el('div');
    meter.className = 'progress-segments';
    for (const step of steps) {
      const segment = el('span');
      segment.dataset.state = step.state;
      segment.title = step.title;
      meter.append(segment);
    }
    body.append(meter);
    const graph = el('div');
    graph.className = 'progress-graph';
    // 09.2·V06.1·R01.1: 360px 이상, 노드 6개 이하, 단계별 최대 2개일 때만 간략 그래프, 그 외에는 같은 ID·순서의 키보드 목록.
    const panelWidth = Math.floor(panel.getBoundingClientRect?.().width || 392);
    const useGraph = panelWidth >= 360 && steps.length <= 6 && !model.error && model.levels.every(lv => lv.length <= 2);
    graph.dataset.layout = useGraph ? 'graph' : 'list';
    let prior;
    for (const level of model.levels) {
      const layout = useGraph ? levelLayout(level, Boolean(model.error)) : 'list';
      if (useGraph && run.nodes && prior && prior.length <= 2 && level.length <= 2) {
        graph.append(connectors(prior, level, nodes, chosen?.id));
      }
      prior = level;
      const row = el('div');
      row.className = layout === 'pair' ? 'pair linked' : layout === 'single' ? 'linked' : 'parallel-list';
      for (const step of level) {
        const deps = nodes.get(step.id)?.dependsOn ?? [];
        const depNames = Array.isArray(deps) ? deps.map(id => nodes.get(id)?.title || id) : [];
        const depLine = depNames.length ? '선행: ' + depNames.join(', ') : '';
        const label = [step.title, [step.providers.join(', '),stateText(step.state)].filter(Boolean).join(' · ')];
        if (depLine) label.push(depLine);
        const b = action(label.join('\n'), () => { selected = step.id; draw(true); });
        b.dataset.nodeId = step.id;
        b.title = label.join('\n');
        const title = el('strong',step.title);
        const symbol = window.hermitGlyphs?.stateIconSvg?.(step.state, { size:14 });
        if (symbol) title.prepend(symbol);
        const detail = el('small',label[1]);
        if (step.providers.length === 1) {
          const icon = window.hermitGlyphs?.agentTile?.(step.providers[0],{size:22,tile:true});
          if (icon) detail.prepend(icon);
        }
        b.replaceChildren(title,detail);
        if (label[2]) b.append(el('small',label[2]));
        b.dataset.state = step.state;
        b.setAttribute('aria-pressed', String(step === chosen));
        row.append(b);
      }
      graph.append(row);
    }
    body.append(graph);
    if (chosen) {
      const n = nodes.get(chosen.id);
      const stepIndex = steps.indexOf(chosen);
      const detailHead = el('h3','');
      const headTitle = el('span', chosen.title);
      if (chosen.providers.length === 1) {
        const icon = window.hermitGlyphs?.agentTile?.(chosen.providers[0],{size:15,tile:false});
        if (icon) headTitle.prepend(icon);
      }
      detailHead.append(headTitle);
      if (stepIndex >= 0) {
        const pad = num => String(num).padStart(2, '0');
        detailHead.append(el('small', pad(stepIndex + 1) + ' / ' + pad(steps.length)));
      }
      body.append(detailHead);
      const blockedText = n?.blockedReason ? (BLOCKED_LABELS[n.blockedReason] || n.blockedReason) : '';
      body.append(el('p', n?.summaryLine || blockedText || chosen.tip || chosen.detail));
      if (n?.verifyResult) body.append(el('p',n.verifyResult.profile + ' · ' + n.verifyResult.verdict));
      // V06.4: 시도 이력(이전 실패 근거와 현재 시도를 구분해 표시)
      if (n && (Number(n.attempt) > 1 || (Array.isArray(n.attempts) && n.attempts.length > 0))) {
        const hist = el('div');
        hist.className = 'progress-attempt-history';
        hist.append(el('small', `시도 이력 · 현재 #${n.attempt ?? 1}회`));
        for (const att of (n.attempts ?? []).slice(-3)) {
          hist.append(el('div', `#${att.attempt ?? '?'} · ${att.verdict || att.status || '기록'}${att.summary ? ' · ' + att.summary : ''}`));
        }
        body.append(hist);
      }
      if (run.nodes && n && !model.error) {
        const allowed = nodeActions(run, n);
        if (allowed.length) {
          const actionRow = el('div');
          actionRow.className = 'progress-node-actions';
          for (const [actLabel, actId] of allowed) {
            const btn = action(actLabel, () => runDockNodeAction(run, n, actId, btn));
            if (actId === 'approve') btn.className = 'primary';
            actionRow.append(btn);
          }
          body.append(actionRow);
        }
      }
      if (!model.error && n?.changed?.length && n.worktreePath && n.startSha && n.headSha) {
        body.append(el('small','이 단계에 연결된 변경 · ' + n.changed.length));
        for (const name of n.changed) {
          const entry = {name,kind:'base',base:n.startSha,target:n.headSha,scopeLabel:chosen.title};
          const folder = n.worktreePath;
          body.append(action(name, () => openDiffTab(folder,entry).catch(report)));
        }
        const output = el('pre');
        body.append(output);
        queueMicrotask(() => excerpt(n,n.changed[0],output));
      }
    }
    if (!model.error) {
      buttons.append(action('실행 지도', () => showExecutionMap(graphOf(run))));
      buttons.append(action('상세 열기', () => { window.openOrchestration(); window.hermitOrchestrationView?.reveal(run.id); }));
    }
  } else if (mode === 'execution') {
    // 상단 .review-task-header에 이미 에이전트·이름·브랜치가 표시되므로 이중 큰 제목을 생략하고 상태 카드로 바로 시작한다.
    const stateBox = el('section');
    stateBox.className = 'progress-state-box progress-status-card';
    const stateRow = el('div');
    stateRow.className = 'progress-state-row';
    const stGlyph = window.hermitGlyphs?.stateIconSvg?.(window.hermitGlyphs?.glyphState?.(item) || item.state, { size: 15 });
    if (stGlyph) stateRow.append(stGlyph);
    const stText = el('strong', status);
    stateRow.append(stText);
    stateBox.append(
      stateRow,
      el('small', item.signalAt ? '마지막 신호 · ' + time(item.signalAt) : '실시간 활동 대기 중')
    );
    body.append(stateBox);
    if (item.state === 'waiting') {
      const decisionBtns = window.hermitApprovalDock?.decisionButtons?.(item, { onSent: () => draw(true) }) ?? [];
      if (decisionBtns.length) {
        const approvalBox = el('section');
        approvalBox.className = 'progress-approval-box';
        const waitDetail = liveRuns.get(pane.runId)?.waitDetail || item.pane?.detectedSummary;
        if (waitDetail) approvalBox.append(el('pre', waitDetail));
        const row = el('div');
        row.className = 'progress-node-actions';
        row.append(...decisionBtns);
        approvalBox.append(row);
        body.append(approvalBox);
      }
    }
  } else {
    body.append(activityHead(item.customName || item.task?.name || item.name, item.agent || pane.launcher || 'shell'));
    // R02: 전체·도구·파일·오류 필터 줄
    const filterBar = el('div');
    filterBar.className = 'progress-activity-filters';
    filterBar.setAttribute('role', 'group');
    filterBar.setAttribute('aria-label', '활동 필터');
    for (const [fid, flabel] of [['all', '전체'], ['tool', '도구'], ['file', '파일'], ['error', '오류']]) {
      const fbtn = action(flabel, () => { activityFilter = fid; draw(true); });
      fbtn.setAttribute('aria-pressed', String(activityFilter === fid));
      filterBar.append(fbtn);
    }
    body.append(filterBar);
  }
  if (next2 && mode === 'execution') { drawRun({ pane, item, live, model, body, cwd, rows }); return; }
  if (mode === 'execution') body.append(buttons);
  if (!model && mode === 'execution' && cwd) body.append(folderBox ??= changes(cwd));
  if (mode === 'execution') {
    const heading = el('h3','최근 활동');
    heading.append(action('전체 보기 ›', () => setReview('activity')));
    body.append(heading);
  }
  const shownRows = mode === 'activity' ? filterActivityRows(rows, activityFilter) : rows;
  const eventHost = mode === 'activity' ? el('div') : body;
  if (mode === 'activity') eventHost.className = 'progress-timeline';
  for (const row of shownRows.slice(0, mode === 'activity' ? 100 : 4)) {
    const event = row.result ? action('', () => setReview('results')) : el('div');
    event.className = 'progress-event';
    event.append(el('small',time(row.at)),el('strong',row.source),el('span',row.text));
    eventHost.append(event);
  }
  if (mode === 'activity' && shownRows.length) body.append(eventHost);
  if (!shownRows.length) {
    const emptyWrap = el('div');
    emptyWrap.className = 'progress-empty';
    emptyWrap.append(el('p', mode === 'activity' && activityFilter !== 'all' ? '선택한 필터에 맞는 활동이 없습니다.' : '확인된 실행 기록이 없습니다.'));
    if (mode === 'activity' && activityFilter !== 'all') {
      emptyWrap.append(action('필터 해제', () => { activityFilter = 'all'; draw(true); }));
    }
    body.append(emptyWrap);
  }
  const index = [...host.querySelectorAll('button,select')].indexOf(document.activeElement);
  const top = host.scrollTop;
  host.replaceChildren(body);
  host.querySelectorAll('button,select')[index]?.focus({ preventScroll:true });
  host.scrollTop = top;
}
// 새 실행 탭: 요청 · 한 일 · 답 · 바뀐 파일 · 병합까지. 파이프라인이면 단계 그림이 맨 위에 온다.
function drawRun({ pane, item, live, model, body, cwd, rows }) {
  const nodes = [];
  if (model) {
    const plan = el('section');
    plan.className = 'rp-plan';
    plan.dataset.key = 'plan';
    plan.dataset.live = previous;
    plan.append(body);
    nodes.push(plan);
  }
  nodes.push(failureBox(item), requestBox(live), ['done', 'idle'].includes(item.state) ? answerBox(live) : null, workBox(live, { working: item.state === 'working' }));
  if (cwd) {
    nodes.push(folderBox ??= filesBox(cwd));
    // 에이전트가 파일을 고쳤거나 턴이 끝나면 목록도 다시 읽는다.
    const seen = [live?.files?.length ?? 0, item.state === 'working'].join();
    if (folderBox.dataset.seen !== undefined && folderBox.dataset.seen !== seen) folderBox.querySelector('h3 button')?.click();
    folderBox.dataset.seen = seen;
  }
  nodes.push(mergeBox(item, { stale: item.task ? window.hermitReviewHeader?.verificationStale(item.task) : false }));
  if (!live?.prompt && !live?.tools?.length && !model) {
    const empty = el('p', item.agent === 'shell' ? '셸입니다. 실행한 명령은 결과 탭에 쌓입니다.' : item.agent === 'agy' ? '이 CLI는 대화 기록을 남기지 않아 요청과 도구를 보여 줄 수 없습니다.' : '터미널에 요청을 보내면 요청과 한 일이 여기에 보입니다.');
    empty.className = 'rp-empty';
    empty.dataset.key = 'empty';
    nodes.unshift(empty);
  }
  if (rows.length) {
    const more = action('세션 활동 모두 보기', () => setReview('activity'));
    more.className = 'rp-more';
    more.dataset.key = 'more';
    more.dataset.live = 'more';
    nodes.push(more);
  }
  host.onclick = event => handleRunAct(event, item, () => draw(true));
  morphChildren(host, nodes.filter(Boolean));
}
function filesBox(cwd) {
  const section = changes(cwd);
  section.classList.add('rp-box');
  section.dataset.key = 'files';
  section.dataset.live = cwd;
  section.querySelector('h3').firstChild.textContent = '바뀐 파일';
  return section;
}

function sync() {
  clearInterval(timer);
  if (document.hidden || panel.dataset.collapsed === 'true' || panel.classList.contains('closed-target') ||
    !['execution','activity'].includes(panel.dataset.review)) return;
  draw();
  timer = setInterval(draw, 1000);
}
// B2: 패널이 접혀 있거나 다른 탭일 때도 마지막으로 고른 터미널을 기억해 둔다.
document.addEventListener('hermit-selection', event => {
  const id = event.detail?.paneId;
  const pane = id && typeof panes !== 'undefined' ? panes.get(id) : null;
  if (pane) lastTerminalPaneId = pane.id;
});
window.hermitReviewExecution = { lastPaneId: () => lastTerminalPaneId };
new MutationObserver(sync).observe(panel, { attributes:true, attributeFilter:['data-review','data-collapsed','class'] });
// 화면 구성을 바꾸면 결과·변경·대상 줄까지 그 화면의 모양으로 다시 그린다.
document.addEventListener('hermit-ui-change', () => {
  folderBox = previous = null;
  host.replaceChildren();
  document.querySelector('#commands > .rp-result')?.remove();
  window.hermitReviewHeader?.schedule();
  renderResults();
  refreshGit(true);
  sync();
});
for (const event of ['visibilitychange','hermit-selection','hermit-dag-change','hermit-pipeline-change','hermit-review-scope-change']) document.addEventListener(event, sync);
sync();
