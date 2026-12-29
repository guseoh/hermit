// 설정 허브: 터미널 · 셸 & 에이전트 프로필 · 단축키 & 상태바 · 알림 & 업데이트 탭(renderer/views/settings/terminal-tab.mjs).
import { schemes } from '../../core/terminal-schemes.mjs';
import { buildProviderCard } from '../provider-ui.mjs';
import { el, section, card, onPage, advanced, row, segmented, toggle, numberInput, select } from './controls.mjs';

const config = () => window.hermitTerminalConfig.get();
const update = patch => window.hermitTerminalConfig.update(patch);

function formatUpdateCheckTime(atMs) {
  if (!Number.isFinite(atMs) || atMs <= 0) return '아직 확인하지 않음';
  const at = new Date(atMs);
  const now = new Date();
  const sameDay = at.toDateString() === now.toDateString();
  const time = at.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return '오늘 ' + time;
  return at.toLocaleDateString('ko-KR', { year: 'numeric', month: 'numeric', day: 'numeric' }) + ' ' + time;
}

function previewUpdateNotes(text) {
  if (typeof text !== 'string' || !text.trim()) return { preview: '', truncated: false };
  const lines = text.split('\n');
  let truncated = false;
  let sliced = text;
  if (lines.length > 4) {
    sliced = lines.slice(0, 4).join('\n');
    truncated = true;
  }
  if (sliced.length > 240) {
    sliced = sliced.slice(0, 239).trimEnd() + '…';
    truncated = true;
  } else if (truncated && !sliced.endsWith('…')) {
    sliced = sliced.trimEnd() + '…';
  }
  return { preview: sliced, truncated };
}

