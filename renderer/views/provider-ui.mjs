// T25 외부 공급자 화면(설계 6단계 §4.2·§4.3·§4.4, H5·H7).
//  - 설정 카드: 등록(창에서만)·키(safeStorage)·호환성 점검·최근 30일 사용량·최근 바깥 전송.
//  - 채팅 탭 도우미: 공급자 설명(기능 선언), 도구 승인 카드(기본 거절·시간 초과 거절), 처음 보낼 때 확인 창.
//  - 새 탭 메뉴에 등록한 공급자 채팅 항목.
// 다른 화면 파일(styles.css 등)을 늘리지 않도록 이 모듈의 모양은 여기서 한 번 넣는다.
const api = window.workbench;
const NAME = /^[a-z][a-z0-9-]{0,47}$/;
const CAP_LABELS = { stream: '스트림', cancel: '취소', approval: '도구 승인', usage: '사용량', resume: '세션 재개', reconnect: '재연결', tools: '도구', models: '모델 선택', effort: '추론 수준', images: '이미지' };

let catalog = [];
export async function refreshProviderCatalog() {
  try { catalog = await api.providerCatalog?.() ?? []; } catch { catalog = []; }
  document.dispatchEvent(new CustomEvent('hermit-providers-changed'));
  return catalog;
}
export const providerCatalog = () => catalog;
export function describeProvider(name) {
  return catalog.find(p => p.name === name) ?? null;
}
// 채팅 탭에서 열 수 있는 공급자: 내장 claude·codex 또는 등록 이름 규칙에 맞는 외부 공급자(agy 제외).
export function chatProviderKind(name) {
  if (name === 'claude' || name === 'codex') return 'builtin';
  if (name === 'agy' || !NAME.test(String(name ?? ''))) return null;
  return 'external';
}
// 지원하지 않는 기능과 이유(화면에서 끄는 대상).
export function unsupportedNotes(name) {
  const caps = describeProvider(name)?.capabilities;
  if (!caps) return ['등록 정보를 아직 읽지 못했습니다.'];
  const out = [];
  if (!caps.resume) out.push('세션 재개를 지원하지 않습니다(새 대화로만 시작).');
  if (!caps.models) out.push('모델은 등록한 값으로 고정입니다.');
  if (!caps.images) out.push('이미지 첨부를 보내지 않습니다.');
  if (!caps.approval) out.push('도구 요청은 모두 거절됩니다(도구 승인 미선언).');
  if (!caps.cancel) out.push('중간 취소를 지원하지 않습니다.');
  return out;
}

function injectStyles() {
  if (document.getElementById('hermit-provider-ui-style')) return;
  const style = document.createElement('style');
  style.id = 'hermit-provider-ui-style';
  style.textContent = `
.chat-external .run-model, .chat-external .run-perm { display: none !important; }
.provider-approval { margin: 8px 0; padding: 8px 10px; border: 1px solid var(--border-strong); border-radius: var(--radius-md); background: var(--card); font-size: var(--text-xs); display: grid; gap: 6px; }
.provider-approval pre { margin: 0; white-space: pre-wrap; word-break: break-all; font-family: var(--mono); font-size: var(--text-2xs); color: var(--muted-foreground); max-height: 120px; overflow: auto; }
.provider-approval .provider-approval-actions { display: flex; gap: 6px; align-items: center; }
.provider-approval[data-state="answered"], .provider-approval[data-state="expired"] { opacity: .7; }
.provider-notes { margin: 6px 0 0; padding: 0; list-style: none; font-size: var(--text-2xs); color: var(--muted-foreground); }
.provider-confirm { max-width: 520px; border: 1px solid var(--border-strong); border-radius: var(--radius-md); background: var(--card); color: var(--foreground); padding: 14px 16px; }
.provider-confirm::backdrop { background: rgb(0 0 0 / .4); }
.provider-confirm dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 10px; font-size: var(--text-xs); margin: 8px 0; }
.provider-confirm dt { color: var(--muted-foreground); }
.provider-confirm dd { margin: 0; word-break: break-all; }
.provider-confirm .provider-confirm-actions { display: flex; gap: 8px; justify-content: flex-end; align-items: center; margin-top: 10px; }
.provider-form { display: grid; gap: 6px; margin-top: 8px; font-size: var(--text-xs); }
.provider-form > label { display: grid; grid-template-columns: 9em 1fr; gap: 8px; align-items: center; }
.provider-form > label > input[type=checkbox] { justify-self: start; }
.provider-caps label { display: inline-flex; gap: 4px; align-items: center; }
.provider-form input[type=text], .provider-form input[type=password], .provider-form select, .provider-form textarea { width: 100%; box-sizing: border-box; }
.provider-caps { display: flex; flex-wrap: wrap; gap: 4px 10px; }
.provider-row { display: grid; gap: 2px; padding: 6px 0; border-bottom: 1px solid var(--border); font-size: var(--text-xs); }
.provider-row .provider-row-head { display: flex; gap: 8px; align-items: center; }
.provider-row .provider-row-head strong { flex: 1; }
.provider-chip { font-size: var(--text-2xs); color: var(--muted-foreground); }
.provider-table { display: grid; grid-template-columns: auto auto auto auto; gap: 2px 12px; font-size: var(--text-2xs); color: var(--muted-foreground); }
`;
  document.head.append(style);
}

