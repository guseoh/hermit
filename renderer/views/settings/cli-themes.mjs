import { el, card, segmented } from './controls.mjs';
import { activeKey, activateColors, compileColors, parseCliPreset } from '../../core/cli-colors.mjs';
import { buildCliPresets } from './cli-presets.mjs';

const providers = [['claude', 'Claude Code'], ['codex', 'Codex'], ['agy', 'Antigravity CLI']];
const hints = {
  claude: '다크 테마 기반 · 메시지, 구분선, 모드, Diff 색을 바꿉니다.',
  codex: '코드 블록과 Diff의 구문 강조에 적용됩니다. Diff 배경은 Codex가 정하므로 아래 코드 배경 예시와 다를 수 있습니다.',
  agy: 'CLI 1.6.1 이상 · Tokyo Night 기반 · 메시지, 구분선, Diff, 코드 색을 바꿉니다.'
};

function paintPreview(preview, provider, colors) {
  preview.replaceChildren();
  preview.style.backgroundColor = colors.background || '#101827';
  preview.style.color = colors.foreground || colors.text || colors.fg;
  const add = (text, fg, bg) => {
    const span = el('span', '', text);
    if (fg) span.style.color = fg;
    if (bg) span.style.backgroundColor = bg;
    preview.append(span);
  };
  if (provider !== 'codex') {
    add('❯ ', colors.accent || colors.claude);
    add(' 테스트를 실행해 줘 ', colors.userFg, colors.userMessageBackground);
    add('  12s\n', colors.inactive || colors.dimFg);
    add('────────────────────────────────\n', colors.subtle || colors.border);
    add('✓ ', colors.agentFg || colors.claude);
    add('테스트 완료  ');
    if (provider === 'claude') {
      add('계획  ', colors.planMode);
      add('승인  ', colors.permission);
    }
    add(' − 1 ', null, colors.diffRemoved || colors.removeBg);
    add(' + 2 ', null, colors.diffAdded || colors.addBg);
  }
  if (provider !== 'claude') {
    add(provider === 'agy' ? '\nconst ' : 'const ', colors.keyword);
    add('total: ');
    add('number', colors.type);
    add(' = ');
    add('count', colors.func);
    add('(');
    add('"ok"', colors.string);
    add(') + ');
    add('2', colors.number);
    add('  // 합계', colors.comment);
  }
}

