import { linkedRuns, progressModel, signal, activityRows } from '../core/review-progress.mjs';
import { stateText } from './run-card.mjs';
import { showExecutionMap } from './execution-map.mjs';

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
  const list = el('div');
  const refresh = action('새로고침', load);
  heading.append(refresh);
  box.append(heading,list);
  async function load() {
    if (!box.isConnected || refresh.disabled || !cwd) return;
    refresh.disabled = true;
    try {
      const snapshot = await readWorkspaceChanges(cwd);
      if (!box.isConnected) return;
      list.replaceChildren();
      const files = snapshot.files || [];
      if (!files.length) list.append(el('p',snapshot.root ? '변경된 파일이 없습니다.' : 'Git 저장소가 아닙니다.'));
      for (const entry of files.slice(0,4)) {
        const file = action('', () => openDiffTab(cwd,entry).catch(report));
        file.title = entry.name + ' · ' + entry.kind;
        window.setPanelIconSvg(file,'file');
        file.append(el('span',entry.name));
        if (Number.isFinite(entry.added)) file.append(el('b','+' + entry.added),el('i','−' + entry.removed));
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

// Each connector spans one row gap. Longer dependencies stay in the text
// to avoid drawing through unrelated cards. Pipelines remain ordered lists.
function connectors(before, after, nodes) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 100 20');
  svg.setAttribute('preserveAspectRatio','none');
  svg.setAttribute('aria-hidden','true');
  after.forEach((step,i) => {
    for (const id of nodes.get(step.id)?.dependsOn || []) {
      const j = before.findIndex(parent => parent.id === id);
      if (j < 0) continue;
      const x = 100 * (j + .5) / before.length;
      const y = 100 * (i + .5) / after.length;
      const path = document.createElementNS(ns,'path');
      path.setAttribute('d', 'M' + x + ' 0 V6 Q' + x + ' 10 ' + (x + Math.sign(y-x)) + ' 10 H' + (y - Math.sign(y-x)) + ' Q' + y + ' 10 ' + y + ' 14 V20');
      path.setAttribute('vector-effect','non-scaling-stroke');
      svg.append(path);
    }
  });
  return svg;
}

let folderBox;
let timer, key, picked, selected, previous, lastRows = [];
function draw(force = false) {
  const pane = window.hermitReviewPin?.getPane() ?? currentPane();
  const mode = panel.dataset.review;
  const active = workAreaFor()?.current;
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
    const signature = JSON.stringify([key,turns.length,turns.at(-1)?.status]);
    if (previous === signature) return;
    previous = signature;
    const label = el('small', launcherName(chat.provider,true) + ' · 채팅');
    const heading = el('h2',chat.name);
    const state = el('p', turns.length ? '대화 ' + turns.length + '건' : '입력 대기');
    host.replaceChildren(label,heading,state);
    if (mode === 'execution' && cwd) host.append(folderBox ??= changes(cwd));
    host.append(el('h3','최근 대화'));
    for (const turn of turns.slice(-6).reverse()) host.append(el('p',String(turn.prompt || turn.status || '').slice(0,120)));
    if (!turns.length) host.append(el('p','아직 보낸 메시지가 없습니다.'));
    return;
  }
  if (!pane) {
    previous = null;
    host.replaceChildren(el('p','연결된 터미널이 없습니다.'), action('세션 선택', () => openReview('agents')));
    return;
  }
  const item = paneItem(pane);
  const runs = linkedRuns([...(window.hermitDag?.getRuns() ?? []), ...(window.hermitOrchestrator?.getRuns() ?? [])], item.task?.id);
  const run = runs.find(r => r.id === picked) ?? runs[0];
  const model = run && progressModel(run);
  const rows = activityRows(liveRuns.get(pane.runId), pane.records);
  const status = signal(item);
  const signature = JSON.stringify([key, mode, status, item.signalAt, rows, runs.map(r => r.id), model, selected]);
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
  const go = action('터미널로', () => { if (panes.get(pane.id) === pane) goToTerminal(item); });
  buttons.append(go, action('변경 전체 보기', () => window.hermitDock.visit('changes')));
  if (mode === 'execution' && model) {
    if (runs.length > 1) {
      const choice = el('select');
      choice.ariaLabel = '실행 선택';
      for (const r of runs) choice.add(new Option(r.goal || r.id, r.id, false, r === run));
      choice.onchange = () => { picked = choice.value; selected = null; draw(true); };
      body.append(choice);
    }
    body.append(el('small','실행 계획 · ' + (cwd || '').split(/[\\/]/).at(-1)));
    body.append(el('h2',model.title),el('p',[model.stateLabel,model.progress + ' 완료',model.elapsed].join(' · ')));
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
    const compact = run.nodes && !model.error && model.levels.every(level => level.length <= 2);
    let prior;
    for (const level of model.levels) {
      if (compact && prior) graph.append(connectors(prior,level,nodes));
      prior = level;
      const row = el('div');
      if (compact) row.className = level.length === 2 ? 'pair linked' : 'linked';
      for (const step of level) {
        const deps = nodes.get(step.id)?.dependsOn ?? [];
        const label = [step.title, [step.providers.join(', '),stateText(step.state)].filter(Boolean).join(' · ')];
        if (Array.isArray(deps) && deps.length) label.push('← ' + deps.map(id => nodes.get(id)?.title || id).join(', '));
        const b = action(label.join('\n'), () => { selected = step.id; draw(true); });
        b.title = label.join('\n');
        const title = el('strong',step.title);
        const symbol = window.hermitGlyphs?.stateIconSvg?.(step.state, { size:14 });
        if (symbol) title.prepend(symbol);
        const detail = el('small',label[1]);
        if (step.providers.length === 1) {
          const icon = window.hermitGlyphs?.agentTile?.(step.providers[0],{size:14,tile:false});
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
      body.append(el('h3',chosen.title), el('p',n?.summaryLine || n?.blockedReason || chosen.tip || chosen.detail));
      if (n?.verifyResult) body.append(el('p',n.verifyResult.profile + ' · ' + n.verifyResult.verdict));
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
      if (run.nodes) buttons.append(action('실행 지도', () => showExecutionMap(run)));
      buttons.append(action('상세 열기', () => { window.openOrchestration(); window.hermitOrchestrationView?.reveal(run.id); }));
    }
  } else {
    body.append(el('small', (cwd || '').split(/[\\/]/).at(-1) || '터미널'));
    body.append(el('h2',item.customName || item.task?.name || item.name),el('p',status),
      el('small',item.signalAt ? '마지막 신호 · ' + time(item.signalAt) : '기록된 신호 없음'));
  }
  body.append(buttons);
  if (!model && mode === 'execution' && cwd) body.append(folderBox ??= changes(cwd));
  const heading = el('h3',mode === 'activity' ? '활동' : '최근 활동');
  if (mode === 'execution') heading.append(action('전체 보기 ›', () => setReview('activity')));
  body.append(heading);
  for (const row of rows.slice(0,mode === 'activity' ? 100 : 4)) {
    const event = row.result ? action('', () => setReview('results')) : el('div');
    event.className = 'progress-event';
    event.append(el('small',time(row.at)),el('strong',row.source),el('span',row.text));
    body.append(event);
  }
  if (!rows.length) body.append(el('p','확인된 실행 기록이 없습니다.'));
  const index = [...host.querySelectorAll('button,select')].indexOf(document.activeElement);
  const top = host.scrollTop;
  host.replaceChildren(body);
  host.querySelectorAll('button,select')[index]?.focus({ preventScroll:true });
  host.scrollTop = top;
}
function sync() {
  clearInterval(timer);
  if (document.hidden || panel.dataset.collapsed === 'true' || panel.classList.contains('closed-target') ||
    !['execution','activity'].includes(panel.dataset.review)) return;
  draw();
  timer = setInterval(draw, 1000);
}
new MutationObserver(sync).observe(panel, { attributes:true, attributeFilter:['data-review','data-collapsed','class'] });
for (const event of ['visibilitychange','hermit-selection','hermit-dag-change','hermit-pipeline-change']) document.addEventListener(event, sync);
sync();