function node(tag, className = '', text = '') {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text) n.textContent = text;
  return n;
}

// 도구 승인 카드. 답은 한 번만; 시간이 지나면 거절로 끝난다(실행기도 같은 시각에 거절한다).
export function approvalCard(ev, answer) {
  injectStyles();
  const box = node('div', 'provider-approval');
  box.dataset.requestId = ev.requestId;
  box.dataset.state = 'waiting';
  const head = node('strong', '', `도구 요청 · ${ev.tool?.name ?? '도구'}`);
  const detail = node('pre', '', ev.tool?.summary ?? '');
  const actions = node('div', 'provider-approval-actions');
  const allow = node('button', 'ghost', '허용');
  const deny = node('button', 'primary', '거절');
  allow.type = deny.type = 'button';
  const left = node('span', 'provider-chip', '');
  actions.append(deny, allow, left);
  box.append(head, detail, actions);
  const until = Date.now() + (Number(ev.timeoutMs) || 60000);
  const tick = () => { left.textContent = `답이 없으면 ${Math.max(0, Math.ceil((until - Date.now()) / 1000))}초 뒤 거절`; };
  tick();
  const timer = setInterval(() => { if (!box.isConnected || Date.now() > until) { clearInterval(timer); if (box.dataset.state === 'waiting') expire(box); } else tick(); }, 1000);
  const finish = allowed => {
    if (box.dataset.state !== 'waiting') return;
    clearInterval(timer);
    box.dataset.state = 'answered';
    allow.disabled = deny.disabled = true;
    left.textContent = allowed ? '허용함' : '거절함';
    Promise.resolve(answer(allowed)).then(ok => { if (ok === false) left.textContent = '이미 끝난 요청입니다(거절로 처리됨).'; }).catch(() => {});
  };
  allow.onclick = () => finish(true);
  deny.onclick = () => finish(false);
  return box;
}
export function expire(box) {
  if (!box || box.dataset.state !== 'waiting') return;
  box.dataset.state = 'expired';
  for (const b of box.querySelectorAll('button')) b.disabled = true;
  const left = box.querySelector('.provider-chip');
  if (left) left.textContent = '시간이 지나 거절됨';
}