async function loadEditor(provider, host) {
  const status = el('p', 'settings-hub-muted', '테마를 읽는 중…');
  status.setAttribute('role', 'status');
  host.append(status);
  try {
    const data = await api.readCliTheme(provider);
    const defaults = Object.fromEntries(Object.entries(data.fields).map(([key, field]) => [key, field[1]]));
    let saved = data.colors;
    let fields = { ...(saved || defaults) };
    const keys = Object.keys(defaults);
    const editors = el('div', 'cli-color-rules');
    const makeEditor = (title, example) => {
      const label = el('label', '', title);
      const input = el('textarea', 'settings-hub-text');
      input.spellcheck = false;
      input.rows = 3;
      input.maxLength = 8192;
      input.placeholder = example;
      input.oninput = update;
      label.append(input);
      editors.append(label);
      return input;
    };
    const tokens = makeEditor('색상 토큰', '$accent = #67e8f9\n$muted = #94a3b8');
    const mapping = makeEditor('ANSI 매핑 · 0–255 또는 RGB', '4 = $accent\n#808080 = #94a3b8');
    const draft = () => ({ format: 'hermit-cli-theme', version: 1, provider, name: 'Hermit Studio',
      fields, tokens: tokens.value, mapping: mapping.value });
    try {
      const local = parseCliPreset(JSON.parse(localStorage.getItem(activeKey(provider))), provider, keys);
      tokens.value = local.tokens;
      mapping.value = local.mapping;
      const resolved = compileColors(local.tokens, local.mapping, local.fields).colors;
      for (const key of keys) if (resolved[key] === saved?.[key]) fields[key] = local.fields[key];
    } catch { /* 처음 열거나 저장된 연결이 없으면 CLI 파일을 사용한다. */ }
    const grid = el('div', 'scheme-colors');
    const preview = el('pre', 'cli-theme-preview');
    preview.setAttribute('aria-label', 'CLI 색상 예시');
    const actions = el('div', 'actions');
    const reset = el('button', 'ghost', '기본색으로');
    const save = el('button', 'primary', '테마 저장');
    reset.type = save.type = 'button';
    actions.append(reset, save);
    const themeName = provider === 'codex' ? 'hermit-studio' : 'Hermit Studio';
    const instruction = `CLI에서 /theme → ${themeName}를 선택하세요.`;
    const hint = '저장 후 ' + instruction;
    const pickers = new Map();
    function update() {
      try {
        const { colors, rules } = compileColors(tokens.value, mapping.value, fields);
        const mapped = value => rules.get(value.toLowerCase()) || value;
        for (const key of keys) pickers.get(key).value = colors[key];
        paintPreview(preview, provider, Object.fromEntries(keys.map(k => [k, mapped(colors[k])])));
        if (rules.size) preview.append('\n');
        for (const [source, target] of rules) {
          const sample = el('span', '', source + ' → ' + target + '  ');
          sample.style.color = target;
          preview.append(sample);
        }
        save.disabled = false;
        status.textContent = hint;
      } catch (error) {
        save.disabled = true;
        status.textContent = error.message;
      }
    }
    function renderFields() {
      grid.replaceChildren();
      for (const [key, [label]] of Object.entries(data.fields)) {
        const wrap = el('div', 'scheme-swatch-item');
        const picker = el('input');
        picker.type = 'color';
        const hex = el('input', 'scheme-hex-input');
        hex.maxLength = 33;
        hex.spellcheck = false;
        hex.setAttribute('aria-label', label + ' HEX 또는 토큰');
        hex.value = fields[key];
        pickers.set(key, picker);
        const title = el('label', 'scheme-color');
        title.append(picker, el('span', '', label));
        wrap.append(title, hex);
        grid.append(wrap);
        picker.oninput = () => {
          hex.value = fields[key] = picker.value;
          hex.removeAttribute('aria-invalid');
          update();
        };
        hex.oninput = () => {
          fields[key] = hex.value.trim();
          update();
        };
      }
      update();
    }
    const presets = buildCliPresets(provider, keys, draft, preset => {
      fields = { ...preset.fields };
      tokens.value = preset.tokens;
      mapping.value = preset.mapping;
      renderFields();
    }, status);
    reset.onclick = () => {
      fields = { ...defaults };
      tokens.value = mapping.value = '';
      renderFields();
    };
    save.onclick = async () => {
      save.disabled = reset.disabled = true;
      host.inert = true;
      try {
        const preset = parseCliPreset(draft(), provider, keys);
        const { colors } = compileColors(preset.tokens, preset.mapping, preset.fields);
        if (!await confirmAction({
          title: 'CLI 테마 파일을 변경할까요?', target: data.file,
          result: '이 CLI의 테마에 적용합니다. 기존 색으로 되돌리려면 변경 전에 원본 파일을 복사해 두세요.',
          confirmLabel: '테마 적용'
        })) return;
        saved = await api.saveCliTheme(provider, colors, saved);
        activateColors(provider, preset);
        status.textContent = '저장했습니다. 매핑은 새 출력부터 적용됩니다. ' + instruction;
      } catch (error) {
        status.textContent = error.message;
      } finally {
        host.inert = false;
        save.disabled = reset.disabled = false;
      }
    };
    renderFields();
    host.replaceChildren(presets, el('p', 'settings-hub-muted', hints[provider]), preview, grid,
      editors, el('p', 'settings-hub-muted', '한 줄에 한 규칙을 입력하세요. HEX 대신 $토큰을 쓸 수 있습니다. ANSI 매핑은 Hermit에서 전경과 배경 모두에 적용됩니다.'),
      el('p', 'settings-hub-muted', data.file), actions, status);
  } catch (error) {
    status.textContent = error.message;
  }
}

export function buildCliThemeCard() {
  const editors = new Map();
  const body = el('div', 'cli-theme-body');
  function show(provider) {
    if (!editors.has(provider)) {
      const host = el('div');
      editors.set(provider, host);
      loadEditor(provider, host);
    }
    body.replaceChildren(editors.get(provider));
  }
  const box = card('CLI 내부 TUI 테마', body);
  box.firstChild.append(segmented('CLI 테마', providers, 'claude', show));
  show('claude');
  return box;
}
