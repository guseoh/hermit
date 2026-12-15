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
  if (version === previewKey && output.isConnected) output.textContent = previewText;
}

let timer, key, picked, selected, previous, lastRows = [];
function draw(force = false) {
  const pane = window.hermitReviewPin?.getPane() ?? currentPane();
  const mode = panel.dataset.review;
  const next = JSON.stringify([pane?.id, pane?.runId, pane?.cwd, pane?.tab?.task?.id]);
  if (key !== next) {
    key = next;
    previous = picked = selected = null;
    lastRows = [];
    host.scrollTop = 0;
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
  buttons.append(go, action('작업 폴더 변경', () => window.hermitDock.visit('changes')));
  if (mode === 'execution' && model) {
    if (runs.length > 1) {
      const choice = el('select');
      choice.ariaLabel = '실행 선택';
      for (const r of runs) choice.add(new Option(r.goal || r.id, r.id, false, r === run));
      choice.onchange = () => { picked = choice.value; selected = null; draw(true); };
      body.append(choice);
    }
    body.append(el('h2',model.title),el('p',[model.stateLabel,model.progress + ' 완료',model.elapsed].join(' · ')));
    if (model.reason) body.append(el('p',model.reason.text));
    if (model.error) body.append(el('p',model.error + ' · 읽기 전용'));
    const steps = model.levels.flat();
    const chosen = steps.find(s => s.id === selected) ?? steps.find(s => s.current) ?? steps[0];
    const nodes = new Map(run.nodes?.map(n => [n.id,n]));
    const graph = el('div');
    graph.className = 'progress-graph';
    for (const level of model.levels) {
      const row = el('div');
      if (level.length === 2) row.className = 'pair';
      for (const step of level) {
        const deps = nodes.get(step.id)?.dependsOn ?? [];
        const label = [step.title, [step.providers.join(', '),stateText(step.state)].filter(Boolean).join(' · ')];
        if (Array.isArray(deps) && deps.length) label.push('← ' + deps.map(id => nodes.get(id)?.title || id).join(', '));
        const b = action(label.join('\n'), () => { selected = step.id; draw(true); });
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
    body.append(el('h2',item.customName || item.task?.name || item.name),el('p',status),
      el('small',item.signalAt ? '마지막 신호 · ' + time(item.signalAt) : '기록된 신호 없음'));
  }
  body.append(buttons,el('h3',mode === 'activity' ? '활동' : '최근 활동'));
  for (const row of rows.slice(0,mode === 'activity' ? 100 : 4)) {
    const text = time(row.at) + ' · ' + row.source + ' · ' + row.text;
    body.append(row.result ? action(text, () => setReview('results')) : el('p',text));
  }
  if (!rows.length) body.append(el('p','확인된 실행 기록이 없습니다.'));
  if (mode === 'execution') body.append(action('활동 전체 보기', () => setReview('activity')));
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