function buildNotificationsExtra() {
  const box = el('div', 'settings-hub-card update-status-card');
  box.id = 'settings-update-card';
  const head = el('div', 'settings-hub-card-head');
  head.append(el('strong', '', '앱 업데이트 상태'));
  const actions = el('div', 'update-status-actions');
  const checkBtn = el('button', 'ghost update-check-btn', '지금 확인');
  checkBtn.type = 'button';
  actions.append(checkBtn);
  head.append(actions);

  const metaList = el('div', 'update-meta-list');
  const versionRow = el('div', 'update-meta-row');
  const versionValue = el('span', 'update-meta-value');
  versionRow.append(el('span', 'update-meta-label', '현재 버전'), versionValue);

  const checkedRow = el('div', 'update-meta-row');
  const checkedValue = el('span', 'update-meta-value', '아직 확인하지 않음');
  checkedRow.append(el('span', 'update-meta-label', '마지막 확인'), checkedValue);

  const pendingRow = el('div', 'update-meta-row');
  pendingRow.hidden = true;
  const pendingValue = el('span', 'update-meta-value');
  pendingRow.append(el('span', 'update-meta-label', '새 버전'), pendingValue);

  metaList.append(versionRow, checkedRow, pendingRow);

  const statusEl = el('p', 'update-status-message', '확인 중…');
  statusEl.setAttribute('role', 'status');

  const notesBox = el('div', 'update-notes-box');
  notesBox.hidden = true;
  const notesHead = el('div', 'update-notes-head');
  const notesTitle = el('span', '', '패치 내역');
  notesHead.append(notesTitle);
  const notesBody = el('div', 'update-notes-body');
  const notesToggle = el('button', 'ghost update-notes-toggle', '전체 보기');
  notesToggle.type = 'button';
  notesToggle.hidden = true;
  notesBox.append(notesHead, notesBody, notesToggle);

  box.append(head, metaList, statusEl, notesBox);

  let latestInfo = null;
  let notesExpanded = false;
  let checking = false;

  function renderNotes(version, rawNotes) {
    const text = typeof rawNotes === 'string' ? rawNotes.trim() : '';
    if (!text) {
      notesBox.hidden = true;
      notesBody.textContent = '';
      notesToggle.hidden = true;
      return;
    }
    notesBox.hidden = false;
    notesTitle.textContent = version ? `v${version} 패치 내역` : '패치 내역';
    const { preview, truncated } = previewUpdateNotes(text);
    if (!truncated) {
      notesBody.textContent = text;
      notesToggle.hidden = true;
    } else {
      notesBody.textContent = notesExpanded ? text : preview;
      notesToggle.hidden = false;
      notesToggle.textContent = notesExpanded ? '접기' : '전체 보기';
      notesToggle.setAttribute('aria-expanded', String(notesExpanded));
    }
  }

  function render(info) {
    latestInfo = info;
    if (!info) {
      versionValue.textContent = '알 수 없음';
      checkedValue.textContent = '아직 확인하지 않음';
      pendingRow.hidden = true;
      statusEl.textContent = '업데이트 상태를 확인할 수 없습니다.';
      statusEl.dataset.state = 'error';
      checkBtn.disabled = true;
      notesBox.hidden = true;
      return;
    }

    versionValue.replaceChildren();
    versionValue.append(el('span', 'settings-hub-mono', info.currentVersion ? 'v' + info.currentVersion : '알 수 없음'));
    if (!info.packaged) {
      const devBadge = el('span', 'settings-hub-badge', '개발 실행');
      devBadge.dataset.state = 'muted';
      versionValue.append(devBadge);
    }

    checkedValue.textContent = formatUpdateCheckTime(info.lastCheckAt);

    const isBusy = checking || info.checkStatus === 'checking';
    checkBtn.disabled = !info.packaged || isBusy;
    checkBtn.textContent = isBusy ? '확인 중…' : '지금 확인';
    checkBtn.title = !info.packaged ? '개발 실행 모드에서는 업데이트를 확인할 수 없습니다.' : '지금 바로 새 버전을 확인합니다';

    if (info.pendingVersion) {
      pendingRow.hidden = false;
      pendingValue.replaceChildren();
      const verBadge = el('span', 'settings-hub-badge', 'v' + info.pendingVersion);
      verBadge.dataset.state = 'ok';
      const restartBtn = el('button', 'primary', '지금 다시 시작');
      restartBtn.type = 'button';
      restartBtn.onclick = () => {
        api.installUpdate?.().then(started => {
          if (!started) status('설치할 업데이트가 없습니다. 설치한 앱에서만 업데이트를 받습니다.', 'warn');
        }).catch(report);
      };
      pendingValue.append(verBadge, restartBtn);
    } else {
      pendingRow.hidden = true;
      pendingValue.replaceChildren();
    }

    if (info.pendingVersion) {
      statusEl.textContent = `v${info.pendingVersion} 업데이트가 준비되어 있습니다. 앱을 다시 시작하면 설치됩니다.`;
      statusEl.dataset.state = 'ready';
    } else if (!info.packaged) {
      statusEl.textContent = info.checkMessage || '개발 실행 모드입니다. 설치 버전에서 자동 업데이트가 동작합니다.';
      statusEl.dataset.state = 'muted';
    } else if (info.checkStatus === 'error') {
      statusEl.textContent = info.checkMessage || '업데이트를 확인하지 못했습니다.';
      statusEl.dataset.state = 'error';
    } else if (info.checkStatus === 'available' || info.checkStatus === 'checking') {
      statusEl.textContent = info.checkMessage || '업데이트를 확인하는 중…';
      statusEl.dataset.state = 'info';
    } else if (info.checkStatus === 'up-to-date') {
      statusEl.textContent = info.checkMessage || '최신 버전을 사용 중입니다.';
      statusEl.dataset.state = 'info';
    } else {
      statusEl.textContent = '최신 버전을 사용 중입니다.';
      statusEl.dataset.state = 'muted';
    }

    renderNotes(info.pendingVersion, info.pendingNotes);
  }

  notesToggle.onclick = () => {
    notesExpanded = !notesExpanded;
    if (latestInfo) renderNotes(latestInfo.pendingVersion, latestInfo.pendingNotes);
  };

  checkBtn.onclick = async () => {
    if (checking || checkBtn.disabled) return;
    checking = true;
    checkBtn.disabled = true;
    checkBtn.textContent = '확인 중…';
    statusEl.textContent = '업데이트를 확인하는 중…';
    statusEl.dataset.state = 'info';
    try {
      const info = await api.checkForUpdate?.();
      checking = false;
      render(info ?? await api.updateInfo?.());
    } catch (error) {
      checking = false;
      statusEl.textContent = '확인 실패: ' + (error?.message || String(error));
      statusEl.dataset.state = 'error';
      if (latestInfo) checkBtn.disabled = !latestInfo.packaged;
      checkBtn.textContent = '지금 확인';
    }
  };

  api.onUpdateStateChanged?.(info => {
    if (info && info.checkStatus !== 'checking') checking = false;
    render(info);
  });

  async function refresh() {
    notesExpanded = false;
    try {
      const info = await api.updateInfo?.();
      render(info);
    } catch {
      render(null);
    }
  }

  return { element: box, refresh };
}

