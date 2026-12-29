// 실행 카드 안의 작은 흐름 그래프. 단계가 갈라지거나 합쳐지는 실행에만 있고, 한 줄로 이어지면 null이다(목록이 더 읽기 쉽다).
// 자리는 실행 지도의 buildExecutionMapModel, 상태는 카드의 단계 목록(cardModel.levels)을 그대로 쓴다. 여기서 판정하지 않는다.
// 좁은 칸에서는 같은 단추가 세로 목록이 된다(run-graph.css). 그래서 동작이 둘로 갈리지 않는다.
import { graphOf, stepsOf } from '../core/task-graph.mjs';
import { CHECK_LABELS, nodeCheck, stepCheck } from '../agents/verify-result.mjs';
import { durationText } from '../core/time-format.mjs';
import { buildExecutionMapModel } from './execution-map.mjs';
import { dagNodeState } from './run-card.mjs';
import { icon } from '../ui/morph.mjs';

/** { nodes: [{ id, title, state, row, col, x, chip }], edges: [{ from, to }], rows, cols } 또는 null. */
export function graphShape(run, levels = []) {
  const graph = graphOf(run), model = buildExecutionMapModel(graph);
  if (!model.ok || model.cycleDetected || !model.levels.some(level => level.length > 1)) return null;
  const chips = new Map(levels.flat().map(chip => [chip.id, chip])), byId = new Map(model.nodes.map(node => [node.id, node]));
  const nodes = model.levels.flatMap((level, row) => level.map((id, col) => {
    const node = byId.get(id), chip = chips.get(id) ?? null;
    return { id, title: node.title || id, state: chip?.state ?? dagNodeState(node), row, col, x: (col + 0.5) / level.length * 100, chip };
  }));
  return { nodes, edges: model.edges, rows: model.levels.length, cols: Math.max(...model.levels.map(level => level.length)) };
}

/** 처음 고를 단계: 막힌 것, 실패한 것, 도는 것, 없으면 첫 단계. */
export function firstPick(run) {
  const steps = stepsOf(run);
  for (const wanted of [['blocked'], ['failed'], ['running', 'verifying']]) {
    const step = steps.find(item => wanted.includes(item.status));
    if (step) return step.id;
  }
  return steps[0]?.id ?? null;
}

