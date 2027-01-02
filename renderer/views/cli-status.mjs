import format from '../../main/status-format.cjs';
import { STATE_NAMES, waitName } from '../core/state-names.mjs';
import { el, card, advanced, segmented, row, select, toggle } from './settings/controls.mjs';

const { labels, normalize, segments } = format;
const agents = [['claude','Claude Code'],['codex','Codex'],['agy','Antigravity']];
const api = globalThis.window?.workbench;
const configs = new Map();
const refreshers = new Set();

function paint(line, parts) {
  const fingerprint = JSON.stringify(parts);
  if (line.dataset.content === fingerprint) return;
  line.dataset.content = fingerprint;
  line.replaceChildren();
  for (const { text, sep, color } of parts) {
    const span = el('span','',text);
    span.style.color = color;
    line.append(sep,span);
  }
}

// Codex는 명령형 statusLine을 제공하지 않는다. 기본 줄의 실제 화면 좌표에서만 서식을 적용한다.
export function codexValues(text) {
  const match = /^(.+?) · Context (\d+)% used · ([\d,.kKmMbB]+) in · ([\d,.kKmMbB]+) out(?: · (.*))?$/.exec(text.trim());
  if (!match) return null;
  const [, name, context, input, output, rest = ''] = match;
  const effort = name.match(/ (minimal|low|medium|high|xhigh|max|default)$/)?.[1];
  const branch = rest.split(' · ').find(s => s && !/^(5h|weekly|7d)\b/i.test(s));
  const limit = rest.match(/\b5h (\d+)% left/);
  const weekly = rest.match(/\b(?:weekly|7d) (\d+)% left/);
  return { model:effort ? name.slice(0,-effort.length-1) : name, effort, context:Number(context), input, output, branch,
    limit:limit ? Number(limit[1]) : null, weekly:weekly ? Number(weekly[1]) : null };
}

// Claude의 statusLine 호출은 첫 응답까지 지연될 수 있다. Hermit 색상이 일치하는
// 항목만 보완한다. 계정 조회가 CLI의 마지막 한도 변경보다 최신이면 그 값을 쓴다.
export function claudeParts(row, cfg, state, quota, newer = false) {
  const runs = [];
  for (let i=0; i<row.length; i++) {
    const cell = row.getCell(i);
    if (!cell.getWidth()) continue;
    const color = cell.isFgRGB() ? '#'+cell.getFgColor().toString(16).padStart(6,'0') : '';
    if (runs.at(-1)?.color !== color) runs.push({ color, text:'', sep:'' });
    runs.at(-1).text += cell.getChars() || ' ';
  }
  let changed = false;
  for (const part of runs) {
    const matches = key => cfg.order.includes(key) && part.color === cfg.colors[key].toLowerCase();
    const text = part.text.trim();
    let next;
    if (state && matches('state') && /^(대기|작업 중|완료|응답|실행 \S+)$/.test(text)) next = state;
    if (newer || text.endsWith('–')) {
      if (/^5h (–|[\d.]+%)$/.test(text) && matches('limit') && Number.isFinite(quota?.fiveHourPct)) next = '5h '+Math.round(100-quota.fiveHourPct)+'%';
      if (/^7d (–|[\d.]+%)$/.test(text) && matches('weekly') && Number.isFinite(quota?.weeklyPct)) next = '7d '+Math.round(100-quota.weeklyPct)+'%';
    }
    if (next && next !== text) {
      part.text = part.text.replace(text,next);
      changed = true;
    }
  }
  if (!changed) return null;
  while (runs.length && !runs[0].text.trim()) runs.shift();
  while (runs.length && !runs.at(-1).text.trim()) runs.pop();
  return runs;
}

