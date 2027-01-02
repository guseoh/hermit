// 왼쪽 패널(설계 H-2): 찾기 · 보기 셋 · 기다리는 일 · 프로젝트 카드와 작업 줄 · 아래 단추.
// 상태와 항목은 terminalItems() 하나에서 읽고, 셈은 core/side-model.mjs가 한다. 여기는 그리기와 누름만 맡는다.
// 누름은 #side-next 하나에서 위임으로 받는다(다시 그려도 단추가 끊기지 않게).
import { liveTime } from '../ui/live-time.mjs';
import { el, icon, morphChildren } from '../ui/morph.mjs';
import { applyOrder, askText, groupByStatus, itemAt, lanePercents, laneSegments, laneText, matches, moveKey, normalizeSidePrefs, nowText, pickDensity, recentGroups, recentStamp, rowTitle, runSettled, selectedShape, sideViews, spanText, splitIdle, statusOf, toolText } from '../core/side-model.mjs';
import { attentionLabel, orderNeeds, runNeeds, runSummary, splitLater, stepGlyph } from '../core/run-attention.mjs';
import { stepsOf } from '../core/task-graph.mjs';
import { createProjectSummaryScheduler, distinctTitles } from '../core/sidebar-model.mjs';
import { sameFolderWorking } from '../core/control-model.mjs';
import { editOverlaps } from '../core/edit-overlap.mjs';
import { workSummary } from '../core/work-groups.mjs';
import { createBroadcast } from './broadcast.mjs';
import { ciTag } from '../core/pull-model.mjs';
import { lineCountText, summaryOf } from '../core/review-rules.mjs';
import { countedGroups, leftBehind, workStateText } from '../core/work-state.mjs';