/** 고른 단계의 사실: 시도, 걸린 시간, 검사 근거, 오류. 모르는 것은 모른다고 적는다. */
export function stepFacts(run, id, now = Date.now()) {
  const step = stepsOf(run).find(item => item.id === id);
  if (!step) return null;
  const raw = Array.isArray(run.nodes) ? run.nodes.find(node => node.id === id) : run.steps?.find(item => item.id === id);
  const check = !raw ? null : Array.isArray(run.nodes) ? nodeCheck(raw) : stepCheck(raw);
  const live = ['running', 'verifying'].includes(step.status), ms = step.startedAt ? (live ? now : step.endedAt || 0) - step.startedAt : 0;
  return {
    tries: step.attempts ? `시도 ${step.attempts}회` : '아직 시작 안 함',
    time: ms >= 1000 ? durationText(ms) : step.attempts ? '시간 기록 없음' : '',
    check: [CHECK_LABELS[check?.kind ?? 'none'], check?.profile, check?.stale && '이후 파일이 바뀜'].filter(Boolean).join(' · '),
    // 승인을 기다린다는 말은 단계의 상태와 카드의 이유 줄이 이미 했다.
    why: [step.blocked?.approval ? '' : step.blocked?.label, step.blocked?.next, String(step.error || '').split(/\r?\n/)[0].slice(0, 200)].filter(Boolean).join(' · ')
  };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  const ROW = 46, BOX = 30, MIN = 110, picked = new Map(); // 실행 ID → 고른 단계. 카드를 다시 그려도 남는다

  function renderRunGraph(run, cardModel) {
    const shape = graphShape(run, cardModel.levels);
    if (!shape) return null;
    const cards = window.hermitRunCard, box = el('section', 'run-graph'), map = el('div', 'run-graph-map'), facts = el('div', 'run-graph-facts');
    box.setAttribute('aria-label', '단계 흐름');
    const at = new Map(shape.nodes.map(node => [node.id, node])), height = shape.rows * ROW - (ROW - BOX);
    map.style.setProperty('--run-graph-h', height + 'px');
    map.style.setProperty('--run-graph-cols', shape.cols);
    new ResizeObserver(([entry]) => map.toggleAttribute('data-list', entry.contentRect.width < shape.cols * MIN)).observe(map);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 100 ${height}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    for (const { from, to } of shape.edges) {
      const a = at.get(from), b = at.get(to), y1 = a.row * ROW + BOX, y2 = b.row * ROW, mid = y2 - (ROW - BOX) / 2;
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      line.setAttribute('d', `M${a.x} ${y1} L${a.x} ${mid} L${b.x} ${mid} L${b.x} ${y2}`);
      line.setAttribute('vector-effect', 'non-scaling-stroke');
      line.dataset.from = from;
      line.dataset.to = to;
      svg.append(line);
    }
    map.append(svg);
    const buttons = new Map();
    function choose(id, focus = false) {
      picked.set(run.id, id);
      for (const [key, button] of buttons) button.setAttribute('aria-pressed', String(key === id));
      for (const line of svg.children) line.toggleAttribute('data-near', line.dataset.from === id || line.dataset.to === id);
      const fact = stepFacts(run, id), node = at.get(id);
      facts.replaceChildren(...[
        node.chip ? cards.chipNode(node.chip) : el('strong', '', node.title),
        el('span', '', [fact.tries, fact.time, fact.check].filter(Boolean).join(' · ')),
        fact.why ? el('span', 'run-graph-why', fact.why) : null
      ].filter(Boolean));
      if (focus) buttons.get(id).focus();
    }
    for (const node of shape.nodes) {
      const button = el('button', 'run-graph-node');
      button.type = 'button';
      button.dataset.nodeId = node.id;
      button.dataset.state = node.state;
      button.style.left = node.x + '%';
      button.style.top = node.row * ROW + 'px';
      const state = cards.stateText(node.state);
      const { warn = '', detail = '', providers = [] } = node.chip ?? {};
      button.title = [node.title, state, detail, warn].filter(Boolean).join(' · ');
      button.setAttribute('aria-label', button.title);
      const who = providers.map(provider => window.hermitGlyphs?.agentTile?.(provider, { size: 12, tile: false })).filter(Boolean);
      const alert = warn ? icon('alert', 'run-graph-warn') : null; // 범위 제한이 없는 단계는 고르지 않아도 보인다
      button.append(cards.stateIcon(node.state, 12), ...who, el('span', 'run-graph-name', node.title), ...(alert ? [alert] : []), el('span', 'run-graph-state', state));
      button.onclick = event => { event.stopPropagation(); choose(node.id); };
      button.onkeydown = event => {
        if (event.ctrlKey || event.altKey || event.metaKey) return;
        const row = { ArrowUp: -1, ArrowDown: 1 }[event.key] ?? 0, col = { ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? 0;
        if (!row && !col) return;
        event.preventDefault();
        const line = shape.nodes.filter(item => item.row === node.row + row);
        const next = col ? line.find(item => item.col === node.col + col) : line.sort((a, b) => Math.abs(a.x - node.x) - Math.abs(b.x - node.x))[0];
        if (next) choose(next.id, true);
      };
      buttons.set(node.id, button);
      map.append(button);
    }
    facts.setAttribute('role', 'status');
    box.append(map, facts);
    choose(at.has(picked.get(run.id)) ? picked.get(run.id) : at.has(firstPick(run)) ? firstPick(run) : shape.nodes[0].id);
    return box;
  }
  window.hermitRunGraph = { render: renderRunGraph };
}