// 처음 보낼 때 확인(설계 §4.3): 대상·보낼 범위를 보이고 '다시 묻지 않음'을 고를 수 있다. → {ok, skip}
export function confirmFirstSend(info) {
  injectStyles();
  return new Promise(resolve => {
    const dialog = node('dialog', 'provider-confirm');
    dialog.append(node('strong', '', `${info.label ?? info.provider}에 처음 보냅니다`));
    const list = node('dl');
    const add = (k, v) => { if (v) list.append(node('dt', '', k), node('dd', '', v)); };
    add('종류', info.kind === 'api' ? '외부 API (openai-compatible)' : '외부 CLI');
    add('대상', info.endpoint ?? info.target);
    add('보내는 것', info.sends);
    add('기록', '보낸 요청마다 시각·대상·바이트 수만 runs/outbound.jsonl에 남깁니다(내용 없음).');
    dialog.append(list);
    const skipLabel = node('label', 'provider-chip');
    const skip = node('input');
    skip.type = 'checkbox';
    skipLabel.append(skip, document.createTextNode(' 이 공급자는 다시 묻지 않음'));
    const actions = node('div', 'provider-confirm-actions');
    const cancel = node('button', 'ghost', '보내지 않음');
    const ok = node('button', 'primary', '보내기');
    cancel.type = ok.type = 'button';
    actions.append(skipLabel, cancel, ok);
    dialog.append(actions);
    const done = value => { dialog.close(); dialog.remove(); resolve(value); };
    cancel.onclick = () => done({ ok: false, skip: false });
    ok.onclick = () => done({ ok: true, skip: skip.checked });
    dialog.addEventListener('cancel', event => { event.preventDefault(); done({ ok: false, skip: false }); });
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}

// 새 탭 메뉴: 등록한 외부 공급자마다 '이름 (채팅 UI · 외부)' 항목.
export function fillProviderMenu(group, open) {
  const external = catalog.filter(p => p.kind === 'api' || p.kind === 'cli');
  group.replaceChildren(...external.map(p => {
    const button = node('button');
    button.type = 'button';
    button.dataset.provider = p.name;
    button.dataset.search = `${p.name} ${p.label} chat 채팅 외부 공급자 ${p.kind}`;
    const mark = node('span', 'agent-mark');
    mark.dataset.icon = 'sparkles';
    mark.setAttribute('aria-hidden', 'true');
    button.append(mark, node('span', '', `${p.label} (채팅 UI · 외부 ${p.kind === 'api' ? 'API' : 'CLI'})`));
    button.onclick = () => open(p.name);
    return button;
  }));
  group.hidden = !external.length;
}

// 설정의 '외부 공급자' 카드. card(title, ...children)는 설정 화면의 카드 도우미다.
export function buildProviderCard(card) {
  injectStyles();
  const status = node('p', 'settings-hub-muted', '확인 중…');
  // 외부 공급자 전체 스위치(control.json providers, 기본 꺼짐). 꺼져 있으면 외부 공급자 채팅·점검을 거절한다.
  const allow = node('input');
  allow.type = 'checkbox';
  allow.setAttribute('aria-label', '외부 공급자 허용');
  allow.onchange = async () => { await window.hermitStatusControl?.setItem?.('providers', allow.checked); await refresh(); };
  const allowRow = node('label', 'provider-approval-actions');
  allowRow.append(allow, document.createTextNode(' 외부 공급자 허용 (기본 꺼짐 · HERMIT_PROVIDER_ADAPTER=0이면 늘 꺼짐)'));
  const list = node('div');
  const usage = node('div');
  const outbound = node('div');
  const form = buildForm(() => refresh());
  const body = node('div');
  body.append(status, allowRow, list, form, node('strong', 'provider-chip', '최근 30일 사용량(공급자별)'), usage, node('strong', 'provider-chip', '최근 바깥 전송(내용 없이 대상·크기만)'), outbound);
  const box = card('외부 공급자 (채팅)', body);
  box.id = 'settings-providers';
  box.dataset.searchKeywords = '외부 공급자 provider api openai 로컬 모델 ollama 키 사용량 비용';
  async function refresh() {
    let data;
    try { data = await api.providerList(); } catch (error) { status.textContent = '조회 실패: ' + error.message; return; }
    window.hermitProvidersLast = data;
    allow.checked = data.allowed;
    status.textContent = `등록은 이 화면에서만 합니다. 채팅·CLI·MCP는 이름으로 고르기만 합니다. 키 암호화(safeStorage): ${data.secure ? '사용 가능' : '이 PC에서 사용 불가 — 키를 저장하지 않습니다'}.`;
    list.replaceChildren(...(data.providers.length ? data.providers.map(p => providerRow(p, refresh)) : [node('p', 'settings-hub-empty', '등록한 외부 공급자가 없습니다.')]));
    usage.replaceChildren(table(['공급자', '턴', '토큰(입력/출력)', '비용'], data.usage.map(u => [u.provider, String(u.turns), `${u.inputTokens} / ${u.outputTokens}`,
      u.costUsd || !u.costPartial ? `${money(u.costUsd)}${u.estimated ? ' (어림)' : ''}${u.costPartial ? ' + 모름' : ''}` : '모름(토큰만)'])));
    outbound.replaceChildren(table(['시각', '공급자', '대상', '바이트'], data.outbound.slice().reverse().map(o => [o.at.replace('T', ' ').slice(5, 19), o.provider, o.target, String(o.bytes)])));
    await refreshProviderCatalog();
  }
  refresh();
  box.refresh = refresh;
  return box;
}

const money = usd => usd > 0 && usd < 0.0001 ? '< $0.0001' : `$${usd.toFixed(4)}`;

function table(head, rows) {
  if (!rows.length) return node('p', 'settings-hub-empty', '기록 없음');
  const grid = node('div', 'provider-table');
  for (const h of head) grid.append(node('strong', '', h));
  for (const r of rows) for (const c of r) grid.append(node('span', '', c));
  return grid;
}

function providerRow(p, refresh) {
  const row = node('div', 'provider-row');
  row.dataset.provider = p.name;
  const head = node('div', 'provider-row-head');
  const check = node('button', 'ghost', '호환성 점검');
  const remove = node('button', 'ghost', '삭제');
  check.type = remove.type = 'button';
  head.append(node('strong', '', `${p.label} · ${p.name}`), node('span', 'provider-chip', p.kind === 'api' ? `API · ${p.model}` : 'CLI'), check, remove);
  const caps = Object.entries(p.capabilities).filter(([, on]) => on).map(([k]) => CAP_LABELS[k] ?? k).join(' · ');
  row.append(head, node('span', 'provider-chip', `대상: ${p.endpoint ?? p.target}${p.hasSecret ? ' · 키 저장됨(암호화)' : ''}${p.skipConfirm ? ' · 확인 안 물음' : ''}`), node('span', 'provider-chip', '기능: ' + (caps || '없음')));
  for (const s of p.suggestions ?? []) row.append(node('span', 'provider-chip', '제안: ' + s));
  const result = node('div', 'provider-chip', p.last ? `마지막 점검: ${p.last.ok ? '통과' : '문제'} · ${p.last.message}` : '');
  row.append(result);
  check.onclick = async () => {
    // 실제 요청 한 건이 나간다: 버튼 문구로 알리고 두 번 누르게 한다.
    if (check.dataset.armed !== '1') { check.dataset.armed = '1'; check.textContent = '실제 요청 1건 보내기(비용 가능)'; setTimeout(() => { check.dataset.armed = ''; check.textContent = '호환성 점검'; }, 5000); return; }
    check.dataset.armed = ''; check.disabled = true; check.textContent = '점검 중…';
    try {
      const res = await api.providerCheck(p.name);
      window.hermitProviderCheckLast = res;
      result.replaceChildren(...res.items.map(i => node('div', '', `${i.ok ? '✓' : '✗'} ${i.text}`)));
    } catch (error) { result.textContent = '점검 실패: ' + error.message; }
    finally { check.disabled = false; check.textContent = '호환성 점검'; }
  };
  remove.onclick = async () => {
    if (remove.dataset.armed !== '1') { remove.dataset.armed = '1'; remove.textContent = '삭제 확인'; setTimeout(() => { remove.dataset.armed = ''; remove.textContent = '삭제'; }, 4000); return; }
    await api.providerRemove(p.name);
    await refresh();
  };
  return row;
}

function buildForm(onSaved) {
  const details = node('details');
  details.append(node('summary', '', '공급자 추가·바꾸기(같은 이름이면 바꿈)'));
  const form = node('div', 'provider-form');
  const field = (label, input) => { const l = node('label'); l.append(node('span', '', label), input); form.append(l); return input; };
  const kind = field('종류', node('select'));
  kind.name = 'provider-kind';
  for (const [v, t] of [['api', '외부 API (openai-compatible)'], ['cli', '외부 CLI (hermit-ndjson-v1)']]) { const o = node('option', '', t); o.value = v; kind.append(o); }
  const text = (label, name, placeholder = '') => { const i = node('input'); i.type = 'text'; i.name = name; i.placeholder = placeholder; field(label, i); return i; };
  const name = text('이름', 'provider-name', '예: local-llm (영문 소문자·숫자·-)');
  const label = text('표시 이름', 'provider-label', '예: 로컬 LLM');
  const endpoint = text('엔드포인트', 'provider-endpoint', 'https://… 또는 http://127.0.0.1:11434/v1');
  const model = text('모델', 'provider-model', '예: llama3.1');
  const key = node('input');
  key.type = 'password'; key.name = 'provider-key'; key.placeholder = '비우면 그대로 · 지우려면 "-" 입력'; key.autocomplete = 'off';
  field('API 키', key);
  const command = text('실행 파일', 'provider-command', 'C:\\…\\agent.exe (절대 경로, .exe)');
  const pick = node('button', 'ghost', '찾기…');
  pick.type = 'button';
  pick.onclick = async () => { const file = await api.providerPickCommand?.(); if (file) command.value = file; };
  command.parentElement.append(pick);
  const args = node('textarea');
  args.name = 'provider-args'; args.rows = 2; args.placeholder = '한 줄에 인수 하나. 자리 표시자: {prompt-file} {session}';
  field('인수', args);
  const caps = node('div', 'provider-caps');
  const capBoxes = {};
  for (const k of ['cancel', 'usage', 'approval', 'tools', 'resume', 'reconnect', 'images']) {
    const l = node('label', 'provider-chip');
    const c = node('input'); c.type = 'checkbox'; c.name = 'cap-' + k;
    capBoxes[k] = c;
    l.append(c, document.createTextNode(' ' + CAP_LABELS[k]));
    caps.append(l);
  }
  field('기능 선언', caps);
  const skip = node('input'); skip.type = 'checkbox'; skip.name = 'provider-skip-confirm';
  field('처음 전송 확인 생략', skip);
  const save = node('button', 'primary', '저장');
  save.type = 'button';
  const message = node('span', 'provider-chip', '');
  const actions = node('div', 'provider-approval-actions');
  actions.append(save, message);
  form.append(actions);
  const sync = () => {
    const api_ = kind.value === 'api';
    for (const i of [endpoint, model, key]) i.closest('label').hidden = !api_;
    for (const i of [command, args]) i.closest('label').hidden = api_;
    // API는 resume 없음·cancel·usage 항상(설계 표). CLI는 선언대로.
    for (const k of ['resume', 'cancel', 'usage']) capBoxes[k].closest('label').hidden = api_;
  };
  kind.onchange = sync;
  sync();
  save.onclick = async () => {
    const spec = { kind: kind.value, name: name.value.trim(), label: label.value.trim(), skipConfirm: skip.checked,
      capabilities: Object.fromEntries(Object.entries(capBoxes).map(([k, c]) => [k, c.checked])) };
    if (spec.kind === 'api') Object.assign(spec, { format: 'openai-compatible', endpoint: endpoint.value.trim(), model: model.value.trim() });
    else Object.assign(spec, { command: command.value.trim(), args: args.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean) });
    const secret = spec.kind === 'api' ? (key.value === '-' ? '' : key.value || undefined) : undefined;
    const res = await api.providerSave(spec, secret);
    window.hermitProviderSaveLast = res;
    if (res?.error) { message.textContent = res.error; return; }
    key.value = '';
    message.textContent = `저장함: ${res.name}${res.hasSecret ? ' · 키 암호화 저장' : ''}`;
    await onSaved();
  };
  details.append(form);
  return details;
}

// 새 탭 메뉴(index.html #new-tab-menu)의 에이전트 묶음 바로 뒤에 외부 공급자 묶음을 붙인다(renderer/workspace의 검색 필터가 그대로 다룬다).
function mountMenu() {
  const menu = document.getElementById('new-tab-menu');
  const agents = document.getElementById('agent-launch-menu');
  if (!menu || !agents || document.getElementById('provider-chat-menu')) return;
  const group = node('div', 'tab-menu-group');
  group.id = 'provider-chat-menu';
  group.setAttribute('aria-label', '외부 공급자 채팅');
  group.hidden = true;
  agents.after(group);
  const open = name => {
    try { menu.hidePopover(); } catch {}
    const pane = typeof currentPane === 'function' ? currentPane() : null;
    window.openAgentChatTab?.({ provider: name, cwd: pane?.promptDirectory || pane?.cwd, ...(typeof workAreaFor === 'function' ? { area: workAreaFor() } : {}) });
  };
  const fill = () => fillProviderMenu(group, open);
  document.addEventListener('hermit-providers-changed', fill);
  menu.addEventListener('toggle', event => { if (event.newState === 'open') refreshProviderCatalog(); });
  fill();
}

refreshProviderCatalog();
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountMenu, { once: true }); else mountMenu();
window.hermitProviderUi = { refreshProviderCatalog, describeProvider, providerCatalog };