export const sidePrefsKey = 'hermit-side-v1';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const byId = id => document.getElementById(id);
  const panel = byId('workspaces-panel');
  const root = el('div', { id: 'side-next', data: { sidebarContent: '' } });
  const find = el('input', { id: 'side-find', type: 'search', placeholder: '이 작업대에서 찾기', 'aria-label': '이 작업대에서 작업, 요청, 파일 찾기', spellcheck: 'false' });
  const views = el('div', { class: 'sn-seg', role: 'group', 'aria-label': '보기' }, sideViews.map(view => el('button', { data: { act: 'view', view: view.id } }, view.title)));
  const need = el('section', { class: 'sn-need', hidden: true, 'aria-label': '기다리는 일' });
  const list = el('div', { class: 'sn-list', role: 'list', 'aria-label': '작업 목록' });
  const runs = el('div', { class: 'sn-runs' });
  const foot = el('footer', { class: 'sn-foot' });
  const top = el('div', { class: 'sn-top' }, el('label', { class: 'sn-find' }, el('span', { class: 'nx-i', 'aria-hidden': 'true', data: { icon: 'search' } }), find), views);
  const map = el('section', { class: 'sn-map', hidden: true, 'aria-label': '분할 지도' });
  root.append(top, need, list, runs, map, foot);
  const rail = el('nav', { id: 'side-rail', 'aria-label': '좁은 작업 목록' });
  // 실행 프로필 칩(#space-run-bar)은 목록 아래에 둔다. 내용은 workspace/sidebar-rows.js가 채운다.
  const runBar = byId('space-run-bar');
  runBar.before(rail, root);
  runs.append(runBar);

  let prefs;
  try { prefs = normalizeSidePrefs(JSON.parse(localStorage.getItem(sidePrefsKey) ?? '{}')); } catch { prefs = normalizeSidePrefs({}); }
  const savePrefs = () => localStorage.setItem(sidePrefsKey, JSON.stringify(prefs));
  const idleOpen = new Set();
  const stagesClosed = new Set();
  let needAll = false;
  let held = null; // 상태 보기에서 자리를 지키는 동안의 묶음(항목 → 묶음 이름)
  let rows = new Map(); // data-key → { item, run, task }
  let needRows = new Map();
  let groupsNow = [];
  let stats = { renders: 0, lastMs: 0 };

  const summaries = createProjectSummaryScheduler({
    fetchSummary: folder => window.workbench?.gitProjectSummary?.(folder) ?? Promise.resolve(null),
    minIntervalMs: 30000, maxConcurrent: 2, onUpdate: () => window.scheduleTerminalList?.()
  });
  document.addEventListener('hermit-git-status', event => {
    const { cwd, snapshot } = event.detail ?? {};
    if (snapshot?.totals) summaries.accept(cwd, summaryOf(snapshot));
  });
  document.addEventListener('hermit-features-change', () => window.scheduleTerminalList?.());
  document.addEventListener('hermit-agent-hook', event => {
    if (!['done', 'failed'].includes(event.detail?.state)) return;
    const item = event.detail.pane && typeof paneItem === 'function' ? paneItem(event.detail.pane) : null;
    if (item?.projectFolder) summaries.request(item.projectFolder);
  });

  const label = agent => window.hermitTerminalModel?.agentLabel(agent) ?? agent;
  const runOf = item => (item?.pane?.runId ? liveRuns.get(item.pane.runId) ?? null : null);
  const isCurrent = item => Boolean(item.isChat ? workAreaFor()?.current === item.tab : item.pane && currentPane() === item.pane);
  const orderKey = item => (item.task?.id ? 'task:' + item.task.id : item.id);
  const rawTitle = item => rowTitle(item, runOf(item), label);
  let titles = new Map();
  const titlePrompts = new Map();
  const promptOf = item => {
    const run = runOf(item);
    return run?.firstPrompt ?? run?.prompt?.text;
  };
  // 목록을 다시 그리기 전 도착한 첫 요청을 옛 셸 이름으로 덮지 않는다.
  const title = item => titlePrompts.get(item.id) === promptOf(item) ? titles.get(item.id) ?? rawTitle(item) : rawTitle(item);
  const broadcast = createBroadcast({ list, title, refresh: () => tasksSidebar() });
  foot.before(broadcast.box);
  const metaKeyOf = group => (group.folder ? projectKey(group.folder) : group.key);
  const mark = (agent, options = {}) => window.hermitGlyphs?.agentTile(agent, { size: 16, tile: false, ...options }) ?? '';
  const glyph = (item, size = 12) => window.hermitGlyphs?.stateIconSvg(window.hermitGlyphs.glyphState(item), { size }) ?? '';

  // ── 조각 ──────────────────────────────────────────────────────────────
  function tile(metaKey, name, size = '') {
    const meta = window.hermitSpaceMeta;
    const node = el('span', { class: 'nx-tile', style: '--p:' + (meta?.tileColor(metaKey) ?? '#8293ad'), 'aria-hidden': 'true', data: { size: size || null } });
    window.setPanelIconSvg?.(node, meta?.resolveSpaceIcon(meta.get(metaKey), 'sharp-svg') ?? 'folder');
    return node;
  }
  function lane(item) {
    const segments = laneSegments(runOf(item));
    if (!segments.length) return null;
    return el('span', { class: 'sn-lane', role: 'img', 'aria-label': laneText(segments) || '최근 한 시간의 작업 띠', title: laneText(segments) || null },
      lanePercents(segments).map(part => el('i', { style: `flex:${part.pct}`, data: { k: part.kind } })));
  }
  function when(item, { now = Date.now() } = {}) {
    const state = statusOf(item);
    const at = state === 'waiting' ? item.waitingSince ?? item.since : item.since;
    const time = Number.isFinite(at) ? spanText(now - at, { ago: state !== 'waiting' && state !== 'working' && state !== 'unconfirmed' }) : '';
    const name = workStateText(item);
    return { state, name, time, since: ['waiting', 'working', 'unconfirmed'].includes(state) && at > 0 ? at : 0 };
  }
  function whenEl(item) {
    const info = when(item);
    const visual = window.hermitGlyphs?.glyphState(item) ?? item.state;
    return el('span', { class: 'sn-when', title: info.name, data: { state: visual } }, visual === 'idle' ? null : glyph(item), info.since ? liveTime(el('span'), info.since, { format: 'span' }) : el('span', {}, info.time));
  }
  // 파일 수·검증·컨텍스트: 아는 것만 적는다.
  function metaEl(item) {
    const run = runOf(item);
    const parts = [];
    const files = run?.files?.length ?? 0;
    if (files) parts.push(el('span', {}, '파일 ' + files));
    const check = item.task?.verification;
    if (check?.result) {
      const verdict = window.hermitReviewHeader?.checkOf(item.task) ?? { state: 'unknown', label: '확인 불가' };
      parts.push(el('span', { data: { tone: { passed: 'done', failed: 'failed' }[verdict.state] ?? null }, title: verdict.detail }, `${check.profile || '검증'} ${verdict.label}`));
    }
    const context = window.hermitSessionFormat?.formatStripContext?.(item.session);
    if (context?.pct != null) parts.push(el('span', { data: { tone: context.level === 'ok' ? null : context.level === 'crit' ? 'failed' : 'waiting' } }, '컨텍스트 ' + context.shortLabel));
    if (item.agent === 'shell' && item.lastResult) parts.push(el('span', { data: { tone: item.lastResult.ok === false ? 'failed' : null } }, '종료 코드 ' + (item.lastResult.exitCode ?? (item.lastResult.ok === false ? 1 : 0))));
    return el('span', { class: 'sn-meta' }, parts);
  }

  // 고른 줄이 담는 것(S5). 높이는 줄 수로 정하므로 빈 줄이 남지 않는다.
  function selectedParts(item) {
    const now = nowText(item, runOf(item)), strip = lane(item), meta = metaEl(item);
    const parts = { now: now && now !== title(item) ? now : '', strip, meta: meta.childElementCount ? meta : null };
    const lines = 1 + (parts.now && root.dataset.width !== 'narrow' ? 1 : 0) + (strip ? 1 : 0) + (parts.meta ? 1 : 0);
    return { ...parts, lines };
  }
  // 같은 파일 수정 경고(v3 6.3): 두 세션 모두의 이름 옆에 보인다. 막지는 않는다.
  let overlaps = new Map();
  const overlapLines = item => (overlaps.get(item.id) ?? []).map(edit => {
    const names = edit.others.map(id => terminalItemsNow.find(other => other.id === id)).filter(Boolean).map(title);
    return `${edit.file.split(/[\\/]/).slice(-2).join('/')} · ${names.join(', ')}${edit.sure ? '' : ' (추정)'}`;
  });
  function overlapMark(item) {
    const lines = overlapLines(item);
    return lines.length ? el('span', { class: 'sn-overlap', role: 'img', title: '10분 안에 다른 세션도 같은 파일을 고쳤습니다\n' + lines.join('\n'), 'aria-label': `같은 파일 수정 ${lines.length}개` }, icon('alert')) : null;
  }
  function overlapTag(group) {
    const files = new Map();
    for (const item of group.items) for (const edit of overlaps.get(item.id) ?? []) files.set(edit.file.toLowerCase(), edit);
    if (!files.size) return null;
    const guess = [...files.values()].every(edit => !edit.sure);
    return el('button', { class: 'sn-tag', data: { act: 'overlap', tone: 'waiting' }, 'aria-haspopup': 'menu', title: '두 세션이 10분 안에 같은 파일을 고쳤습니다. 서로의 변경을 덮어쓰지 않았는지 확인하세요\n' + [...files.values()].map(edit => edit.file).join('\n') }, icon('alert'), `같은 파일 ${files.size}${guess ? ' 추정' : ''}`);
  }
  let terminalItemsNow = [];
  const shownRequests = new Map();

  function row(item, { dense = false, project = false, kind = '' } = {}) {
    const key = 'row:' + item.id;
    rows.set(key, { item });
    const current = isCurrent(item);
    const name = title(item);
    const info = when(item);
    const behind = leftBehind(item); // 고르지 않아도 적는다
    const plain = !current && !['waiting','failed'].includes(info.state) && !item.hookTrouble && !behind && (dense || info.state === 'idle');
    const now = nowText(item, runOf(item));
    const shape = kind || (current ? 'selected' : plain ? 'plain' : 'normal');
    const needsReply = ['waiting', 'failed'].includes(info.state);
    const repeated = info.state === 'waiting' && shownRequests.get(item.id) === now;
    const covered = needsReply && boxShown.has(item.id); // 까닭과 단추는 '기다리는 일'(또는 관제)이 맡는다
    const picked = covered ? { now: '', lines: 1, strip: null, meta: null } : needsReply ? { now: repeated ? info.name : now || info.name, lines: 2, strip: null, meta: null } : item.hookTrouble ? { now: item.hookTrouble.text, lines: 2, strip: null, meta: null } : current ? selectedParts(item) : behind ? { now, lines: 2, strip: null, meta: null } : null;
    const text = picked ? picked.now : project ? [item.project, item.branch].filter(Boolean).join(' · ') : '';
    const main = el('button', { class: 'sn-row-main', data: { act: 'go' }, 'aria-current': current ? 'true' : null, title: [name, now && now !== name ? now : '', item.cwd].filter(Boolean).join('\n'),
      'aria-label': [name, info.name, info.time, item.project].filter(Boolean).join(', ') },
      el('span', { class: 'sn-mark' }, mark(item.agent, { chat: Boolean(item.isChat) })),
      el('span', { class: 'sn-body' },
        el('span', { class: 'sn-name' }, name, overlapMark(item)),
        text ? el('span', { class: 'sn-now' }, text) : null,
        shape === 'plain' ? null : picked ? picked.strip : lane(item) ?? (project ? null : el('span', { class: 'sn-now' }, now || info.name)),
        picked?.meta),
      whenEl(item));
    const node = el('div', { class: 'sn-row', role: 'listitem', draggable: prefs.view === 'project' ? 'true' : null, data: { key, state: info.state, shape, lines: picked?.lines ?? null, current: current || null, unseen: item.unseen || null, terminalRow: item.id } }, main);
    if (item.hookTrouble && !needsReply) {
      node.dataset.restart = 'true';
      node.append(el('button', { class: 'nx-btn sn-inline', data: { act: 'hook-why' }, title: item.hookTrouble.why }, '까닭 보기'));
    }
    if (info.state === 'failed' && !covered && canRestart(item)) {
      node.dataset.restart = 'true';
      node.append(el('button', { class: 'nx-btn sn-inline', data: { act: 'restart' } }, '다시 시작'));
    }
    node.append(el('button', { class: 'nx-icon sn-more', data: { act: 'more' }, title: name + ' 메뉴', 'aria-label': name + ' 메뉴', 'aria-haspopup': 'menu' }, icon('more')));
    return node;
  }

  // 파이프라인·단계 실행: 이름 · "2/3 리뷰 중" · 단계 막대, 펼치면 단계마다 한 줄.
  const stageState = step => (step.status === 'done' || step.status === 'skipped' ? 'done' : step.status === 'failed' ? 'fail' : step.status === 'running' || step.status === 'verifying' ? 'work' : step.status === 'blocked' ? 'wait' : 'idle');
  function pipeline(run, items, { dag = false } = {}) {
    const steps = stepsOf(run);
    const name = String(run.goal ?? '').split(/\r?\n/, 1)[0].slice(0, 80) || run.presetName || '파이프라인';
    const { state, text, next } = runSummary(run);
    const key = 'run:' + run.id;
    rows.set(key, { run, dag, items });
    const open = !stagesClosed.has(run.id);
    const started = run.startedAt ?? run.createdAt ?? null;
    const box = el('div', { class: 'sn-run', role: 'listitem', data: { key, state, pipelineGroup: run.id } },
      el('div', { class: 'sn-row', data: { shape: 'normal', state } },
        el('button', { class: 'sn-row-main', data: { act: 'run' }, 'aria-expanded': String(open), title: [name, text, next, '누르면 단계를 펼치거나 접습니다'].filter(Boolean).join('\n'), 'aria-label': `${name}, ${text}` },
          el('span', { class: 'sn-mark' }, icon('workflow')),
          el('span', { class: 'sn-body' }, el('span', { class: 'sn-name' }, name),
            el('span', { class: 'sn-steps' }, el('span', {}, text), steps.map(step => el('b', { data: { k: stageState(step) }, title: step.title })))),
          run.endedAt || !(started > 0) ? el('span', { class: 'sn-when' }, run.endedAt && started > 0 ? spanText(run.endedAt - started) : '') : liveTime(el('span', { class: 'sn-when' }), started, { format: 'span' })),
        el('button', { class: 'nx-icon sn-more', data: { act: 'run-open' }, title: '관제에서 보기', 'aria-label': name + ' 관제에서 보기' }, icon('activity'))));
    if (!open) return box;
    for (const step of steps) {
      const item = items.find(entry => entry.task?.id === step.taskId);
      if (!item && stageState(step) === 'idle') continue;
      const stepKey = 'step:' + run.id + ':' + step.id;
      rows.set(stepKey, { item, run, dag, step });
      const work = item ? runOf(item) : null;
      box.append(el('div', { class: 'sn-row sn-stage', data: { key: stepKey, shape: 'stage', state: stageState(step), current: item && isCurrent(item) ? true : null, terminalRow: item?.id ?? null } },
        el('button', { class: 'sn-row-main', data: { act: item ? 'go' : 'run-open' }, 'aria-label': `${step.title}, ${step.blocked?.label ?? window.hermitStateNames.stateName(stepGlyph(step))}`, title: [step.title, step.blocked?.label, step.blocked?.next].filter(Boolean).join('\n') },
          el('span', { class: 'sn-mark' }, step.kind === 'verify' ? icon('list-checks') : mark(step.provider || item?.agent || 'custom')),
          el('span', { class: 'sn-body' }, el('span', { class: 'sn-name' }, step.title, step.blocked && !step.blocked.approval ? el('small', {}, step.blocked.label) : item && stageState(step) === 'work' ? el('small', {}, nowText(item, work)) : null)),
          item ? whenEl(item) : el('span', { class: 'sn-when', data: { state: stepGlyph(step) } }, window.hermitGlyphs?.stateIconSvg(stepGlyph(step), { size: 12 }))),
        item ? el('button', { class: 'nx-icon sn-more', data: { act: 'more' }, title: step.title + ' 메뉴', 'aria-label': step.title + ' 메뉴', 'aria-haspopup': 'menu' }, icon('more')) : null));
    }
    return box;
  }
  // 할 일(N-7): 아직 시작하지 않은 일. 유휴처럼 접어 두고, 누르면 무엇으로 시작할지 고른다.
  const todoOpen = new Set();
  function todoNodes(group) {
    const list = group.folder ? window.hermitTodos?.list(group.folder) ?? [] : [];
    if (!list.length) return [];
    const opened = todoOpen.has(group.metaKey);
    const nodes = [el('button', { class: 'sn-fold', data: { key: 'todos:' + group.metaKey, act: 'todos', group: group.metaKey }, 'aria-expanded': String(opened) }, icon('chevron'), `할 일 ${list.length}`)];
    if (opened) for (const todo of list) {
      const key = 'todo:' + todo.id;
      rows.set(key, { todo });
      nodes.push(el('button', { class: 'sn-fold sn-todo', data: { key, act: 'todo' }, 'aria-haspopup': 'menu', title: [todo.title, todo.note].filter(Boolean).join('\n') }, icon('list'), el('span', {}, todo.title)));
    }
    return nodes;
  }
  // 작업 하나에 붙은 세션들: 이름 · 세션 수와 상태, 펼치면 역할과 함께 한 줄씩.
  const worksClosed = new Set();
  function workBox(workId, members) {
    const key = 'work:' + workId;
    const name = window.hermitWorkGroups.nameOf(workId, members), { total, counts, top } = workSummary(members, statusOf);
    rows.set(key, { workId, members });
    const open = !worksClosed.has(workId);
    const states = counts.map(([state, count]) => `${window.hermitStateNames.stateName(state === 'waiting' ? 'input' : state)} ${count}`);
    const box = el('div', { class: 'sn-run sn-work', role: 'listitem', data: { key, state: top } },
      el('div', { class: 'sn-row', data: { shape: 'plain', state: top } },
        el('button', { class: 'sn-row-main', data: { act: 'work' }, 'aria-expanded': String(open), title: [name, `세션 ${total}개`, ...states, '누르면 세션을 펼치거나 접습니다'].join('\n'), 'aria-label': [name, `세션 ${total}개`, ...states].join(', ') },
          el('span', { class: 'sn-mark' }, icon('layers')),
          el('span', { class: 'sn-body' }, el('span', { class: 'sn-name' }, el('span', { class: 'sn-text' }, name), el('small', {}, `세션 ${total}`))),
          el('span', { class: 'sn-when' }, open ? null : counts.map(([state, count]) => el('span', { class: 'sn-count', data: { state } }, window.hermitGlyphs?.stateIconSvg(state, { size: 12 }), String(count))))),
        el('button', { class: 'nx-icon sn-more', data: { act: 'work-menu' }, title: name + ' 메뉴', 'aria-label': name + ' 메뉴', 'aria-haspopup': 'menu' }, icon('more'))));
    if (open) for (const item of members) {
      const itemKey = 'row:' + item.id, role = window.hermitWorkGroups.roleName(window.hermitWorkGroups.roleOf(item)), label = title(item), info = when(item);
      rows.set(itemKey, { item });
      box.append(el('div', { class: 'sn-row sn-stage', data: { key: itemKey, shape: 'stage', state: info.state, current: isCurrent(item) || null, unseen: item.unseen || null, terminalRow: item.id } },
        el('button', { class: 'sn-row-main', data: { act: 'go' }, 'aria-current': isCurrent(item) ? 'true' : null, title: [label, nowText(item, runOf(item)), item.cwd].filter(Boolean).join('\n'), 'aria-label': [role, label, info.name, info.time].filter(Boolean).join(', ') },
          el('span', { class: 'sn-mark' }, mark(item.agent, { chat: Boolean(item.isChat) })),
          el('span', { class: 'sn-body' }, el('span', { class: 'sn-name' }, role ? el('small', { class: 'sn-role' }, role) : null, el('span', { class: 'sn-text' }, label), overlapMark(item))),
          whenEl(item)),
        el('button', { class: 'nx-icon sn-more', data: { act: 'more' }, title: label + ' 메뉴', 'aria-label': label + ' 메뉴', 'aria-haspopup': 'menu' }, icon('more'))));
    }
    return box;
  }

  // 묶음 안의 줄: 같은 실행의 터미널은 하나로 모은다.
  function bundle(items, { idleKey, dense, filtering }) {
    const nodes = [], shapes = [], placed = new Set(), loose = [];
    const found = new Map();
    for (const item of items) {
      const dag = item.task ? window.hermitDag?.nodeForTask?.(item.task.id) : null;
      const flow = !dag && item.task ? window.hermitOrchestrator?.runForTask?.(item.task.id) : null;
      const run = dag?.run ?? flow?.run;
      if (!run) { loose.push(item); continue; }
      if (!found.has(run.id)) found.set(run.id, { run, dag: Boolean(dag), items: [] });
      found.get(run.id).items.push(item);
    }
    // 오래전에 끝난 파이프라인은 유휴 줄과 함께 접는다. 지금 고른 터미널이 들어 있으면 접지 않는다.
    const settled = filtering ? [] : [...found.values()].filter(group => !group.items.some(isCurrent) && runSettled(group.run, group.items));
    for (const group of settled) found.delete(group.run.id);
    // 같은 작업의 세션은 한 묶음으로. 모두 쉬고 있으면 묶지 않고 유휴로 접는다.
    const works = window.hermitWorkGroups?.groups(loose) ?? new Map();
    for (const [id, members] of works) {
      if (!filtering && members.every(item => statusOf(item) === 'idle' && !isCurrent(item) && !item.unseen && !leftBehind(item))) { works.delete(id); continue; }
      for (const item of members) loose.splice(loose.indexOf(item), 1);
    }
    const split = filtering ? { shown: loose, idle: [] } : splitIdle(loose, item => isCurrent(item) || overlaps.has(item.id) || Boolean(leftBehind(item))); // 경고가 붙은 줄과 일이 남은 줄은 접지 않는다
    // 접을 것이 파이프라인뿐이어도 유휴 하나를 함께 넣어 줄 수를 아낀다.
    const idle = settled.length && !split.idle.length ? loose.filter(item => statusOf(item) === 'idle' && !isCurrent(item) && !item.unseen && !leftBehind(item)) : split.idle;
    const shown = loose.filter(item => !idle.includes(item));
    const opened = idleOpen.has(idleKey);
    for (const item of items) {
      const work = [...works].find(([, members]) => members.includes(item));
      if (work) {
        if (placed.has(work[0])) continue;
        placed.add(work[0]);
        const node = workBox(...work);
        nodes.push(node);
        shapes.push('plain', ...Array(node.childElementCount - 1).fill('stage'));
        continue;
      }
      const group = [...found.values()].find(entry => entry.items.includes(item));
      if (group) {
        if (placed.has(group.run.id)) continue;
        placed.add(group.run.id);
        const node = pipeline(group.run, group.items, { dag: group.dag });
        nodes.push(node);
        shapes.push('normal', ...Array(node.childElementCount - 1).fill('stage'));
      } else if (shown.includes(item)) {
        nodes.push(row(item, { dense }));
        shapes.push(isCurrent(item) ? selectedShape(selectedParts(item).lines) : statusOf(item) === 'idle' && !leftBehind(item) ? 'plain' : 'normal');
      }
    }
    if (idle.length + settled.length) {
      nodes.push(el('button', { class: 'sn-fold', data: { key: 'idle:' + idleKey, act: 'idle', group: idleKey }, 'aria-expanded': String(opened) }, icon('chevron'), `유휴 ${idle.length + settled.length}`));
      shapes.push('idle');
      if (opened) for (const item of idle) { nodes.push(row(item, { dense: true })); shapes.push('plain'); }
      if (opened) for (const group of settled) { const node = pipeline(group.run, group.items, { dag: group.dag }); nodes.push(node); shapes.push('normal', ...Array(node.childElementCount - 1).fill('stage')); }
    }
    return { nodes, shapes };
  }

  // ── 프로젝트 보기 ─────────────────────────────────────────────────────
  function projectGroups(items, filtering) {
    const meta = window.hermitSpaceMeta;
    const groups = meta.groupBySpace(items);
    if (!filtering) {
      const seen = new Set(groups.map(metaKeyOf));
      for (const folder of projectFolders) {
        const key = projectKey(folder);
        if (removedProjects.has(key) || seen.has(key)) continue;
        seen.add(key);
        groups.push({ key: 'folder:' + key, project: projectNameOf(folder), folder, items: [], counts: {} });
      }
    }
    meta.sortSpaces(groups, group => meta.get(metaKeyOf(group))?.pinned);
    const pinned = groups.filter(group => meta.get(metaKeyOf(group))?.pinned);
    const ordered = [...applyOrder(pinned, prefs.projects, metaKeyOf), ...applyOrder(groups.filter(group => !pinned.includes(group)), prefs.projects, metaKeyOf)];
    const labels = window.hermitTerminalModel.projectLabels(ordered);
    return ordered.map((group, index) => ({ ...group, label: labels[index] || group.project, metaKey: metaKeyOf(group), items: applyOrder(group.items, prefs.rows[metaKeyOf(group)], orderKey) }));
  }
  function prTag(group) {
    for (const item of group.items) {
      const pr = item.task ? runtime(item.task).pullRequest : null;
      if (!pr) continue;
      const state = ciTag(pr) ?? ['PR #' + pr.number, null];
      return el('button', { class: 'sn-tag', data: { act: 'pr', tone: state[1] }, title: `PR #${pr.number} ${pr.title ?? ''}` }, icon('pull-request'), state[0]);
    }
    const own = group.items.map(runOf).find(run => run?.pr)?.pr;
    return own ? el('button', { class: 'sn-tag', data: { act: 'pr' }, title: 'PR #' + own.number }, icon('pull-request'), 'PR #' + own.number) : null;
  }
  function diffEl(summary) {
    const files = Number(summary?.dirty) || 0;
    if (!files) return null;
    // 단위를 붙인 파일 수가 먼저다. 줄 수와 비교 대상은 말풍선에 둔다(U06).
    const lines = lineCountText(summary);
    return el('span', { class: 'sn-diff', title: `커밋하지 않은 변경 ${files}개\n${lines ? lines + '\n' : ''}비교 대상: 마지막 커밋(HEAD)` }, `변경 ${files}개`);
  }
  // 관제도 같은 변경 수를 쓴다(폴더마다 한 번만 묻는 곳을 함께 쓴다).
  function diffOf(group) {
    if (!group.folder) return null;
    summaries.request(group.folder, { expanded: true });
    return diffEl(summaries.get(group.folder));
  }
  // 같은 폴더에서 둘 이상이 함께 돌면 알린다(설계 N-1). 일부러 그럴 때도 있으므로 막지 않는다.
  function sharedTag(group) {
    const busy = group.items.filter(item => sameFolderWorking(group.items, item.cwd, item.id).length && sameFolderWorking([item], item.cwd).length);
    return busy.length > 1 ? el('button', { class: 'sn-tag', data: { act: 'shared', tone: 'waiting' }, title: '같은 폴더에서 함께 작업 중이라 서로의 변경을 덮어쓸 수 있습니다\n' + busy.map(title).join('\n') }, icon('alert'), `같은 폴더 ${busy.length}`) : null;
  }
  function projectCard(group, { filtering }) {
    const meta = window.hermitSpaceMeta;
    const custom = meta.get(group.metaKey);
    const folded = !filtering && foldedProjects.has(group.metaKey);
    const key = 'proj:' + group.metaKey;
    rows.set(key, { group });
    const head = group.folder ? gitHeadFor(group.folder) : null;
    if (group.folder && !folded) summaries.request(group.folder, { expanded: true });
    const summary = group.folder ? summaries.get(group.folder) : null;
    const branch = head?.branch || summary?.branch || '';
    const counts = countedGroups.map(state => [state, group.items.filter(item => statusOf(item) === state).length]).filter(([, count]) => count);
    const tags = !folded && group.items.length ? [branch ? el('span', { class: 'sn-tag', title: '브랜치 ' + branch + (summary?.hasUpstream && (summary.ahead || summary.behind) ? `\n앞섬 ${summary.ahead} · 뒤처짐 ${summary.behind}` : '') }, icon('branch'), el('span', {}, branch)) : null, overlapTag(group) ?? sharedTag(group), prTag(group)].filter(Boolean) : [];
    const body = bundle(folded ? [] : group.items, { idleKey: group.metaKey, dense: false, filtering });
    const todos = folded || filtering ? [] : todoNodes(group);
    const children = group.items.length + (group.folder ? window.hermitTodos?.list(group.folder).length ?? 0 : 0);
    return {
      tags: tags.length > 0, rows: [...body.shapes, ...todos.map(() => 'idle')],
      build: dense => {
        const lines = dense ? bundle(folded ? [] : group.items, { idleKey: group.metaKey, dense: true, filtering }).nodes : body.nodes;
        return el('section', { class: 'sn-card', 'aria-label': group.label, data: { key, spaceHead: group.metaKey, folded: folded || null, empty: group.items.length ? null : true } },
          el('header', { class: 'sn-head', data: { key: 'head', tools: group.folder ? true : null }, draggable: 'true' },
            el('button', { class: 'sn-head-main', data: { act: 'fold' }, 'aria-expanded': String(!folded), title: group.folder || group.label, 'aria-label': [group.label, branch, counts.map(([state, count]) => window.hermitStateNames.stateName(state === 'waiting' ? 'input' : state) + ' ' + count).join(' ')].filter(Boolean).join(', ') },
              tile(group.metaKey, group.label),
              el('span', { class: 'sn-head-name' }, group.label),
              custom?.pinned ? icon('pin', 'sn-pin') : null,
              folded ? counts.map(([state, count]) => el('span', { class: 'sn-count', data: { state } }, window.hermitGlyphs?.stateIconSvg(state, { size: 12 }), String(count))) : null,
              folded ? null : diffEl(summary),
              // 화살표 자리는 늘 비워 두어, 펼칠 것이 있든 없든 변경 수가 같은 자리에 선다(S6·S7).
              el('span', { class: 'sn-chev-slot' }, children ? icon('chevron', 'sn-chev') : null)),
            el('span', { class: 'sn-head-tools' },
              group.folder ? el('button', { class: 'nx-icon', data: { act: 'spawn' }, title: group.label + '에서 열기', 'aria-label': group.label + '에서 열기', 'aria-haspopup': 'menu' }, icon('plus')) : null,
              group.folder ? el('button', { class: 'nx-icon', data: { act: 'project-menu' }, title: group.label + ' 메뉴', 'aria-label': group.label + ' 메뉴', 'aria-haspopup': 'menu' }, icon('more')) : null),
            tags.length ? el('div', { class: 'sn-tags' }, tags) : null),
          lines, todos);
      }
    };
  }

  function noMatch(query) {
    return el('p', { class: 'sn-empty', data: { key: 'empty' } }, query ? [`“${query}”와 맞는 작업이 없습니다.`, el('button', { class: 'nx-btn', data: { act: 'reset-find' } }, '검색 지우기')] : '열린 작업이 없습니다. 위의 “새 작업”에서 에이전트나 셸을 엽니다.');
  }

  const foldedSections = new Set();
  function sectionTitle(key, group, filtering) {
    const folded = !filtering && foldedSections.has(key);
    return el('button', { class: 'sn-title sn-section', data: { key: 'head', act: 'section', section: key, state: group.id },
      disabled: filtering ? true : null, 'aria-expanded': String(!folded) },
      icon(folded ? 'chevron' : 'chevron-down'),
      key.startsWith('state:') && group.id !== 'idle' ? window.hermitGlyphs?.stateIconSvg(group.id, { size: 12 }) : null,
      group.title, el('small', {}, String(group.items.length)));
  }
  function listNodes(items, query, now) {
    const filtering = Boolean(query);
    const shown = filtering ? items.filter(item => matches(item, runOf(item), query, label)) : items;
    if (prefs.view === 'status') {
      if (held && !(list.matches(':hover') || list.contains(document.activeElement))) held = null;
      const groups = groupByStatus(shown, held);
      held = new Map(groups.flatMap(group => group.items.map(item => [item.id, group.id])));
      if (!groups.length) return [noMatch(query)];
      return groups.map(group => el('section', { class: 'sn-card', data: { key: 'state:' + group.id }, 'aria-label': group.title },
        sectionTitle('state:' + group.id, group, filtering),
        !filtering && foldedSections.has('state:' + group.id) ? null : group.items.map(item => row(item, { project: true, dense: group.id === 'idle' }))));
    }
    if (prefs.view === 'recent') {
      const open = shown.map(item => ({ item, at: itemAt(item) || now }));
      const closed = tasks.filter(task => closedTasks.has(task.id) && !openTasks.has(task.id))
        .map(task => ({ task, at: task.closedAt ?? task.activeAt ?? task.createdAt ?? 0, item: { id: 'closed:' + task.id, name: task.name, agent: task.provider, cwd: task.cwd, project: projectNameOf(taskProjectFolder(task)), branch: task.worktree?.branch ?? '' } }))
        .filter(entry => !filtering || matches(entry.item, null, query, label));
      const groups = recentGroups([...open, ...closed.sort((a, b) => b.at - a.at).slice(0, filtering ? 200 : 60)], now);
      if (!groups.length) return [noMatch(query)];
      return groups.map(group => el('section', { class: 'sn-card', data: { key: 'day:' + group.id }, 'aria-label': group.title },
        sectionTitle('day:' + group.id, group, filtering),
        !filtering && foldedSections.has('day:' + group.id) ? null : group.items.map(entry => {
          if (!entry.task) return row(entry.item, { project: true });
          const key = 'closed:' + entry.task.id;
          rows.set(key, { task: entry.task });
          const time = recentStamp(entry.at, now);
          return el('div', { class: 'sn-row', role: 'listitem', data: { key, shape: 'normal', state: 'closed', taskRow: entry.task.id } },
            el('button', { class: 'sn-row-main', data: { act: 'reopen' }, title: entry.task.name + '\n누르면 같은 대화로 이어서 엽니다' , 'aria-label': `${entry.task.name}, 닫은 작업, 이어서 하기` },
              el('span', { class: 'sn-mark' }, mark(entry.task.provider)),
              el('span', { class: 'sn-body' }, el('span', { class: 'sn-name' }, entry.task.name), el('span', { class: 'sn-now' }, [entry.item.project, entry.item.branch].filter(Boolean).join(' · '))),
              el('span', { class: 'sn-when' }, el('span', { class: 'sn-resume' }, '이어서'), el('span', { class: 'sn-time' }, time))),
            el('button', { class: 'nx-icon sn-more', data: { act: 'task-menu' }, title: entry.task.name + ' 메뉴', 'aria-label': entry.task.name + ' 메뉴', 'aria-haspopup': 'menu' }, icon('more')));
        })));
    }
    groupsNow = projectGroups(shown, filtering);
    const active = groupsNow.filter(group => group.items.length);
    const empty = groupsNow.filter(group => !group.items.length);
    const cards = active.map(group => projectCard(group, { filtering }));
    const dense = cards.length > 0 && pickDensity(cards, list.clientHeight - (empty.length ? 32 : 0)) === 'dense';
    const density = dense ? 'dense' : 'normal';
    if (root.dataset.density !== density) root.dataset.density = density;
    const nodes = cards.map(card => card.build(dense));
    if (empty.length) {
      const opened = !active.length || dormantProjectsOpen;
      if (active.length) nodes.push(el('button', { class: 'sn-fold sn-dormant', data: { key: 'dormant', act: 'dormant' }, 'aria-expanded': String(opened) }, icon('chevron'), `열린 작업이 없는 프로젝트 ${empty.length}`));
      if (opened) nodes.push(...empty.map(group => projectCard(group, { filtering }).build(dense)));
    }
    if (!nodes.length) nodes.push(noMatch(query));
    return nodes;
  }

  // ── 기다리는 일 ───────────────────────────────────────────────────────
  function canRestart(item) { return Boolean(item.pane && (item.task || window.hermitAgents?.isAgent(item.pane.launcher)) && (item.exited || item.state === 'failed')); }
  function restart(item) {
    if (item.task) return reopenTaskSession(item.task);
    const provider = item.agent !== 'shell' ? item.agent : item.pane.launcher;
    return window.hermitRestartResumePane?.(item.pane, { provider, sessionId: item.session?.sessionId ?? item.pane.session?.id ?? null });
  }
  // 열린 작업의 PR. 이미 읽어 둔 상태만 쓴다. 여기서 새로 묻지 않는다.
  const openPulls = () => tasks.filter(task => openTasks.has(task.id) && runtime(task).pullRequest).map(task => {
    const pr = runtime(task).pullRequest;
    return { pr, task, hidden: task.prHidden, sent: (task.feedbackHistory ?? []).some(entry => entry.number === pr.number && entry.repository === pr.repository && entry.head === pr.head) };
  });
  function needEntries(all) {
    const found = window.hermitSidebarModel.collectNeedsYouItems(all, window.hermitDag?.runs?.() ?? window.hermitDag?.getRuns?.() ?? [], openPulls()).items;
    const runs = [...(window.hermitOrchestrator?.getRuns?.() ?? []), ...(window.hermitDag?.getRuns?.() ?? [])];
    // 실행 단위로 기다리는 일: 승인·고르기·끊김·합친 결과. DAG의 막힌 단계는 found에 단계마다 있다.
    const flows = runNeeds(runs).map(entry => (entry.dag ? { ...entry, dagRun: entry.run } : { ...entry, flow: entry.run }));
    const { open, later } = splitLater(orderNeeds([...flows, ...found]), laterMarks);
    putOff = later;
    return open;
  }
  // 미룬 일(E-2): 답할 것에서만 빠진다. 작업의 상태는 그대로 보이고, 앱을 다시 켜면 모두 돌아온다.
  const LATER_MS = 600000, laterMarks = new Map();
  let putOff = [];
  const redrawNeeds = () => { tasksSidebar(); window.hermitControl?.schedule(); };
  function putOffNeed(entry) {
    const mark = { at: entry.at, until: Date.now() + LATER_MS };
    laterMarks.set(entry.key, mark);
    setTimeout(() => {
      if (laterMarks.get(entry.key) !== mark) return; // 그사이 되돌렸다
      laterMarks.delete(entry.key);
      const back = needEntries(terminalItems()).find(one => one.key === entry.key && one.at === entry.at);
      if (back) window.notifyEvent?.({ title: '미룬 일이 아직 기다립니다', body: back.item ? title(back.item) : back.title, kind: back.kind === 'failed' ? 'error' : 'warn', target: back.item?.pane ? { paneId: back.item.pane.id } : null, eventKey: `later:${entry.key}:${mark.until}` });
      redrawNeeds();
    }, LATER_MS);
    redrawNeeds();
  }
  // 답할 단추와 물은 것. 이 목록과 관제가 같은 단추를 쓴다. shown: 화면에 보인 명령을 찾는 법, recovery: 실패한 인계의 복구 단추까지.
  function needParts(entry, { shown, onSent = () => tasksSidebar(), recovery = false } = {}) {
    const { item, key } = entry;
    const actions = [];
    let live = null;
    const use = nodes => { for (const node of nodes) node.className = 'nx-btn ' + (node.classList.contains('primary') ? 'primary' : ''); actions.push(...nodes); };
    if (entry.flow) {
      use(window.hermitOrchestrator.runActions(entry.flow.id).filter(node => node.tagName === 'BUTTON').slice(0, 3));
      live = key;
    } else if (entry.pull) {
      actions.push(el('button', { class: 'nx-btn', data: { act: 'need-fix' } }, entry.pull.step.label));
    } else if (entry.dagNode?.status === 'blocked' && entry.dagNode.blockedReason === 'gate') {
      actions.push(el('button', { class: 'nx-btn primary', data: { act: 'need-approve' } }, '시작 승인'));
    } else if (item && entry.kind === 'waiting') {
      const buttons = (item.isChat ? window.hermitApprovals?.chatButtons?.(item, { shown }) : window.hermitApprovals?.decisionButtons?.(item, { shown, onSent })) ?? [];
      use(buttons);
      if (!buttons.length) { buttons.push(...(window.hermitApprovals?.choiceButtons?.(item, { onSent }) ?? [])); use(buttons); }
      if (buttons.length) live = key + ':' + buttons.map(button => button.dataset.decision).join();
    }
    if (recovery && item?.handoffFailed && item.task) {
      actions.push(...(window.hermitHandoff?.actions(item.task) ?? []).slice(0, 2).map(([label, run]) => el('button', { class: 'nx-btn', onclick: run }, label)));
      live = key + ':handoff';
    } else if (item && entry.kind === 'failed' && canRestart(item)) actions.push(el('button', { class: 'nx-btn', data: { act: 'need-restart' } }, item.task || item.session?.sessionId ? '같은 대화로 다시 시작' : '다시 시작'));
    actions.push(el('button', { class: actions.length ? 'nx-btn quiet' : 'nx-btn', data: { act: 'need-go' } }, entry.pull ? '실패 보기' : entry.kind === 'failed' && item ? '출력 보기' : item?.ask?.kind === 'question' ? '답하기' : item?.pane && entry.kind === 'waiting' && !actions.length ? '터미널에서 답하기' : entry.kind === 'waiting' ? '요청 보기' : '이동'));
    if (entry.dismiss) actions.push(el('button', { class: 'nx-btn quiet', data: { act: 'need-dismiss' }, title: '여기서 내립니다. 기록에는 그대로 남습니다' }, '닫기'));
    const command = item && entry.kind === 'waiting' ? askText(item, runOf(item)) : '';
    const why = item?.pane && entry.kind === 'waiting' && !live ? item.hookTrouble?.text ?? window.hermitApprovals?.blockReason?.(item) ?? '' : '';
    return { actions, live, command, why, code: Boolean(command) && entry.badge === '승인' && command !== window.hermitStateNames.waitName(item?.waitKind) };
  }
  const needActs = {
    'need-later': entry => putOffNeed(entry),
    'need-fix': ({ pull }, button) => { button.disabled = true; return fixPullRequest(pull.task).finally(() => { button.disabled = false; redrawNeeds(); }); },
    'need-go': entry => { if (entry.pull) return window.hermitReviewHeader.goPullRequest(entry.pull.task); if (entry.item) { go(entry.item); return entry.item.ask && window.hermitAgentChat?.activeChats.get(entry.item.id.slice(5))?.answer(entry.item.ask.id); } if (entry.flow) { window.openOrchestration?.(); return window.hermitOrchestrationView?.reveal?.(entry.flow.id); } return window.hermitDagView?.show?.(entry.dagRun?.id); },
    'need-approve': ({ dagRun, dagNode }, button) => { button.disabled = true; if (!window.hermitDag?.approveGate?.(dagRun.id, dagNode.id, dagNode.attempt)) window.toast?.('이미 처리됐거나 상태가 바뀌었습니다.', { kind: 'warn' }); tasksSidebar(); },
    'need-dismiss': ({ run, dag, pull, key }) => { if (pull) { pull.task.prHidden = key; persist(); return redrawNeeds(); } (dag ? window.hermitDag : window.hermitOrchestrator)?.dismiss?.(run.id); tasksSidebar(); },
    'need-restart': (entry, button) => { button.disabled = true; return restart(entry.item); }
  };
  /** '다음 요청'으로 간 것도 목록에서 누른 것과 같다. 확인하지 않은 완료는 그 화면만 연다. */
  const openNeed = entry => (entry.kind === 'done' ? go(entry.item) : needActs['need-go'](entry));
  function needRow(entry) {
    const { item, key } = entry;
    needRows.set(key, entry);
    const { actions, live, command, code, why } = needParts(entry, { shown: button => button.closest('.sn-need-row')?.querySelector('.sn-cmd') });
    if (item && command) shownRequests.set(item.id, command);
    const right = entry.kind === 'failed' ? entry.summary : Number.isFinite(entry.at) && entry.at > 0 ? spanText(Date.now() - entry.at) : '';
    return el('div', { class: 'sn-need-row', data: { key, kind: entry.kind } },
      el('div', { class: 'sn-need-head' }, item ? mark(item.agent, { size: 15 }) : icon(entry.pull ? 'pull-request' : 'workflow'), el('strong', {}, item ? title(item) : entry.title), entry.kind !== 'failed' && entry.at > 0 ? liveTime(el('small'), entry.at, { format: 'span' }) : el('small', { data: { tone: entry.kind === 'failed' ? 'failed' : null }, title: right }, right)),
      command ? el(code ? 'code' : 'p', { class: code ? 'sn-cmd' : 'sn-ask', title: command }, command) : entry.pull ? el('p', { class: 'sn-ask', title: entry.next }, entry.next) : !item && entry.kind !== 'failed' ? el('p', { class: 'sn-ask', title: [entry.summary, entry.next].filter(Boolean).join('\n') }, entry.summary, entry.next && entry.badge !== '승인' ? el('small', {}, entry.next) : null) : null,
      why ? el('p', { class: 'sn-why', title: [why, item.hookTrouble?.why].filter(Boolean).join('\n') }, why) : null,
      el('div', { class: 'sn-need-actions', data: { live } }, actions));
  }
  // 답한 항목은 160ms 동안 접으며 사라진다. 동작 줄이기를 켰으면 바로 없앤다.
  const FOLD_MS = 160;
  const still = () => document.hidden || document.documentElement.dataset.motion === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  let folding = null;
  function foldAway(node, done) {
    const run = node.animate([{ height: node.offsetHeight + 'px', opacity: 1 }, { height: 0, opacity: 0, paddingBlock: 0, marginBlock: 0 }], { duration: FOLD_MS, easing: 'ease-out' });
    node.inert = true;
    node.style.overflow = 'hidden';
    run.onfinish = done;
    return run;
  }
  const shownNeeds = entries => (needAll || entries.length <= 2 ? entries : entries.slice(0, 2));
  let boxShown = new Set(); // 까닭과 단추를 이미 보인 작업
  /** 이 작업의 까닭과 단추가 왼쪽 '기다리는 일'이나 관제에 지금 보이는가. 접힌 레일의 숫자는 보인 것이 아니다. */
  function showsNeed(id) {
    const entries = needEntries(terminalItems());
    if (window.hermitControl?.isOpen()) return entries.some(entry => entry.key === id || entry.item?.id === id);
    return list.checkVisibility() && shownNeeds(entries).some(entry => entry.key === id || entry.item?.id === id);
  }
  function renderNeed(all) {
    needRows = new Map();
    shownRequests.clear();
    const entries = needEntries(all), brief = window.hermitControl?.isOpen() ?? false;
    if (!entries.length) {
      needAll = false;
      boxShown = new Set();
      if (folding || need.hidden) return entries;
      const clear = () => { folding = null; need.inert = false; need.style.overflow = ''; need.hidden = true; need.replaceChildren(); };
      if (still() || !need.offsetHeight) clear(); else folding = foldAway(need, clear);
      return entries;
    }
    if (folding) { folding.onfinish = null; folding.cancel(); folding = null; need.inert = false; need.style.overflow = ''; }
    need.hidden = false;
    const shown = brief ? [] : shownNeeds(entries), keys = new Set(entries.map(entry => entry.key));
    boxShown = new Set((brief ? entries : shown).map(entry => entry.item?.id).filter(Boolean));
    const gone = brief || still() ? [] : [...need.querySelectorAll('.sn-need-row')].filter(node => !keys.has(node.dataset.key))
      .map(node => ({ copy: node.cloneNode(true), at: [...need.children].indexOf(node) }));
    need.dataset.tone = entries.every(entry => entry.kind === 'failed') ? 'failed' : 'waiting';
    morphChildren(need, [
      el('h2', { data: { key: 'title' } }, icon(need.dataset.tone === 'failed' ? 'alert' : 'shield-alert'), `기다리는 일 ${entries.length}`),
      ...shown.map(needRow),
      ...(entries.length > 2 && !brief ? [el('button', { class: 'sn-need-more', data: { key: 'more', act: 'need-more' }, 'aria-expanded': String(needAll) }, needAll ? '접기' : `${entries.length - 2}건 더 보기`)] : [])
    ]);
    for (const { copy, at } of gone) {
      copy.className = 'sn-need-ghost';
      delete copy.dataset.key;
      copy.setAttribute('aria-hidden', 'true');
      need.insertBefore(copy, need.children[at] ?? null);
      foldAway(copy, () => copy.remove());
    }
    return entries;
  }

  // ── 분할 지도(v3 6.3): 세 칸부터 기본으로 보이고, 접은 것은 기억한다. 48px 레일에서는 패널째 숨는다 ──
  let mapGo = [];
  function renderMap(width) {
    const layout = window.hermitSplitMinimap?.mapCells(Math.max(120, (width || 320) - 24), 76);
    map.hidden = !layout;
    if (!layout) { mapGo = []; map.replaceChildren(); return; }
    mapGo = layout.cells.map(cell => cell.go);
    const waiting = layout.cells.filter(cell => cell.state === 'waiting').length;
    morphChildren(map, [
      el('button', { class: 'sn-fold sn-map-head', data: { key: 'head', act: 'map-fold' }, 'aria-expanded': String(!prefs.mapFolded) }, icon('chevron'), `분할 ${layout.cells.length}칸`, prefs.mapFolded && waiting ? el('small', { data: { state: 'waiting' } }, `응답 필요 ${waiting}`) : null),
      prefs.mapFolded ? null : el('div', { class: 'sn-map-cells', data: { key: 'cells' }, style: `height:${layout.height}px` }, layout.cells.map(cell => {
        const state = ['waiting', 'failed', 'working', 'done'].includes(cell.state) ? cell.state : null;
        const words = [`패널 ${cell.index + 1}`, cell.name, cell.focused ? '지금 여기' : '', state ? window.hermitGlyphs?.stateDisplayLabel?.(state) ?? '' : ''].filter(Boolean).join(' · ');
        return el('button', { class: 'sn-map-cell', style: `left:${cell.x}px;top:${cell.y}px;width:${cell.width}px;height:${cell.height}px`, title: words, 'aria-label': words, 'aria-current': cell.focused ? 'true' : null,
          data: { key: 'cell:' + cell.index, act: 'map-go', cell: cell.index, state } }, state ? window.hermitGlyphs?.stateIconSvg(state, { size: 11 }) : null, cell.width >= 34 ? String(cell.index + 1) : null);
      }))
    ].filter(Boolean));
  }

  // ── 좁은 줄(48px) ─────────────────────────────────────────────────────
  function renderRail(all, entries) {
    const groups = projectGroups(all, true);
    morphChildren(rail, [
      el('button', { class: 'sr-need', data: { key: 'need', act: 'rail-open', tone: entries.length ? (entries.every(entry => entry.kind === 'failed') ? 'failed' : 'waiting') : null }, title: entries.length ? `기다리는 일 ${entries.length}` : '작업 목록 펼치기', 'aria-label': entries.length ? `기다리는 일 ${entries.length}, 목록 펼치기` : '작업 목록 펼치기' },
        icon(entries.length ? 'shield-alert' : 'list'), entries.length ? el('b', {}, String(entries.length)) : null),
      ...groups.map(group => {
        const top = countedGroups.find(state => group.items.some(item => statusOf(item) === state));
        return el('button', { class: 'sr-proj', data: { key: 'p:' + group.metaKey, act: 'rail-open', project: group.metaKey, active: group.items.some(isCurrent) || null }, title: `${group.label} · 터미널 ${group.items.length}`, 'aria-label': `${group.label}, 터미널 ${group.items.length}` },
          tile(group.metaKey, group.label), top ? el('i', { data: { state: top } }) : null);
      }),
      el('span', { class: 'sr-gap', data: { key: 'gap' } }),
      ...footButtons(true)
    ]);
  }
  function footButtons(narrow = false, waiting = 0, width = 0) {
    const make = (act, name, text, extra = {}) => el('button', { class: narrow ? 'nx-icon' : 'sn-foot-btn', title: text + (extra.keys ? ` (${extra.keys})` : ''), 'aria-label': text + (extra.count ? `, 기다리는 일 ${extra.count}건` : ''), 'aria-pressed': extra.pressed === undefined ? null : String(extra.pressed), data: { key: 'foot:' + act, act } }, icon(name), narrow || extra.iconOnly ? null : el('span', {}, text), extra.count ? el('b', {}, String(extra.count)) : null);
    return [make('board', 'activity', '관제', { count: narrow ? 0 : waiting, pressed: window.hermitControl?.isOpen() ?? false }), make('history', 'history', '기록', { pressed: false }), make('note', 'note', '노트'), narrow ? null : el('span', { class: 'sr-gap', data: { key: 'gap' } }), make('settings', 'settings', '설정', { keys: 'Ctrl+,', iconOnly: !narrow && width < 290 })].filter(Boolean);
  }

  // ── 그리기 ────────────────────────────────────────────────────────────
  function render(all, selectionOnly = false) {
    const startedAt = performance.now();
    // 선택은 줄 모양·접힌 그룹·분할 지도만 바꾼다. 대기 목록과 하단 도구는 상태가 바뀔 때 그린다.
    if (selectionOnly === true && document.body.dataset.left !== 'rail' && !window.hermitInbox?.isOpen?.()) {
      const width = window.hermitSplitMinimap?.hasMap() ? root.clientWidth : 0;
      if (!list.querySelector('.inline-title')) {
        rows = new Map();
        const items = window.hermitTerminalModel.filterTerminals(all, window.hermitTerminalModel.listPrefs.get());
        morphChildren(list, listNodes(items, find.value.trim(), Date.now()));
      }
      renderMap(width);
      stats = { renders: stats.renders + 1, lastMs: performance.now() - startedAt };
      return;
    }
    // 폭은 목록 내용과 상관없다. 고치기 전에 한 번만 재서 배치를 다시 계산하지 않게 한다.
    const width = root.clientWidth;
    root.dataset.view = prefs.view;
    for (const button of views.children) button.setAttribute('aria-pressed', String(button.dataset.view === prefs.view));
    const prefsNow = window.hermitTerminalModel.listPrefs.get();
    const items = window.hermitTerminalModel.filterTerminals(all, prefsNow);
    rows = new Map();
    terminalItemsNow = all;
    titlePrompts.clear();
    titles = distinctTitles(all, item => {
      titlePrompts.set(item.id, promptOf(item));
      return rawTitle(item);
    });
    overlaps = window.hermitFeatures?.isOn('editOverlap') ? editOverlaps(all.map(item => ({ id: item.id, cwd: item.cwd, run: runOf(item) }))) : new Map();
    const entries = renderNeed(all);
    if (document.body.dataset.left === 'rail') renderRail(items, entries);
    if (window.hermitInbox?.isOpen?.()) {
      window.hermitInbox.renderInboxInto(list, { onClose: () => tasksSidebar(), onJump: event => { const match = all.find(item => item.id === event.sessionId); if (match) go(match); } });
    } else {
      const renaming = list.querySelector('.inline-title');
      if (!renaming) morphChildren(list, listNodes(items, find.value.trim(), Date.now()));
    }
    renderMap(width);
    morphChildren(foot, footButtons(false, entries.length, width));
    broadcast.render();
    syncAttentionChip(entries);
    stats = { renders: stats.renders + 1, lastMs: performance.now() - startedAt };
  }

  // 하단 오른쪽 "승인 대기 N": 왼쪽 패널이 접혀 있어도 기다리는 일을 알린다(D2: 위쪽 승인 바를 대신한다).
  const chip = el('button', { id: 'status-attention', class: 'status-attention', hidden: true });
  document.querySelector('#agent-usage .system-segments')?.before(chip);
  chip.onclick = () => window.focusNextAttention?.(1);
  function syncAttentionChip(entries) {
    chip.hidden = !entries.length;
    if (!entries.length) return;
    const { text, tone } = attentionLabel(entries);
    const keys = window.hermitKeybindings?.keysFor?.('terminal.nextAttention') || '';
    chip.dataset.tone = tone;
    chip.title = '다음으로 이동' + (keys ? ` (${keys})` : '');
    chip.setAttribute('aria-label', text + ', 다음으로 이동');
    morphChildren(chip, [icon(tone === 'waiting' ? 'shield-alert' : 'alert'), el('span', {}, text), keys ? el('kbd', {}, keys) : null].filter(Boolean));
  }

  // 탭이나 칸을 바꾸면 다음 정기 그리기(0.5초 넘게 걸린다)를 기다리지 않고 그 프레임에 지금 줄을 옮긴다.
  let shownPane = null, shownTab = null, selectionFrame = 0;
  document.addEventListener('hermit-selection', () => {
    const pane = currentPane() ?? null, tab = workAreaFor()?.current ?? null;
    if (pane === shownPane && tab === shownTab) return;
    shownPane = pane;
    shownTab = tab;
    cancelAnimationFrame(selectionFrame);
    selectionFrame = requestAnimationFrame(() => {
      render(terminalItemsNow, true);
      // 줄 높이가 반영된 뒤 스크롤한다. 그사이 선택이 바뀌면 새 줄만 따라간다.
      selectionFrame = requestAnimationFrame(() => {
        selectionFrame = 0;
        list.querySelector('.sn-row[data-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
    });
  });

  // ── 누름 ──────────────────────────────────────────────────────────────
  function go(item) {
    goToTerminal(item);
    if (document.body.dataset.overlay === 'left') window.closePanelOverlay?.();
  }
  function spawnMenu(group, button) {
    const rect = button.getBoundingClientRect();
    const open = provider => openWorkspace(group.folder, provider, undefined, localStorage.getItem('agent-exe-' + provider) || undefined, workAreaFor());
    showContextMenu([['Claude Code', () => open('claude')], ['Codex', () => open('codex')], ['Antigravity', () => open('agy')], ['PowerShell', () => newShellTab(group.folder, workAreaFor())], null,
      ['새 worktree에서…', () => openLaunchDialog(workAreaFor(), group.folder, { worktree: true })], ...window.hermitTodos.newEntries(group.folder)], rect.right - 200, rect.bottom + 2, group.label + '에서 열기');
  }
  const scrollPositions = new Map();
  function setView(view) {
    scrollPositions.set(prefs.view, list.scrollTop);
    prefs.view = view;
    held = null;
    savePrefs();
    tasksSidebar();
    list.scrollTop = scrollPositions.get(view) ?? 0;
  }
  // 이름을 고칠 글자만. 옆에 붙은 역할·세션 수는 뺀다.
  const nameEl = node => { const row = node.closest('.sn-row'); return row.querySelector('.sn-text') ?? row.querySelector('.sn-name'); };
  const acts = {
    view: button => setView(button.dataset.view),
    go: (button, entry) => entry.item && go(entry.item),
    more: (button, entry) => { const rect = button.getBoundingClientRect(); showTerminalMenu(entry.item, rect.right - 200, rect.bottom + 2, nameEl(button)); },
    restart: (button, entry) => { button.disabled = true; return Promise.resolve(restart(entry.item)).finally(() => { button.disabled = false; }); },
    reopen: (button, entry) => chooseTask(entry.task),
    'task-menu': (button, entry) => { const rect = button.getBoundingClientRect(); showContextMenu(window.hermitTaskMeta?.taskMenuItems(entry.task) ?? [['다시 열기', () => chooseTask(entry.task)]], rect.right - 200, rect.bottom + 2, entry.task.name); },
    run: (button, entry) => { if (stagesClosed.has(entry.run.id)) stagesClosed.delete(entry.run.id); else stagesClosed.add(entry.run.id); tasksSidebar(); },
    'run-open': (button, entry) => { if (entry.dag) window.hermitDagView?.show?.(entry.run.id); else { window.openOrchestration?.(); window.hermitOrchestrationView?.reveal?.(entry.run.id); } },
    todos: button => { const key = button.dataset.group; if (todoOpen.has(key)) todoOpen.delete(key); else todoOpen.add(key); tasksSidebar(); },
    todo: (button, entry) => entry.todo && window.hermitTodos.menu(entry.todo, button),
    idle: button => { const key = button.dataset.group; if (idleOpen.has(key)) idleOpen.delete(key); else idleOpen.add(key); tasksSidebar(); },
    dormant: () => { dormantProjectsOpen = !dormantProjectsOpen; localStorage.setItem('hermit-dormant-projects-open', dormantProjectsOpen ? '1' : '0'); tasksSidebar(); },
    'reset-find': () => { find.value = ''; find.dispatchEvent(new Event('input')); find.focus(); },
    section: button => {
      const key = button.dataset.section;
      if (foldedSections.has(key)) foldedSections.delete(key);
      else foldedSections.add(key);
      tasksSidebar();
    },
    fold: (button, entry) => { const key = entry.group.metaKey; if (foldedProjects.has(key)) foldedProjects.delete(key); else foldedProjects.add(key); saveFoldedProjects(); tasksSidebar(); },
    spawn: (button, entry) => spawnMenu(entry.group, button),
    'project-menu': (button, entry) => { const rect = button.getBoundingClientRect(); showProjectMenu(entry.group.metaKey, entry.group.folder, entry.group.label, rect.right - 200, rect.bottom + 2); },
    pr: (button, entry) => {
      const item = entry.group.items.find(row => (row.task && runtime(row.task).pullRequest) || runOf(row)?.pr);
      const pr = item.task ? runtime(item.task).pullRequest : null;
      if (pr && window.openPullRequestTab) return window.openPullRequestTab({ cwd: item.cwd, repository: pr.repository, number: pr.number, title: pr.title ?? '' });
      return openReview('github');
    },
    shared: (button, entry) => { const rect = button.getBoundingClientRect(); showContextMenu(entry.group.items.filter(item => sameFolderWorking(entry.group.items, item.cwd, item.id).length && sameFolderWorking([item], item.cwd).length).map(item => [title(item), () => go(item)]), rect.left, rect.bottom + 2, '같은 폴더에서 함께 도는 작업'); },
    overlap: (button, entry) => {
      const rect = button.getBoundingClientRect();
      showContextMenu(entry.group.items.filter(item => overlaps.has(item.id)).flatMap(item => [[title(item), () => go(item)], ...overlapLines(item).slice(0, 6).map(line => ['  ' + line, null, true])]), rect.left, rect.bottom + 4, '같은 파일을 고친 세션');
    },
    work: (button, entry) => { if (worksClosed.has(entry.workId)) worksClosed.delete(entry.workId); else worksClosed.add(entry.workId); tasksSidebar(); },
    'work-menu': (button, entry) => {
      const rect = button.getBoundingClientRect(), label = nameEl(button);
      const add = window.hermitWorkGroups.menu(entry.members[0])[1].slice(0, 3);
      showContextMenu([['이름 바꾸기', () => editInline(label, name => window.hermitWorkGroups.rename(entry.workId, name))], null, ...add], rect.right - 200, rect.bottom + 2, '작업');
    },
    'need-more': () => { needAll = !needAll; tasksSidebar(); },
    ...Object.fromEntries(Object.entries(needActs).map(([name, act]) => [name, button => act(needRows.get(button.closest('.sn-need-row').dataset.key), button)])),
    'rail-open': button => {
      if (button.dataset.project) foldedProjects.delete(button.dataset.project);
      window.openPanelOverlay?.('workspaces-panel');
      if (button.dataset.project) requestAnimationFrame(() => list.querySelector(`[data-space-head="${CSS.escape(button.dataset.project)}"]`)?.scrollIntoView({ block: 'nearest' }));
    },
    board: () => window.hermitControl.toggle(),
    'map-go': button => mapGo[Number(button.dataset.cell)]?.(),
    'map-fold': () => { if (prefs.mapFolded) delete prefs.mapFolded; else prefs.mapFolded = true; savePrefs(); tasksSidebar(); },
    history: () => window.hermitRecords.open(),
    // 열린 노트가 있으면 그리로 가고, 없을 때만 지금 칸에 새로 연다(U08).
    note: () => {
      const open = allWorkAreaTabs().filter(tab => tab.kind === 'note' || tab.icon === 'note');
      if (!open.length) return newNote(workAreaFor());
      const at = open.indexOf(workAreaFor()?.current);
      return activateWorkAreaTab(open[(at + 1) % open.length]);
    },
    'hook-why': (button, entry) => { window.toast?.(entry.item.hookTrouble?.why ?? '알림이 다시 오고 있습니다.', { kind: 'warn', timeout: 12000, eventKey: 'hook/' + entry.item.id, action: { label: '진단 열기', run: () => { openAppSettings(); window.hermitSettingsHub.selectTab('agents'); } } }); },
    settings: () => openAppSettings()
  };
  function onClick(event) {
    const button = event.target.closest('[data-act]');
    if (!button || button.closest('[data-live]') && !button.dataset.act) return;
    const act = acts[button.dataset.act];
    if (!act) return;
    const holder = button.closest('[data-key^="row:"], [data-key^="step:"], [data-key^="run:"], [data-key^="work:"], [data-key^="closed:"], [data-key^="todo:"], [data-key^="proj:"]');
    const entry = holder ? rows.get(holder.dataset.key) : null;
    if (holder && !entry) return;
    Promise.resolve().then(() => act(button, entry)).catch(window.report);
  }
  root.addEventListener('click', onClick);
  rail.addEventListener('click', onClick);
  root.addEventListener('contextmenu', event => {
    const line = event.target.closest('.sn-row[data-key], .sn-head');
    if (!line) return;
    const entry = rows.get(line.dataset.key === 'head' ? line.parentElement.dataset.key : line.dataset.key);
    if (!entry) return;
    event.preventDefault();
    if (entry.item) showTerminalMenu(entry.item, event.clientX, event.clientY, nameEl(line));
    else if (entry.task) showContextMenu(window.hermitTaskMeta?.taskMenuItems(entry.task) ?? [], event.clientX, event.clientY, entry.task.name);
    else if (entry.group?.folder) showProjectMenu(entry.group.metaKey, entry.group.folder, entry.group.label, event.clientX, event.clientY);
  });
  root.addEventListener('auxclick', event => {
    const entry = event.button === 1 ? rows.get(event.target.closest('.sn-row')?.dataset.key) : null;
    if (!entry?.item) return;
    event.preventDefault();
    if (entry.item.task) requestCloseTask(entry.item.task); else closeTab(entry.item.tab);
  });
  let findTimer = 0;
  find.addEventListener('input', () => {
    clearTimeout(findTimer);
    findTimer = setTimeout(() => tasksSidebar(), 80);
  });
  find.addEventListener('keydown', event => {
    if (event.key === 'Escape' && find.value) { event.stopPropagation(); find.value = ''; find.dispatchEvent(new Event('input')); }
    if (event.key === 'ArrowDown') { event.preventDefault(); list.querySelector('button')?.focus(); }
  });
  // 위·아래·Home·End로 줄을 옮기고, Alt+Shift+위·아래로 순서를 바꾼다(끌기와 같은 일).
  list.addEventListener('keydown', event => {
    if (event.altKey && event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) { if (reorderByKey(event.target, event.key === 'ArrowDown')) event.preventDefault(); return; }
    if (event.key === 'F2') { const line = event.target.closest('.sn-row'); const entry = rows.get(line?.dataset.key); if (entry?.item && !entry.item.isChat) { event.preventDefault(); editInline(nameEl(line), name => entry.item.task ? renameTask(entry.item.task, name) : renameTab(entry.item.tab, name)); } return; }
    // 줄에서 Space는 지금 화면을 카드로 본다(Enter는 그 터미널로 이동).
    if (event.key === ' ' && event.target.matches('.sn-row-main')) {
      const item = rows.get(event.target.closest('.sn-row')?.dataset.key)?.item;
      if (item?.pane && window.hermitPeek) { event.preventDefault(); if (!event.repeat) window.hermitPeek.open(item, event.target); return; }
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || event.altKey || event.ctrlKey || event.target.matches('input')) return;
    const buttons = [...list.querySelectorAll('.sn-row-main, .sn-head-main, .sn-fold')].filter(node => node.offsetParent);
    const at = buttons.indexOf(event.target.closest('.sn-row-main, .sn-head-main, .sn-fold'));
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : Math.max(0, Math.min(buttons.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)));
    event.preventDefault();
    buttons[next]?.focus();
    buttons[next]?.scrollIntoView({ block: 'nearest' });
  });
  list.addEventListener('focusout', event => { if (held && !list.contains(event.relatedTarget)) window.scheduleTerminalList?.(); });
  list.addEventListener('mouseleave', () => { if (held && prefs.view === 'status') window.scheduleTerminalList?.(); });

  // ── 순서 바꾸기 ───────────────────────────────────────────────────────
  function place(source, target, after) {
    if (source.type === 'project') prefs.projects = moveKey(groupsNow.map(group => group.metaKey), source.key, target, after);
    else {
      const group = groupsNow.find(entry => entry.metaKey === source.project);
      if (!group) return;
      prefs.rows[source.project] = moveKey(group.items.map(orderKey), source.key, target, after);
    }
    savePrefs();
    tasksSidebar();
  }
  function reorderByKey(node, down) {
    if (prefs.view !== 'project') return false;
    const line = node.closest('.sn-row[data-terminal-row]');
    const card = node.closest('.sn-card');
    const group = rows.get(card?.dataset.key)?.group;
    if (!group) return false;
    const item = line ? rows.get(line.dataset.key)?.item : null;
    const keys = item ? groupsNow.find(entry => entry.metaKey === group.metaKey).items.map(orderKey) : groupsNow.map(entry => entry.metaKey);
    const key = item ? orderKey(item) : group.metaKey;
    const target = keys[keys.indexOf(key) + (down ? 1 : -1)];
    if (!target) return true;
    place(item ? { type: 'row', key, project: group.metaKey } : { type: 'project', key }, target, down);
    return true;
  }
  let dragging = null;
  const clearDrop = () => { for (const node of list.querySelectorAll('[data-drop]')) delete node.dataset.drop; };
  function dropTarget(event) {
    if (!dragging) return null;
    const card = event.target.closest?.('.sn-card');
    const group = rows.get(card?.dataset.key)?.group;
    if (!group) return null;
    if (dragging.type === 'project') {
      if (group.metaKey === dragging.key) return null;
      const rect = card.getBoundingClientRect();
      return { node: card, key: group.metaKey, after: event.clientY > rect.top + rect.height / 2 };
    }
    if (group.metaKey !== dragging.project) return null;
    const line = event.target.closest('.sn-row[data-key^="row:"]');
    const item = rows.get(line?.dataset.key)?.item;
    if (!item || orderKey(item) === dragging.key) return null;
    const rect = line.getBoundingClientRect();
    return { node: line, key: orderKey(item), after: event.clientY > rect.top + rect.height / 2 };
  }
  list.addEventListener('dragstart', event => {
    const line = event.target.closest?.('.sn-row[data-key^="row:"], .sn-head');
    const group = rows.get(event.target.closest?.('.sn-card')?.dataset.key)?.group;
    if (!line || !group) return;
    const item = line.matches('.sn-head') ? null : rows.get(line.dataset.key)?.item;
    dragging = item ? { type: 'row', key: orderKey(item), project: group.metaKey, tab: item.tab } : { type: 'project', key: group.metaKey };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-hermit-order', dragging.type);
  });
  list.addEventListener('dragover', event => {
    const target = dropTarget(event);
    clearDrop();
    if (!target) return;
    event.preventDefault();
    target.node.dataset.drop = target.after ? 'after' : 'before';
  });
  list.addEventListener('drop', event => {
    const target = dropTarget(event);
    if (target) { event.preventDefault(); place(dragging, target.key, target.after); }
    clearDrop();
    dragging = null;
  });
  list.addEventListener('dragend', () => { clearDrop(); showDropOverlay(null); dragging = null; });

  if (typeof tasksSidebar === 'function') tasksSidebar();
  document.addEventListener('hermit-control-change', () => window.scheduleTerminalList?.());
  // 시간과 띠는 1분마다 새로 그린다. 창이 가려졌거나 패널이 접혀 있으면 쉰다.
  setInterval(() => { if (!document.hidden && panel.dataset.collapsed !== 'true') window.scheduleTerminalList?.(); }, 60000);
  if (typeof ResizeObserver === 'function') {
    let height = 0;
    new ResizeObserver(() => {
      root.dataset.width = root.clientWidth && root.clientWidth < 300 ? 'narrow' : 'full';
      if (Math.abs(list.clientHeight - height) < 24) return;
      height = list.clientHeight;
      window.scheduleTerminalList?.();
    }).observe(root);
  }

  // 줄을 작업 영역으로 끌면 탭을 끌어 놓은 것과 같다(가장자리는 나누기, 가운데는 합치기).
  const panelDrop = event => {
    const tab = dragging?.tab;
    if (!tab?.workArea || !event.target.closest?.('#panel-tree')) return null;
    const drop = resolveTabDrop(tab, event);
    return drop && drop.kind !== 'blocked' ? { tab, drop } : null;
  };
  document.addEventListener('dragover', event => { if (!dragging) return; const found = panelDrop(event); showDropOverlay(found?.drop.overlay ?? null); if (found) event.preventDefault(); });
  document.addEventListener('drop', event => {
    if (!dragging) return;
    const found = panelDrop(event);
    showDropOverlay(null);
    if (!found) return;
    event.preventDefault();
    moveWorkAreaTab(found.tab, found.drop.target, found.drop.direction, found.drop.kind === 'split' ? undefined : found.drop.before ?? null);
  });

  window.hermitSidePanel = {
    openNeed, showsNeed,
    paneTitle: id => titles.get(id),
    showTodos: folder => { todoOpen.add(projectKey(folder)); tasksSidebar(); }, render, setView, view: () => prefs.view, prefs: () => structuredClone(prefs), stats: () => stats, title, tile, mark, runOf, canRestart, restart, nowText: item => nowText(item, runOf(item)), toolText, needEntries, putOff: () => putOff, bringBack: () => { laterMarks.clear(); redrawNeeds(); }, needParts, needAct: (name, entry, button) => needActs[name](entry, button), groups: items => projectGroups(items, true), projects: items => projectGroups(items, false), itemAt, diffOf, broadcast, focusFind: () => { find.focus(); find.select(); } };
}