export function buildTerminalPane() {
  const reset = el('button', 'ghost', '기본값으로');
  reset.type = 'button';
  const pane = section('terminal', '터미널', '열린 모든 터미널에 바로 적용됩니다. 앱 글자 크기와 새 셸의 프로필은 바뀌지 않습니다.', reset);
  const fonts = el('datalist');
  fonts.id = 'terminal-font-list';
  const fontInput = (key, placeholder) => {
    const input = el('input', 'settings-hub-text');
    input.setAttribute('list', fonts.id);
    input.placeholder = placeholder;
    input.spellcheck = false;
    input.dataset.key = key;
    input.onchange = () => update({ [key]: input.value });
    return input;
  };
  const font = fontInput('fontFamily', '기본(MesloLGS Nerd Font, Cascadia Mono…)');
  font.setAttribute('aria-label', '글꼴');
  const fallback = fontInput('fallbackFamily', "기본('D2Coding', 'Sarasa Mono K'…)");
  fallback.setAttribute('aria-label', '한글 폴백 글꼴');
  const sizeWrap = el('span', 'settings-hub-inline');
  const sizeMinus = el('button', 'ghost', '−');
  sizeMinus.type = 'button';
  sizeMinus.setAttribute('aria-label', '글자 크기 줄이기');
  const sizeRange = el('input');
  sizeRange.type = 'range';
  sizeRange.min = '10';
  sizeRange.max = '28';
  sizeRange.step = '1';
  sizeRange.value = '14';
  sizeRange.setAttribute('aria-label', '글자 크기 슬라이더');
  const size = numberInput(14, { min: 10, max: 28, step: 1 }, value => { update({ fontSize: value }); sizeRange.value = String(config().fontSize); }, '글자 크기');
  size.dataset.key = 'fontSize';
  const sizePlus = el('button', 'ghost', '+');
  sizePlus.type = 'button';
  sizePlus.setAttribute('aria-label', '글자 크기 키우기');
  sizeMinus.onclick = () => { window.hermitTerminalConfig.zoomOut(); refresh(); };
  sizePlus.onclick = () => { window.hermitTerminalConfig.zoomIn(); refresh(); };
  sizeRange.oninput = () => { update({ fontSize: Number(sizeRange.value) }); size.value = String(config().fontSize); };
  sizeWrap.append(sizeMinus, sizeRange, size, sizePlus);
  const autoCompactSplit = toggle(false, value => update({ autoCompactSplit: value }), '2분할 이상 시 자동 -1px 축소');
  const lineHeight = numberInput(1, { min: 1, max: 1.8, step: 0.01 }, value => update({ lineHeight: value }), '줄 간격');
  lineHeight.dataset.key = 'lineHeight';
  const letterSpacing = numberInput(0, { min: -1, max: 3, step: 0.5 }, value => update({ letterSpacing: value }), '자간');
  letterSpacing.dataset.key = 'letterSpacing';
  const weight = select([['normal', '보통'], ['300', '300'], ['400', '400'], ['500', '500'], ['600', '600'], ['bold', '굵게']], 'normal', value => update({ fontWeight: value }), '글자 굵기');
  const boldWeight = select([['bold', '굵게'], ['500', '500'], ['600', '600'], ['700', '700'], ['800', '800'], ['normal', '보통']], 'bold', value => update({ fontWeightBold: value }), '굵은 글자 굵기');
  const cursor = segmented('커서 모양', [['block', '블록'], ['bar', '막대'], ['underline', '밑줄']], 'block', value => update({ cursorStyle: value }));
  const blink = toggle(true, value => update({ cursorBlink: value }), '커서 깜빡임');
  const accentCursor = toggle(true, value => update({ accentCursor: value }), '커서를 강조색으로');
  const contrastBoost = toggle(true, value => update({ contrastBoost: value }), '글자 대비 보정');
  const inactive = select([['outline', '테두리'], ['block', '블록'], ['bar', '막대'], ['underline', '밑줄'], ['none', '숨김']], 'outline', value => update({ cursorInactiveStyle: value }), '포커스 없을 때 커서');
  const padding = segmented('안쪽 여백', [['compact', '컴팩트'], ['normal', '기본'], ['relaxed', '여유']], 'normal', value => update({ padding: value }));
  const scrollback = numberInput(20000, { min: 5000, max: 100000, step: 1000 }, value => update({ scrollback: value }), '스크롤백 줄 수');
  scrollback.dataset.key = 'scrollback';
  const directAgent = toggle(true, value => update({ directAgent: value }), '에이전트 직접 실행');
  const fastShell = toggle(false, value => update({ skipPowerShellProfile: value }), 'PowerShell 빠른 시작');
  const scrollbar = segmented('스크롤바', [['thin', '얇게'], ['normal', '보통']], 'thin', value => update({ scrollbar: value }));
  const renderer = el('span', 'settings-hub-badge');
  const webgl = toggle(false, value => { update({ webgl: value }); refresh(); }, 'GPU 가속(WebGL)');
  const webglControl = el('span', 'settings-hub-inline');
  webglControl.append(renderer, webgl);
  const unicode = toggle(true, value => update({ unicode11: value }), 'Unicode 11 글자 폭');
  const inlineImages = toggle(true, value => update({ inlineImages: value }), '인라인 이미지');
  const copyOnSelect = toggle(false, value => update({ copyOnSelect: value }), '선택하면 복사');
  const smartCopy = toggle(true, value => update({ smartCopy: value }), '스마트 Ctrl+C');
  const ctrlV = toggle(true, value => update({ ctrlVPaste: value }), 'Ctrl+V 붙여넣기');
  const pasteAsk = toggle(true, value => update({ multilinePasteAsk: value }), '여러 줄 붙여넣기 확인');
  const rightClick = segmented('오른쪽 단추', [['menu', '메뉴'], ['paste', '바로 붙여넣기']], 'menu', value => update({ rightClick: value }));
  const bell = segmented('벨', [['off', '끔'], ['visual', '화면 깜빡임'], ['notify', 'Windows 알림']], 'visual', value => update({ bell: value }));
  const linkModifier = toggle(true, value => update({ linkModifier: value }), '링크는 Ctrl+클릭으로 열기');
  linkModifier.dataset.key = 'linkModifier';
  const altScroll = toggle(true, value => update({ altScrollArrows: value }), '전체 화면 앱에서 휠을 화살표 키로 보내기');
  const agentWheel = segmented('Claude·Codex 휠 속도', [['hermit', 'Hermit 맞춤'], ['cli', 'CLI 설정 그대로']], 'hermit', value => update({ agentWheel: value }));
  const keepScrollback = toggle(false, value => update({ keepScrollback: value }), '스크롤백 보존');
  const presets = [
    ['Balanced · 권장', 'JetBrains Mono', 14, 1.20],
    ['Windows Native', 'Cascadia Mono', 14, 1.18],
    ['Compact', 'Consolas', 13, 1.12],
    ['Readable', 'JetBrains Mono', 15, 1.30],
    ['Classic', 'D2Coding', 14, 1.20]
  ].map(([name, fontFamily, fontSize, lineHeight]) => ({
    name, patch: { fontFamily, fallbackFamily: 'D2Coding', fontSize, lineHeight }
  }));
  const combination = select([['', '직접 입력'], ...presets.map(p => [p.name, p.name])], '', name => {
    const preset = presets.find(p => p.name === name);
    if (preset) update(preset.patch);
    refresh();
  }, '글꼴 조합');
  combination.options[0].disabled = true;
  const sample = el('div', 'terminal-font-sample');
  const lines = [
    '영문  0123456789  ABCD  0O  1lI  {} [] () =>',
    '혼합  Hermit · 한글 · workspace.js · 53%',
    '폭    |1234567890|', '      |가나다라마|', '      |AB한글1234|',
    '┌────┬─────────┬──────┐', '│ ID │ 작업명  │ 상태 │',
    '├────┼─────────┼──────┤', '│ 01 │ 검증    │ 완료 │', '└────┴─────────┴──────┘',
    '조합  ㅎ → 하 → 한 → 한글    기호  ✓ ◌ ├─ └─'
  ];
  let preview;
  let previewUnicode11 = null;
  function syncSample() {
    const value = config();
    combination.value = presets.find(p => Object.entries(p.patch).every(([k, v]) => value[k] === v))?.name ?? '';
    if (!sample.getClientRects().length) return;
    const options = window.hermitTerminalConfig.options();
    if (!preview) {
      preview = new Terminal({ ...options, cols: 48, rows: lines.length, disableStdin: true, scrollback: 0, allowProposedApi: true });
      preview.open(sample);
      preview.write('\x1b[?25l' + lines.join('\r\n'));
      window.hermitTerminalAddons?.load?.('unicode11').then(Addon => {
        if (!Addon || !preview || previewUnicode11) return;
        previewUnicode11 = new Addon();
        preview.loadAddon(previewUnicode11);
        preview.unicode.activeVersion = config().unicode11 ? '11' : '6';
      }).catch(() => {});
    } else {
      preview.options = options;
      if (previewUnicode11) preview.unicode.activeVersion = value.unicode11 ? '11' : '6';
    }
  }
  window.hermitTerminalConfig.onChange(syncSample);
  pane.append(fonts,
    card('글꼴',
      row('글꼴 조합', '설치 및 실제 적용 여부는 미리보기에서 확인 필요', combination),
      row('글꼴', '고정폭 글꼴 이름. 비우면 기본 글꼴.', font),
      row('한글 폴백', '영문 글꼴에 없는 한글을 그릴 글꼴. 고정폭 한글 글꼴(D2Coding 등)이 좋습니다.', fallback),
      row('크기', '상태바 Aa 칩, Ctrl+=·Ctrl+-·Ctrl+0, Ctrl+휠, 패인 개별(Ctrl+Alt+-/=)로도 바꿉니다.', sizeWrap),
      row('분할 시 자동 글자 축소', '2개 이상 패인을 분할하면 자동으로 -1px 축소해 줄바꿈을 줄입니다.', autoCompactSplit),
      row('줄 간격', '1.0~1.8', lineHeight),
      row('자간', '-1~3px', letterSpacing),
      row('굵기', '보통 글자와 굵은 글자', (() => { const wrap = el('span', 'settings-hub-inline'); wrap.append(weight, boldWeight); return wrap; })())),
    card('한글 정렬 미리보기', sample),
    onPage('input', card('커서와 화면',
      row('커서 모양', '', cursor),
      row('커서 깜빡임', 'DOM 화면에서는 10번 깜빡인 뒤 멈추고 입력하면 다시 시작합니다.', blink),
      row('커서를 강조색으로', '꾸미기 색 세트의 강조색을 커서에 씁니다. 커서 색을 직접 바꿨으면 그 색이 먼저입니다.', accentCursor),
      row('글자 대비 보정', '흐린 글자를 바탕 위에서 읽히게(4.5:1) 밝기만 끌어올립니다. 끄면 스킴 색 그대로입니다.', contrastBoost),
      row('안쪽 여백', '', padding),
      row('스크롤백', '터미널이 기억하는 줄 수(5,000~100,000)', scrollback),
      row('PowerShell 빠른 시작', '새 PowerShell 셸에서 프로필을 건너뜁니다. 프로필에 등록한 별칭과 모듈은 자동으로 로드되지 않습니다.', fastShell),
      row('스크롤바', '얇게는 6px이고, 마우스를 올리면 넓어집니다.', scrollbar),
      row('Claude·Codex 휠 속도', 'Hermit 맞춤은 휠 한 칸에 약 3줄로 맞추고 Claude의 휠 가속을 끕니다. CLI에 직접 정한 값을 쓰려면 CLI 설정 그대로를 고르세요. 새로 여는 터미널부터 적용됩니다.', agentWheel),
      advanced(
        row('포커스 없을 때 커서', '', inactive),
        row('GPU 가속(WebGL)', '켜면 GPU로 그립니다. 기본 렌더러가 대부분 같은 속도이고, 색이 많은 전체 화면 TUI는 오히려 더 빠릅니다.', webglControl),
        row('Unicode 11 글자 폭', '한글·이모지·상자 글자가 겹치거나 밀리지 않게 합니다.', unicode),
        row('인라인 이미지 (Sixel · iTerm2)', '@xterm/addon-image 지연 로드(미설치 시 자동 폴백, 캐시 32MB · 단일 16MP 상한).', inlineImages),
        row('전체 화면 앱에서 휠', '켜면 마우스를 쓰지 않는 전체 화면 앱에 휠을 위·아래 화살표로 보냅니다. 휠을 굴릴 때 입력창 내용이 바뀌면 끄세요.', altScroll),
        row('에이전트 직접 실행', 'PowerShell 없이 CLI를 바로 띄워 메모리를 줄입니다. CLI가 끝나면 다시 시작하거나 셸을 여는 단추가 남습니다. PowerShell 프로필에서 정한 환경 변수를 CLI가 써야 하면 끄세요. 새로 여는 터미널부터입니다.', directAgent),
        row('스크롤백 보존 (실험)', '앱이 스크롤백 지우기를 보내도 무시합니다. 위로 올려 읽던 내용이 사라질 때 켜 보세요.', keepScrollback)))),
    onPage('input', card('복사·붙여넣기와 마우스',
      row('선택하면 복사', '', copyOnSelect),
      row('스마트 Ctrl+C', '선택한 글이 있으면 복사, 없으면 중단 신호', smartCopy),
      row('Ctrl+V로 붙여넣기', '끄면 Ctrl+V가 터미널로 그대로 갑니다(Ctrl+Shift+V는 늘 붙여넣기).', ctrlV),
      row('여러 줄을 붙여넣기 전에 확인', '줄마다 바로 실행하는 셸에서만 묻습니다. 에이전트 입력창에서는 묻지 않습니다.', pasteAsk),
      row('오른쪽 단추', '마우스를 쓰는 TUI에서는 그 앱으로 넘깁니다(Shift를 누르면 메뉴).', rightClick),
      row('링크 열기', '켜면 Ctrl을 누른 채 클릭해야 URL·파일 링크가 열립니다.', linkModifier),
      row('벨', '', bell))));
  function refresh() {
    const value = config();
    requestAnimationFrame(syncSample);
    font.value = value.fontFamily;
    fallback.value = value.fallbackFamily;
    size.value = value.fontSize;
    sizeRange.value = String(value.fontSize);
    autoCompactSplit.checked = Boolean(value.autoCompactSplit);
    lineHeight.value = value.lineHeight;
    letterSpacing.value = value.letterSpacing;
    weight.value = value.fontWeight;
    boldWeight.value = value.fontWeightBold;
    cursor.sync(value.cursorStyle);
    blink.checked = value.cursorBlink;
    accentCursor.checked = value.accentCursor;
    contrastBoost.checked = value.contrastBoost;
    inactive.value = value.cursorInactiveStyle;
    padding.sync(value.padding);
    scrollback.value = value.scrollback;
    fastShell.checked = value.skipPowerShellProfile;
    directAgent.checked = value.directAgent;
    scrollbar.sync(value.scrollbar);
    webgl.checked = value.webgl;
    unicode.checked = value.unicode11;
    inlineImages.checked = value.inlineImages !== false;
    copyOnSelect.checked = value.copyOnSelect;
    smartCopy.checked = value.smartCopy;
    ctrlV.checked = value.ctrlVPaste;
    pasteAsk.checked = value.multilinePasteAsk;
    rightClick.sync(value.rightClick);
    bell.sync(value.bell);
    linkModifier.checked = value.linkModifier;
    altScroll.checked = value.altScrollArrows;
    agentWheel.sync(value.agentWheel);
    keepScrollback.checked = value.keepScrollback;
    const state = window.hermitTerminalRenderer?.state;
    renderer.textContent = !value.webgl ? '기본 렌더러' : state === 'ready' ? 'WebGL 사용 가능' : state === 'loading' ? '확인 중' : 'DOM 폴백 · ' + (window.hermitTerminalRenderer?.reason || '사용 불가');
    renderer.dataset.state = value.webgl && state === 'ready' ? 'ok' : 'muted';
  }
  reset.onclick = async () => {
    if (!await confirmAction({ title: '터미널 설정을 기본값으로 되돌릴까요?', result: '글꼴·색·커서·복사 설정이 모두 기본값으로 돌아갑니다.', confirmLabel: '되돌리기' })) return;
    window.hermitTerminalConfig.reset();
    refresh();
  };
  let fontsLoaded = false;
  async function loadFonts() {
    if (fontsLoaded) return;
    fontsLoaded = true;
    const common = ['Cascadia Mono', 'Cascadia Code', 'Consolas', 'JetBrains Mono', 'Fira Code', 'D2Coding', 'MesloLGS Nerd Font', 'Sarasa Mono K', 'Hack', 'Source Code Pro'];
    let names = [];
    try { names = [...new Set((await window.queryLocalFonts?.() ?? []).map(entry => entry.family))]; } catch {}
    const monospace = names.filter(name => /mono|code|consol|d2coding|courier|nerd|hack|terminal|fixed/i.test(name));
    fonts.replaceChildren(...[...new Set([...common, ...monospace])].sort().map(name => new Option(name)));
  }
  return { element: pane, refresh: () => { refresh(); loadFonts(); } };
}

