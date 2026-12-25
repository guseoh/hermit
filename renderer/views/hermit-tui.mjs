import { el, card, row, select, segmented } from './settings/controls.mjs';

const agents = [['claude','Claude Code'], ['codex','Codex'], ['agy','Antigravity']];
const choices = {
  messages: ['메시지', [['line','프롬프트'], ['box','박스'], ['rail','세로선']]],
  input: ['입력창', [['line','구분선'], ['box','직각'], ['round','둥근 상자']]],
  tools: ['도구 실행', [['summary','요약'], ['list','목록'], ['tree','트리']]],
  loading: ['로딩 표시', [['spin','회전'], ['pulse','점멸'], ['bar','진행 막대'], ['off','텍스트만']]],
  welcome: ['시작 화면', [['banner','배너'], ['compact','간단히'], ['cards','시작 카드']]]
};
const key = provider => 'hermit-native-tui-v1-' + provider;
const defaults = { messages:'line', input:'line', tools:'tree', loading:'spin', welcome:'banner',
  accent:'#69cabb', banner:'╭─ HERMIT ─╮\n╰─  >_   ──╯', placeholder:'명령이나 질문을 입력하세요' };

export function normalizeTui(value) {
  const next = { ...defaults };
  for (const [name, [, options]] of Object.entries(choices)) {
    if (options.some(([id]) => id === value?.[name])) next[name] = value[name];
  }
  if (typeof value?.accent === 'string' && /^#[\da-f]{6}$/i.test(value.accent)) next.accent = value.accent;
  for (const [name, limit] of [['banner', 600], ['placeholder', 100]]) {
    if (typeof value?.[name] === 'string') next[name] = value[name].slice(0,limit);
  }
  return next;
}
function read(provider) {
  try { return normalizeTui(JSON.parse(localStorage.getItem(key(provider)))); }
  catch { return normalizeTui(); }
}
function apply(host, cfg) {
  host.classList.add('hermit-tui');
  for (const name of Object.keys(choices)) host.dataset[name] = cfg[name];
  host.style.setProperty('--tui-accent', cfg.accent);
  host.querySelector('.tui-banner').textContent = cfg.banner;
}

export function mountHermitTui({ host, emptyState, footer, textarea, provider, providerLabel }) {
  const banner = el('pre','tui-banner');
  emptyState.prepend(banner);
  const bar = el('div','tui-toolbar');
  const label = el('span','', providerLabel);
  const busy = el('span','tui-loader','실행 중');
  busy.setAttribute('role','status');
  busy.hidden = true;
  const edit = el('button','ghost','TUI 꾸미기');
  edit.type = 'button';
  edit.onclick = () => {
    openAppSettings();
    window.hermitSettingsHub.selectPage('cli-tui');
    document.dispatchEvent(new CustomEvent('hermit-tui-edit', { detail:provider }));
  };
  bar.append(label, busy, edit);
  footer.prepend(bar);
  function sync() {
    const cfg = read(provider);
    const changedTools = cfg.tools !== host.dataset.tools;
    apply(host, cfg);
    textarea.placeholder = cfg.placeholder;
    if (!changedTools) return;
    for (const block of host.querySelectorAll('.chat-work-block')) {
      block.open = cfg.tools !== 'summary' || block.dataset.state === 'failed';
    }
  }
  const changed = event => { if (event.detail === provider) sync(); };
  document.addEventListener('hermit-tui-change', changed);
  sync();
  return {
    // wait: 답을 기다리는 상태의 이름. 그동안은 '실행 중'이라고 하지 않는다.
    setBusy(on, wait = '') {
      busy.hidden = !on && !wait;
      busy.textContent = wait || '실행 중';
      busy.toggleAttribute('data-wait', !!wait);
    },
    destroy() {
      document.removeEventListener('hermit-tui-change', changed);
      banner.remove();
      bar.remove();
      host.classList.remove('hermit-tui');
      host.style.removeProperty('--tui-accent');
      for (const name of Object.keys(choices)) delete host.dataset[name];
    }
  };
}

export function buildTuiCard() {
  const preview = el('div','tui-sample');
  const title = el('strong');
  const message = el('div','chat-user-band','테스트 결과를 알려줘');
  const answer = el('div','chat-assistant-body','테스트 12개가 통과했습니다.');
  const tools = el('div','chat-work-block');
  const input = el('div','tui-sample-input');
  preview.append(el('pre','tui-banner'), title, message, tools, answer, el('span','tui-loader','실행 중'), input);
  const fields = el('div','tui-fields');
  const reset = el('button','ghost','기본값 복원');
  reset.type = 'button';
  const group = segmented('Hermit TUI 에이전트', agents, 'claude', render);
  const box = card('Hermit 자체 TUI', el('p','settings-hub-muted','새 탭 → Hermit TUI에서 열 수 있습니다. 변경 사항은 열려 있는 같은 에이전트의 TUI에도 적용됩니다.'), preview, fields);
  box.firstChild.append(group, reset);
  function render(provider) {
    group.sync(provider);
    const cfg = read(provider);
    const label = agents.find(([id]) => id === provider)[1];
    function paint() {
      apply(preview, cfg);
      title.textContent = cfg.welcome === 'cards' ? label + ' · 새 작업 시작' : label;
      tools.textContent = cfg.tools === 'summary' ? '▸ 도구 2개 완료' : '✓  Read   package.json\n✓  Run    npm test';
      input.textContent = '❯ ' + cfg.placeholder;
    }
    function save(name, value) {
      cfg[name] = value;
      localStorage.setItem(key(provider), JSON.stringify(cfg));
      paint();
      document.dispatchEvent(new CustomEvent('hermit-tui-change', { detail:provider }));
    }
    fields.replaceChildren();
    for (const [name, [text, options]] of Object.entries(choices)) {
      fields.append(row(text, '', select(options, cfg[name], v => save(name,v), text)));
    }
    for (const [name, text, limit] of [['accent','강조색',7],['placeholder','입력 안내',100],['banner','시작 배너',600]]) {
      const control = el(name === 'banner' ? 'textarea' : 'input','settings-hub-text');
      if (name === 'accent') control.type = 'color';
      if (name === 'banner') control.rows = 3;
      control.maxLength = limit;
      control.value = cfg[name];
      control.oninput = () => save(name, control.value);
      fields.append(row(text, name === 'banner' ? '시작 화면에서 배너를 선택하면 보입니다.' : '', control));
    }
    reset.onclick = () => {
      localStorage.removeItem(key(provider));
      render(provider);
      document.dispatchEvent(new CustomEvent('hermit-tui-change', { detail:provider }));
    };
    paint();
  }
  document.addEventListener('hermit-tui-edit', event => {
    render(event.detail);
    box.scrollIntoView({ block:'start' });
  });
  render('claude');
  return box;
}