function attach(pane) {
  const term = pane.terminal;
  const screen = term.element?.querySelector('.xterm-screen');
  if (!screen) return;
  const line = el('div','hermit-codex-line');
  line.hidden = true;
  screen.append(line);
  let lastLimits = '', limitsAt = 0;
  function sync() {
    const buffer = term.buffer.active;
    const id = window.hermitTerminalConfig?.runningAgent(pane);
    const cfg = configs.get(id);
    if (!cfg?.enabled ||
        buffer.viewportY !== buffer.baseY) { if (!line.hidden) line.hidden = true; return; }
    const begin = buffer.baseY;
    const end = Math.min(buffer.cursorY+8,term.rows-1);
    let busy = id === 'codex' && [2,3,4].some(offset =>
      /^\s*Working .*esc to interrupt/i.test(buffer.getLine(begin+buffer.cursorY-offset)?.translateToString(true) || ''));
    for (let i = end; i > buffer.cursorY; i--) {
      const row = buffer.getLine(begin+i);
      const text = row?.translateToString(true) || '';
      if (/esc to interrupt/i.test(text)) busy = true;
      const data = id === 'codex' ? codexValues(text) : null;
      if (!data && !/유휴|대기|작업 중|완료|응답|실행 |(?:5h|7d) (?:–|\d)/.test(text)) continue;
      if (!data && id !== 'claude') continue;
      const item = typeof paneItem === 'function' ? paneItem(pane) : null;
      const snapshot = window.hermitAgentUsage?.getQuotaSnapshot(id);
      const quota = snapshot && Date.now()-snapshot.at < 300000 &&
        (id !== 'claude' || window.hermitAgentUsage.state.data.claude.status === 'ok') ? snapshot : null;
      if (id === 'claude') {
        const limits = text.match(/(?:5h|7d) [\d.]+%/g)?.join();
        if (limits && limits !== lastLimits) {
          lastLimits = limits;
          limitsAt = Date.now();
        }
      }
      const activity = { ...STATE_NAMES, waiting:waitName(item?.waitKind) };
      const state = busy && item?.state !== 'waiting' ? 'working' : item?.state;
      const parts = id === 'claude' ? claudeParts(row,cfg,['idle','starting'].includes(state) ? null : activity[state],quota,quota?.at > limitsAt) : segments(cfg, {
        ...data, branch:data.branch || item?.branch,
        folder:(pane.promptDirectory || pane.cwd || '').split(/[\\/]/).pop(),
        state:activity[state] || STATE_NAMES.idle,
        limit:data.limit ?? (quota?.fiveHourPct == null ? null : 100-quota.fiveHourPct),
        weekly:data.weekly ?? (quota?.weeklyPct == null ? null : 100-quota.weeklyPct)
      },term.cols-2);
      if (!parts?.length) continue;
      line.style.top = (100*i/term.rows)+'%';
      line.style.height = (100/term.rows)+'%';
      line.style.backgroundColor = term.options.theme?.background || 'var(--canvas)';
      line.style.fontFamily = term.options.fontFamily;
      line.style.fontSize = term.options.fontSize+'px';
      paint(line,parts);
      if (line.hidden) line.hidden = false;
      return;
    }
    if (!line.hidden) line.hidden = true;
  }
  const render = term.onRender(sync);
  const scroll = term.onScroll(sync);
  const resize = term.onResize(sync);
  refreshers.add(sync);
  const update = event => { if (event.detail?.key === pane.id || event.detail?.pane === pane) sync(); };
  // 숨은 패인은 렌더링이 보류될 수 있으므로 셸 복귀 신호에서 즉시 지운다.
  const returned = event => {
    if (event.detail !== pane.id) return;
    if (!line.hidden) line.hidden = true;
    lastLimits = '';
    limitsAt = 0;
  };
  document.addEventListener('workbench-agent-returned',returned);
  document.addEventListener('hermit-session-update',update);
  document.addEventListener('hermit-agent-hook',update);
  pane.disposeCliStatus = () => {
    render.dispose();
    scroll.dispose();
    resize.dispose();
    line.remove();
    refreshers.delete(sync);
    document.removeEventListener('workbench-agent-returned',returned);
    document.removeEventListener('hermit-session-update',update);
    document.removeEventListener('hermit-agent-hook',update);
  };
  sync();
}
function refresh() {
  for (const sync of refreshers) sync();
}
function setConfig(id, config) {
  configs.set(id,config);
  refresh();
}
if (typeof window !== 'undefined') window.hermitCliStatus = { attach, refresh };
for (const id of ['claude','codex']) api?.readCliStatus?.(id).then(cfg=>setConfig(id,cfg)).catch(() => {});

function button(text, action, label) {
  const btn = el('button','ghost',text);
  btn.type = 'button';
  btn.onclick = action;
  if (label) btn.setAttribute('aria-label',label);
  return btn;
}

export function buildCliStatusCard() {
  const body = el('div','cli-status-body');
  const drafts = new Map();
  const tabs = segmented('상태줄 CLI',agents,'claude',show);
  const box = card('CLI 내부 상태줄',body);
  box.firstChild.append(tabs);
  function show(id) {
    if (!drafts.has(id)) {
      const host = el('div','','불러오는 중…');
      drafts.set(id,host);
      api.readCliStatus(id).then(cfg=>editor(host,id,cfg)).catch(err=>{ host.textContent = err.message; });
    }
    body.replaceChildren(drafts.get(id));
  }
  show('claude');
  return box;
}