export function buildProfilesPane() {
  const add = el('button', 'primary', '새 프로필');
  add.type = 'button';
  const pane = section('profiles', '셸 & 에이전트 프로필', '새 터미널부터 적용됩니다. 열린 셸은 유지됩니다. + 단추는 기본 프로필을 엽니다. 사용자 정의 프로필은 이름·시작 폴더·탭 색·컬러 스킴을 따로 정합니다.', add);
  const list = el('div', 'settings-hub-list');
  const editor = el('div', 'profile-editor');
  editor.hidden = true;
  pane.append(card('프로필', list), editor, buildProviderCard(card));
  const launcherNames = { shell: 'Windows PowerShell 5.1', pwsh: 'PowerShell 7', wsl: 'WSL', gitbash: 'Git Bash', cmd: '명령 프롬프트', custom: '실행 파일 직접 지정', claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity' };
  function render() {
    const profiles = window.hermitProfiles?.list() ?? [];
    const defaultId = window.hermitProfiles?.defaultId;
    list.replaceChildren(...profiles.map(profile => {
      const line = el('div', 'settings-hub-row profile-row');
      if (!profile.agent) line.dataset.searchKeywords = '시작 폴더 새 터미널 기본 셸 프로필';
      const text = el('span');
      const name = el('strong', '', profile.name);
      if (profile.accent) { name.classList.add('has-accent'); name.style.setProperty('--tab-accent', profile.accent); }
      text.append(name, el('small', '', [profile.agent ? '에이전트 CLI' : launcherNames[profile.launcher] ?? profile.launcher, profile.detail, profile.option, profile.cwd, profile.scheme && schemes[profile.scheme]?.name,
        profile.available === false ? '쓸 수 없음(셸을 찾지 못함)' : ''].filter(Boolean).join(' · ')));
      const actions = el('span', 'settings-hub-inline');
      if (!profile.agent) {
        const makeDefault = el('button', profile.id === defaultId ? '' : 'ghost', profile.id === defaultId ? '기본' : '기본으로');
        makeDefault.type = 'button';
        makeDefault.disabled = profile.id === defaultId || profile.available === false;
        makeDefault.setAttribute('aria-pressed', String(profile.id === defaultId));
        makeDefault.onclick = () => { window.hermitProfiles.setDefault(profile.id); render(); };
        actions.append(makeDefault);
      }
      if (!profile.builtIn) {
        const edit = el('button', 'ghost', '편집');
        edit.type = 'button';
        edit.onclick = () => openEditor(profile);
        const remove = el('button', 'ghost', '삭제');
        remove.type = 'button';
        remove.onclick = async () => {
          if (!await confirmAction({ title: '프로필을 지울까요?', target: profile.name, confirmLabel: '삭제', danger: true })) return;
          window.hermitProfiles.remove(profile.id);
          render();
        };
        actions.append(edit, remove);
      } else {
        const copy = el('button', 'ghost', '복사해 만들기');
        copy.type = 'button';
        copy.onclick = () => openEditor({ name: profile.name + ' (내 설정)', launcher: profile.launcher, option: profile.option });
        actions.append(copy);
      }
      line.append(text, actions);
      return line;
    }));
  }
  function openEditor(profile = {}) {
    editor.hidden = false;
    const fields = {};
    const field = (label, control, hint) => { fields[label] = control; return row(label, hint, control); };
    const name = el('input', 'settings-hub-text');
    name.value = profile.name ?? '';
    name.maxLength = 60;
    const detectedWsl = (window.hermitProfiles?.list() ?? []).filter(item => item.launcher === 'wsl' && item.builtIn).map(item => item.option);
    const launcher = select(Object.entries(launcherNames), profile.launcher ?? 'shell', () => syncVisibility(), '실행할 도구');
    const option = select(detectedWsl.map(value => [value, value]), profile.option ?? detectedWsl[0] ?? '', () => {}, 'WSL 배포판');
    const executable = el('input', 'settings-hub-text');
    executable.value = profile.executable ?? '';
    executable.placeholder = 'C:\\Program Files\\Nushell\\bin\\nu.exe';
    const browse = el('button', 'ghost', '찾아보기');
    browse.type = 'button';
    browse.onclick = async () => { const file = await api.agentBrowse(); if (file) executable.value = file; };
    const exeWrap = el('span', 'settings-hub-inline');
    exeWrap.append(executable, browse);
    const args = el('textarea', 'settings-hub-text');
    args.rows = 2;
    args.value = (profile.args ?? []).join('\n');
    args.placeholder = '한 줄에 인자 하나';
    const env = el('textarea', 'settings-hub-text');
    env.rows = 2;
    env.value = Object.entries(profile.env ?? {}).map(([key, value]) => key + '=' + value).join('\n');
    env.placeholder = 'NAME=value (한 줄에 하나)';
    const track = toggle(!!profile.track, () => {}, '실행 기록에 올리기');
    // 작업 템플릿(N-2): 셋 가운데 하나라도 있으면 새 작업 메뉴에 템플릿으로 나온다.
    const prompt = el('textarea', 'settings-hub-text');
    prompt.rows = 4;
    prompt.maxLength = 4000;
    prompt.value = profile.prompt ?? '';
    prompt.placeholder = '예: 아래 버그를 재현하는 테스트부터 쓰고 고쳐 줘.\n\n{할 일}';
    const tree = toggle(!!profile.worktree, () => {}, '새 worktree에서 시작');
    const presets = window.hermitOrchestrator?.presetsFor?.('') ?? [];
    const preset = select([['', '한 에이전트로'], ...presets.map(item => [item.id, item.name])], profile.presetId ?? '', () => {}, '여러 단계 순서');
    const cwd = el('input', 'settings-hub-text');
    cwd.value = profile.cwd ?? '';
    cwd.placeholder = '비우면 지금 패널의 폴더';
    const pick = el('button', 'ghost', '폴더 선택');
    pick.type = 'button';
    pick.onclick = async () => { const folder = await api.folder(); if (folder) cwd.value = folder; };
    const cwdWrap = el('span', 'settings-hub-inline');
    cwdWrap.append(cwd, pick);
    const accent = el('input');
    accent.type = 'color';
    accent.value = profile.accent ?? '#7aa2f7';
    const useAccent = toggle(!!profile.accent, () => {}, '탭 색 쓰기');
    const accentWrap = el('span', 'settings-hub-inline');
    accentWrap.append(useAccent, accent);
    const scheme = select([['', '터미널 설정 따르기'], ...Object.entries(schemes).map(([id, value]) => [id, value.name])], profile.scheme ?? '', () => {}, '컬러 스킴');
    const feedback = el('p', 'settings-hub-feedback');
    feedback.setAttribute('role', 'status');
    const save = el('button', 'primary', profile.id ? '저장' : '만들기');
    save.type = 'button';
    const cancel = el('button', 'ghost', '취소');
    cancel.type = 'button';
    cancel.onclick = () => { editor.hidden = true; editor.replaceChildren(); };
    const rows = {
      option: field('WSL 배포판', option),
      executable: field('실행 파일', exeWrap, '에이전트 CLI는 비우면 PATH에서 찾습니다.'),
      args: field('인자', args),
      env: field('환경 변수', env),
      track: field('실행 기록에 올리기', track, '에이전트 CLI처럼 사이드바에 실행 중·끝남을 보입니다(작업 상태 신호는 없습니다).')
    };
    const template = el('div', 'settings-template');
    template.append(field('첫 요청', prompt, '적어 두면 새 작업 메뉴에 템플릿으로 나옵니다. {할 일} 자리는 시작할 때 채웁니다.'), field('새 worktree에서 시작', tree, '여러 단계 순서를 고르면 그 순서를 따릅니다.'), field('여러 단계 순서', preset, '고르면 여러 단계로 시키기 창이 그 순서로 열립니다.'));
    function syncVisibility() {
      const value = launcher.value;
      template.hidden = !['claude', 'codex', 'agy'].includes(value);
      rows.option.hidden = value !== 'wsl' || !detectedWsl.length;
      rows.executable.hidden = !['custom', 'claude', 'codex', 'agy'].includes(value);
      rows.args.hidden = rows.env.hidden = rows.track.hidden = value !== 'custom';
    }
    save.onclick = () => {
      try {
        window.hermitProfiles.save({
          id: profile.id, name: name.value, launcher: launcher.value, option: option.value, executable: executable.value,
          args: args.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
          env: Object.fromEntries(env.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]).filter(([key]) => key)),
          prompt: prompt.value, worktree: tree.checked, presetId: preset.value,
          track: track.checked, cwd: cwd.value, accent: useAccent.checked ? accent.value : '', scheme: scheme.value
        });
        editor.hidden = true;
        editor.replaceChildren();
        render();
      } catch (error) { feedback.textContent = error.message; feedback.dataset.error = 'true'; }
    };
    const actions = el('div', 'actions');
    actions.append(cancel, save);
    editor.replaceChildren(card(profile.id ? '프로필 편집' : '새 프로필',
      field('이름', name), field('실행할 도구', launcher), rows.option, rows.executable, rows.args, rows.env, rows.track, template,
      field('시작 폴더', cwdWrap), field('탭 색', accentWrap), field('컬러 스킴', scheme), feedback, actions));
    syncVisibility();
    name.focus();
  }
  add.onclick = () => openEditor();
  window.hermitProfiles?.onChange(render);
  return { element: pane, refresh: () => { render(); window.hermitProfiles?.refresh(); } };
}

export function buildShortcutsPane(getActiveTab) {
  const resetAll = el('button', 'ghost', '모두 기본값으로');
  resetAll.type = 'button';
  const pane = section('shortcuts', '단축키 & 상태바', '단축키 칸을 누르고 새 키를 누르면 바뀝니다. Backspace는 끄기, Esc는 취소. 터미널 안의 키는 아래 표를 참고하세요.', resetAll);
  const list = el('div', 'settings-hub-list keymap-list');
  const notes = el('div', 'settings-hub-list');
  // 묶음은 하나씩 보인다(다 펼치면 2,600px이 넘는다). 찾을 때는 모두 본다.
  const keyGroups = el('div', 'settings-key-groups');
  let shownGroup = '';
  const widgets = el('div', 'settings-hub-list');
  pane.append(card('앱 단축키', keyGroups, list), onPage('keys-terminal', card('터미널 안의 키 · 참조 전용', notes)), onPage('statusbar', card('상태바 위젯', widgets)));
  function render() {
    const bindings = window.hermitKeybindings?.list() ?? [];
    const conflicts = window.hermitKeybindings?.conflicts() ?? new Map();
    const groups = [...new Set(bindings.map(binding => binding.group))];
    list.replaceChildren();
    if (!groups.includes(shownGroup)) shownGroup = groups[0] ?? '';
    keyGroups.replaceChildren(segmented('단축키 묶음', groups.map(group => [group, group]), shownGroup, value => { shownGroup = value; for (const node of list.children) node.toggleAttribute('data-page-off', node.dataset.keyGroup !== shownGroup); }));
    for (const group of groups) {
      const heading = el('div', 'settings-hub-group-label', group);
      heading.dataset.keyGroup = group;
      heading.toggleAttribute('data-page-off', group !== shownGroup);
      list.append(heading);
      for (const binding of bindings.filter(item => item.group === group)) {
        const line = el('div', 'settings-hub-row keymap-row');
        line.dataset.keymapId = binding.id;
        line.dataset.keyGroup = group;
        line.toggleAttribute('data-page-off', group !== shownGroup);
        const text = el('span');
        text.append(el('strong', '', binding.label));
        if (binding.keys && conflicts.has(binding.keys)) {
          const others = conflicts.get(binding.keys).filter(id => id !== binding.id).map(id => bindings.find(item => item.id === id)?.label);
          text.append(el('small', 'keymap-conflict', '충돌: ' + others.join(', ')));
        }
        const record = el('button', 'settings-hub-kbd keymap-key', binding.keys || '없음');
        record.type = 'button';
        record.title = '눌러서 새 키 입력';
        record.setAttribute('aria-label', binding.label + ' 단축키: ' + (binding.keys || '없음') + '. 눌러서 바꾸기');
        record.onclick = () => recordKeys(binding, record);
        const actions = el('span', 'settings-hub-inline');
        actions.append(record);
        if (binding.customized) {
          const reset = el('button', 'ghost', '기본(' + (binding.defaultKeys || '없음') + ')');
          reset.type = 'button';
          reset.onclick = () => { window.hermitKeybindings.reset(binding.id); render(); };
          actions.append(reset);
        }
        line.append(text, actions);
        list.append(line);
      }
    }
    notes.replaceChildren(...(window.hermitKeybindings?.notes ?? []).map(([keys, description]) => {
      const line = el('div', 'settings-hub-row');
      line.append(el('span', '', description), el('kbd', 'settings-hub-kbd', keys));
      return line;
    }));
    window.renderStatusbarSettings?.(widgets);
  }
  function recordKeys(binding, button) {
    button.textContent = '키를 누르세요…';
    button.dataset.recording = 'true';
    window.keybindingRecording = true;
    const finish = () => {
      button.removeEventListener('blur', finish);
      window.keybindingRecording = false;
      document.removeEventListener('keydown', onKey, true);
      render();
    };
    const onKey = event => {
      if (event.isComposing || event.keyCode === 229 || event.key === 'Process' || event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') { finish(); return; }
      if (event.key === 'Backspace' || event.key === 'Delete') { window.hermitKeybindings.set(binding.id, ''); finish(); return; }
      const keys = window.hermitKeymap.fromEvent(event);
      if (!keys) return;
      window.hermitKeybindings.set(binding.id, keys);
      finish();
    };
    document.addEventListener('keydown', onKey, true);
    button.addEventListener('blur', finish, { once: true });
  }
  resetAll.onclick = async () => {
    if (!await confirmAction({ title: '단축키를 모두 기본값으로 되돌릴까요?', confirmLabel: '되돌리기' })) return;
    window.hermitKeybindings.reset();
    render();
  };
  document.addEventListener('hermit-keybindings-change', () => { if (getActiveTab() === 'shortcuts') render(); });
  return { element: pane, refresh: render };
}

export function buildNotificationsPane(notificationsFieldset) {
  const pane = section('notifications', '알림 & 업데이트', '');
  if (notificationsFieldset) pane.append(notificationsFieldset);
  const updates = buildNotificationsExtra();
  pane.append(updates.element);
  return { element: pane, refresh: updates.refresh };
}