function editor(host, id, cfg) {
  const preview = el('div','cli-status-preview');
  const rows = el('div','cli-status-items');
  const message = el('p','settings-hub-muted');
  message.setAttribute('role','status');
  const sample = { model:{ claude:'Opus', codex:'GPT', agy:'Gemini' }[id], effort:'high', state:'작업 중',
    branch:'main', context:42, input:24300, output:3500, limit:78, weekly:67, folder:'hermit' };
  function update() {
    paint(preview,segments(cfg,sample,220));
    preview.hidden = !cfg.enabled;
    message.textContent = '예시 값입니다. 적용 후 새로 실행한 CLI에서 확인하세요.';
  }
  function items() {
    rows.replaceChildren();
    const order = [...cfg.order,...Object.keys(labels).filter(k=>!cfg.order.includes(k))];
    for (const key of order) {
      const index = cfg.order.indexOf(key);
      const wrap = el('div','cli-status-item');
      const label = el('label');
      const check = el('input');
      check.type = 'checkbox';
      check.checked = index >= 0;
      check.disabled = check.checked && cfg.order.length === 1;
      check.onchange = () => {
        if (check.checked) cfg.order.push(key);
        else cfg.order.splice(index,1);
        items();
      };
      label.append(check,labels[key]);
      const color = el('input');
      color.type = 'color';
      color.value = cfg.colors[key];
      color.setAttribute('aria-label',labels[key]+' 색상');
      color.oninput = () => { cfg.colors[key] = color.value; update(); };
      const move = delta => {
        cfg.order.splice(index,1);
        cfg.order.splice(index+delta,0,key);
        items();
        rows.children[index+delta].querySelector('input').focus();
      };
      const up = button('↑',()=>move(-1),labels[key]+' 위로');
      const down = button('↓',()=>move(1),labels[key]+' 아래로');
      up.disabled = index <= 0;
      down.disabled = index < 0 || index === cfg.order.length-1;
      wrap.append(label,color,up,down);
      rows.append(wrap);
    }
    update();
  }
  const sep = el('input','settings-hub-text');
  sep.maxLength = 6;
  sep.value = cfg.separator;
  sep.oninput = () => { cfg.separator = normalize({separator:sep.value}).separator; update(); };
  const gauge = select([['blocks','블록 ▰'],['dots','원 ●'],['line','선 ━'],['ascii','ASCII #'],['percent','백분율만']],cfg.gauge,
    v=>{cfg.gauge=v;update();},'게이지 디자인');
  const size = el('input');
  size.type = 'range';
  size.min = 3;
  size.max = 16;
  size.value = cfg.size;
  size.oninput = () => {cfg.size = Number(size.value);update();};
  const actions = el('div','actions');
  const save = button('상태줄 적용',async()=>{
    if (!await confirmAction({ title: 'CLI 상태줄을 적용할까요?', target: id,
      result: '이 공급자의 상태줄에 적용됩니다. 켜기와 끄기는 CLI를 다시 열면 반영됩니다.',
      note: '기본값 복원 후 다시 적용하면 기본 설정으로 돌아갑니다.', confirmLabel: '상태줄 적용' })) return;
    host.inert = true;
    try {
      const next = await api.saveCliStatus(id,cfg);
      if (id !== 'agy') setConfig(id,next);
      message.textContent = '저장했습니다. 켜기와 끄기는 CLI를 다시 실행하면 반영됩니다.';
    } catch (error) { message.textContent = error.message; }
    finally { host.inert = false; }
  });
  actions.append(button('기본값 복원',()=>editor(host,id,normalize())),save);
  const options = advanced(rows, row('구분자','공백 포함 최대 6자',sep),
    row('게이지 디자인','',gauge),row('게이지 길이','3–16칸',size));
  options.querySelector('summary').textContent = '표시 항목과 순서 · 색상 · 게이지';
  host.replaceChildren(row('상태줄 사용',id==='codex' ? 'Codex 기본 상태줄에 Hermit이 서식을 적용합니다.' : 'Hermit에서 시작하는 CLI의 입력창 아래에 표시합니다.',
    toggle(cfg.enabled,v=>{cfg.enabled=v;update();},'상태줄 사용')),preview,options,actions,message);
  items();
}
