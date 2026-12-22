// 설정 허브(renderer/views/settings-hub.mjs): #app-settings 대화상자를 7개 탭으로 나눈다.
//   외관 & 테마 · 터미널 · 셸 & 에이전트 프로필 · 작업공간 & Worktree · 지침 & MCP · 알림 & 업데이트 · 단축키 & 상태바
// 터미널 설정은 renderer/core/terminal-config.mjs, 프로필은 renderer/core/profiles.mjs, 단축키는 keybindings.js가 저장한다.
// 바꾸면 바로 반영되고(열린 터미널 포함), 따로 저장 단추가 없다.
import { describeSupport, settingsQueryAlternatives, matchesSettingsQuery } from '../core/settings-search.mjs';
import { schemes, baseKeys, ansiKeys, schemeTheme, isCustomSchemeId, customSchemeId, normalizeCustomScheme, parseWindowsTerminalSchemes, mergeCustomSchemes } from '../core/terminal-schemes.mjs';
import { buildTheme, parseTheme } from '../core/theme-bundle.mjs';
import { lookPresets, applyLookPreset, matchLookPreset } from '../core/look-presets.mjs';
import { previewText, previewRows } from '../core/terminal-preview.mjs';
import { loadPolicy, savePolicy, setRoleRule, POLICY_PERMISSIONS, PERMISSION_LABELS } from '../core/agent-policy.mjs';
import { VALID_EFFORT_VALUES } from '../core/model-switch.mjs';
import { loadIdentityPrefs, saveIdentityPrefs, normalizeEmails, expectedEmailFor, setExpectedEmail } from '../git/identity-prefs.mjs';
import { buildProviderCard } from './provider-ui.mjs';
import { buildRemoteCard } from './remote-ui.mjs';
// 꾸미기 엔진을 먼저 평가한다. index.html에서 이 파일이 ricing.mjs보다 앞에 있어, 이 줄이 없으면 외관 탭을 만들 때
// window.hermitRicing이 아직 없어 꾸미기(Ricing Studio) 카드가 통째로 빠졌다.
import '../core/ricing.mjs';

const TABS = [
  { id: 'appearance', label: '외관 & 테마' },
  { id: 'terminal', label: '터미널' },
  { id: 'profiles', label: '셸 & 에이전트 프로필' },
  { id: 'workspace', label: '작업공간 & Worktree' },
  { id: 'instructions', label: '지침 & MCP' },
  { id: 'notifications', label: '알림 & 업데이트' },
  { id: 'shortcuts', label: '단축키 & 상태바' }
];

const dialog = byId('app-settings');
const form = dialog?.querySelector('form');

let activeTab = 'appearance';
const navButtons = new Map();
const panes = new Map();
let instructionsState = { cwd: null, items: [], selectedPath: null, original: '', loading: false };
let mcpState = { cwd: null, servers: [], sources: [], loading: false };

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function activeWorkspaceCwd() {
  return (typeof reviewCwd === 'function' && reviewCwd())
    || (typeof actionTask === 'function' && actionTask()?.cwd)
    || (typeof currentPane === 'function' && currentPane()?.cwd)
    || '';
}

function section(id, title, description, ...actions) {
  const pane = el('section', 'settings-hub-pane');
  pane.dataset.settingsPane = id;
  const header = el('div', 'settings-hub-section-head');
  const titleWrap = el('div');
  titleWrap.append(el('h3', '', title));
  if (description) titleWrap.append(el('p', 'settings-hub-muted', description));
  header.append(titleWrap, ...actions);
  pane.append(header);
  return pane;
}

function card(title, ...children) {
  const box = el('div', 'settings-hub-card');
  if (title) {
    const head = el('div', 'settings-hub-card-head');
    head.append(typeof title === 'string' ? el('strong', '', title) : title);
    box.append(head);
  }
  box.append(...children);
  return box;
}

// 가끔 바꾸는 항목은 카드 아래 '고급'에 접어 둔다. 설정 검색은 접힌 항목도 찾아 펼친다(applySettingsSearch).
function advanced(...rows) {
  const box = el('details', 'settings-hub-advanced');
  box.append(el('summary', '', '고급 설정 ' + rows.length + '개'), ...rows);
  return box;
}

// 이름·설명 + 오른쪽 조절기 한 줄.
function row(label, hint, control) {
  const line = el('label', 'settings-hub-row settings-hub-field');
  const text = el('span');
  text.append(el('strong', '', label));
  if (hint) text.append(el('small', '', hint));
  line.append(text, control);
  return line;
}

function segmented(name, options, value, onChange) {
  const group = el('div', 'segmented');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', name);
  const sync = current => { for (const item of group.children) item.setAttribute('aria-pressed', String(item.dataset.value === current)); };
  for (const [optionValue, label] of options) {
    const item = el('button', '', label);
    item.type = 'button';
    item.dataset.value = optionValue;
    item.onclick = () => { sync(optionValue); onChange(optionValue); };
    group.append(item);
  }
  sync(value);
  group.sync = sync;
  return group;
}

function toggle(checked, onChange, label) {
  const input = el('input');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.checked = checked;
  if (label) input.setAttribute('aria-label', label);
  input.onchange = () => onChange(input.checked);
  return input;
}

function numberInput(value, { min, max, step }, onChange, label) {
  const input = el('input', 'settings-hub-number');
  input.type = 'number';
  Object.assign(input, { min, max, step, value });
  input.setAttribute('aria-label', label);
  input.onchange = () => { onChange(Number(input.value)); input.value = window.hermitTerminalConfig.get()[input.dataset.key] ?? input.value; };
  return input;
}

function select(options, value, onChange, label) {
  const input = el('select');
  for (const [optionValue, text] of options) input.append(new Option(text, optionValue));
  input.value = value;
  input.setAttribute('aria-label', label);
  input.onchange = () => onChange(input.value);
  return input;
}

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

    // 현재 버전
    versionValue.replaceChildren();
    versionValue.append(el('span', 'settings-hub-mono', info.currentVersion ? 'v' + info.currentVersion : '알 수 없음'));
    if (!info.packaged) {
      const devBadge = el('span', 'settings-hub-badge', '개발 실행');
      devBadge.dataset.state = 'muted';
      versionValue.append(devBadge);
    }

    // 마지막 확인 시각
    checkedValue.textContent = formatUpdateCheckTime(info.lastCheckAt);

    // 수동 확인 버튼: 개발 실행에서는 비활성화
    const isBusy = checking || info.checkStatus === 'checking';
    checkBtn.disabled = !info.packaged || isBusy;
    checkBtn.textContent = isBusy ? '확인 중…' : '지금 확인';
    checkBtn.title = !info.packaged ? '개발 실행 모드에서는 업데이트를 확인할 수 없습니다.' : '지금 바로 새 버전을 확인합니다';

    // 받아 둔 새 버전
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

    // 상태 문구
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

    // 패치 내역(텍스트 전용, 길면 접기)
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

function buildInstructionsPane() {
  const section = el('section', 'settings-hub-pane');
  section.dataset.settingsPane = 'instructions';

  const header = el('div', 'settings-hub-section-head');
  const titleWrap = el('div');
  titleWrap.append(
    el('h3', '', '에이전트 지침·규칙'),
    el('p', 'settings-hub-muted', '프로젝트(CLAUDE.md, AGENTS.md, .agents/)와 전역 지침·설정 파일을 확인하고 편집합니다.')
  );
  const refreshBtn = el('button', 'ghost', '새로고침');
  refreshBtn.type = 'button';
  header.append(titleWrap, refreshBtn);

  const layout = el('div', 'settings-hub-split');
  const fileList = el('div', 'settings-hub-file-list');
  fileList.setAttribute('role', 'listbox');
  fileList.setAttribute('aria-label', '지침 및 규칙 파일');

  const editorWrap = el('div', 'settings-hub-editor');
  const editorMeta = el('div', 'settings-hub-editor-head');
  const pathLabel = el('span', 'settings-hub-path', '파일을 선택하세요');
  const saveBtn = el('button', 'primary', '저장');
  saveBtn.type = 'button';
  saveBtn.disabled = true;
  editorMeta.append(pathLabel, saveBtn);

  const textarea = el('textarea', 'settings-hub-textarea');
  textarea.rows = 14;
  textarea.spellcheck = false;
  textarea.disabled = true;
  textarea.placeholder = '왼쪽 목록에서 지침 파일을 선택하면 내용을 확인하고 편집할 수 있습니다.';
  textarea.setAttribute('aria-label', '지침 파일 내용');

  const feedback = el('p', 'settings-hub-feedback');
  feedback.setAttribute('role', 'status');

  editorWrap.append(editorMeta, textarea, feedback);
  layout.append(fileList, editorWrap);
  section.append(header, layout);

  function setFeedback(text, isError = false) {
    feedback.textContent = text;
    feedback.dataset.error = isError ? 'true' : 'false';
  }

  function updateSaveState() {
    saveBtn.disabled = !instructionsState.selectedPath || instructionsState.loading || textarea.value === instructionsState.original;
  }

  const dirty = () => !!instructionsState.selectedPath && !textarea.disabled && textarea.value !== instructionsState.original;

  // 저장하지 않은 변경이 있으면 다른 파일로 넘어가기 전에 확인한다.
  async function selectFile(item) {
    if (item.path !== instructionsState.selectedPath && dirty() && !await confirmAction({
      title: '저장하지 않은 변경이 있습니다', target: instructionsState.selectedPath,
      result: '다른 파일을 열면 이 파일에서 고친 내용이 사라집니다.', confirmLabel: '버리고 열기', danger: true
    })) {
      for (const btn of fileList.querySelectorAll('button[data-file-path]')) btn.setAttribute('aria-selected', String(btn.dataset.filePath === instructionsState.selectedPath));
      return;
    }
    instructionsState.selectedPath = item.path;
    for (const btn of fileList.querySelectorAll('button[data-file-path]')) {
      btn.setAttribute('aria-selected', String(btn.dataset.filePath === item.path));
    }
    pathLabel.textContent = item.path;
    pathLabel.title = item.path;
    textarea.disabled = true;
    saveBtn.disabled = true;
    setFeedback('불러오는 중…');
    try {
      const result = await api.agentHubRead(instructionsState.cwd, item.path);
      instructionsState.original = result.content ?? '';
      textarea.value = instructionsState.original;
      textarea.disabled = !result.writable;
      setFeedback(result.exists ? `${result.size}바이트` : '아직 파일이 없습니다. 내용을 입력하고 저장하면 생성됩니다.');
      updateSaveState();
    } catch (error) {
      textarea.value = '';
      setFeedback(error.message || String(error), true);
    }
  }

  function renderFileList() {
    fileList.replaceChildren();
    const groups = [
      ['프로젝트', instructionsState.items.filter(item => item.scope === 'project')],
      ['전역', instructionsState.items.filter(item => item.scope === 'global')]
    ];
    for (const [groupLabel, items] of groups) {
      if (!items.length) continue;
      fileList.append(el('div', 'settings-hub-group-label', groupLabel));
      for (const item of items) {
        const btn = el('button', 'settings-hub-file-item');
        btn.type = 'button';
        btn.dataset.filePath = item.path;
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', String(item.path === instructionsState.selectedPath));
        const name = el('span', 'settings-hub-file-name', item.label);
        const badge = el('span', 'settings-hub-badge', item.exists ? '있음' : '없음');
        badge.dataset.state = item.exists ? 'ok' : 'muted';
        btn.append(name, badge);
        btn.onclick = () => selectFile(item);
        fileList.append(btn);
      }
    }
    if (!instructionsState.items.length) {
      fileList.append(el('p', 'settings-hub-empty', '표시할 지침 파일이 없습니다.'));
    }
  }

  async function saveCurrent() {
    if (!instructionsState.selectedPath || saveBtn.disabled) return;
    saveBtn.disabled = true;
    setFeedback('저장하는 중…');
    try {
      const result = await api.agentHubWrite(instructionsState.cwd, instructionsState.selectedPath, textarea.value);
      instructionsState.original = textarea.value;
      const target = instructionsState.items.find(item => item.path === instructionsState.selectedPath);
      if (target) { target.exists = true; target.size = result.size; }
      renderFileList();
      setFeedback(`저장함 (${result.size}바이트)`);
      updateSaveState();
    } catch (error) {
      setFeedback(error.message || String(error), true);
      updateSaveState();
    }
  }

  textarea.addEventListener('input', updateSaveState);
  textarea.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      saveCurrent();
    }
  });
  saveBtn.onclick = saveCurrent;

  async function refresh() {
    instructionsState.loading = true;
    refreshBtn.disabled = true;
    const cwd = activeWorkspaceCwd();
    instructionsState.cwd = cwd;
    try {
      const result = await api.agentHubInstructions(cwd);
      instructionsState.items = result?.items ?? [];
      renderFileList();
      const current = instructionsState.items.find(item => item.path === instructionsState.selectedPath)
        ?? instructionsState.items.find(item => item.exists)
        ?? instructionsState.items[0];
      if (current) await selectFile(current);
      else {
        instructionsState.selectedPath = null;
        instructionsState.original = '';
        textarea.value = '';
        textarea.disabled = true;
        pathLabel.textContent = '선택할 파일이 없습니다';
        setFeedback('');
      }
    } catch (error) {
      setFeedback(error.message || String(error), true);
    } finally {
      instructionsState.loading = false;
      refreshBtn.disabled = false;
      updateSaveState();
    }
  }

  refreshBtn.onclick = refresh;
  return { element: section, refresh, dirty };
}

function buildMcpPane() {
  const section = el('section', 'settings-hub-pane');
  section.dataset.settingsPane = 'mcp';

  const header = el('div', 'settings-hub-section-head');
  const titleWrap = el('div');
  titleWrap.append(
    el('h3', '', 'MCP 서버'),
    el('p', 'settings-hub-muted', '프로젝트 .mcp.json과 Claude·Codex 전역 설정에 등록된 MCP 서버를 한곳에서 확인합니다.')
  );
  const refreshBtn = el('button', 'ghost', '새로고침');
  refreshBtn.type = 'button';
  header.append(titleWrap, refreshBtn);

  const list = el('div', 'settings-hub-mcp-list');
  const sourcesBox = el('div', 'settings-hub-sources');
  section.append(header, list, sourcesBox);

  async function refresh() {
    mcpState.loading = true;
    refreshBtn.disabled = true;
    const cwd = activeWorkspaceCwd();
    mcpState.cwd = cwd;
    list.replaceChildren(el('p', 'settings-hub-muted', 'MCP 설정을 불러오는 중…'));
    sourcesBox.replaceChildren();
    try {
      const result = await api.agentHubMcp(cwd);
      mcpState.servers = result?.servers ?? [];
      mcpState.sources = result?.sources ?? [];
      list.replaceChildren();

      if (!mcpState.servers.length) {
        list.append(el('p', 'settings-hub-empty',
          '등록된 MCP 서버가 없습니다. 프로젝트 루트에 .mcp.json을 만들거나 ~/.claude.json, ~/.codex/config.toml에 MCP 서버를 추가하면 여기에 표시됩니다.'));
      } else {
        for (const server of mcpState.servers) {
          const card = el('div', 'settings-hub-mcp-card');
          const top = el('div', 'settings-hub-mcp-top');
          top.append(el('strong', '', server.name));
          const badges = el('div', 'settings-hub-badges');
          const sourceBadge = el('span', 'settings-hub-badge', server.source);
          sourceBadge.dataset.state = 'muted';
          const statusBadge = el('span', 'settings-hub-badge', server.enabled ? '활성' : '비활성');
          statusBadge.dataset.state = server.enabled ? 'ok' : 'muted';
          badges.append(sourceBadge, statusBadge);
          top.append(badges);
          const target = el('div', 'settings-hub-mono', server.target || '(명령/URL 없음)');
          card.append(top, target);
          if (server.envKeys?.length) {
            card.append(el('div', 'settings-hub-muted', '환경 변수: ' + server.envKeys.join(', ')));
          }
          list.append(card);
        }
      }

      if (mcpState.sources.length) {
        sourcesBox.append(el('div', 'settings-hub-group-label', '탐색한 설정 파일'));
        for (const src of mcpState.sources) {
          const row = el('div', 'settings-hub-row');
          const left = el('div');
          left.append(el('strong', '', src.source), el('small', 'settings-hub-mono', src.path));
          const stateText = src.error ? '오류: ' + src.error : src.exists ? `서버 ${src.count}개` : '파일 없음';
          const badge = el('span', 'settings-hub-badge', stateText);
          badge.dataset.state = src.error ? 'error' : src.exists ? 'ok' : 'muted';
          row.append(left, badge);
          sourcesBox.append(row);
        }
      }
    } catch (error) {
      list.replaceChildren(el('p', 'settings-hub-feedback', error.message || String(error)));
    } finally {
      mcpState.loading = false;
      refreshBtn.disabled = false;
    }
  }

  refreshBtn.onclick = refresh;
  return { element: section, refresh };
}

const config = () => window.hermitTerminalConfig.get();
const update = patch => window.hermitTerminalConfig.update(patch);
const appTheme = () => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
const colorLabels = {
  background: '바탕', foreground: '글자', cursor: '커서', cursorAccent: '커서 안 글자', selectionBackground: '선택 영역',
  black: '검정', red: '빨강', green: '초록', yellow: '노랑', blue: '파랑', magenta: '자홍', cyan: '청록', white: '흰색',
  brightBlack: '밝은 검정', brightRed: '밝은 빨강', brightGreen: '밝은 초록', brightYellow: '밝은 노랑',
  brightBlue: '밝은 파랑', brightMagenta: '밝은 자홍', brightCyan: '밝은 청록', brightWhite: '밝은 흰색'
};

// 컬러 스킴 미리보기: 프롬프트·명령·결과처럼 보이는 몇 줄을 그 스킴의 색으로 그린다.
function schemePreview(colors) {
  const preview = el('div', 'scheme-preview');
  preview.style.background = colors.background;
  preview.style.color = colors.foreground;
  const line = (...parts) => {
    const node = el('div');
    for (const [text, color] of parts) {
      const span = el('span', '', text);
      if (color) span.style.color = colors[color];
      node.append(span);
    }
    return node;
  };
  preview.append(
    line(['~/repo ', 'blue'], ['main ', 'magenta'], ['❯ ', 'green'], ['npm test']),
    line(['✓ ', 'green'], ['42 passed  '], ['✕ ', 'red'], ['1 failed  '], ['⚠ ', 'yellow'], ['2 skipped', 'brightBlack']),
    line(['src/app.ts', 'cyan'], [':12:5 '], ['TODO', 'brightYellow'])
  );
  const swatches = el('div', 'scheme-swatches');
  for (const key of ansiKeys) {
    const chip = el('span');
    chip.style.background = colors[key];
    chip.title = colorLabels[key];
    swatches.append(chip);
  }
  preview.append(swatches);
  return preview;
}

// Windows Terminal 스킴 가져오기(C7). 붙여 넣은 JSON의 스킴을 사용자 스킴으로 더하고, 첫 스킴을 고른다.
function openSchemeImport(onDone) {
  const content = toolDialog('터미널 스킴 가져오기');
  const area = el('textarea', 'settings-hub-text scheme-import-text');
  area.rows = 12;
  area.spellcheck = false;
  area.placeholder = '{ "name": "Dracula", "background": "#282A36", "foreground": "#F8F8F2", "black": "#21222C", ... "brightWhite": "#FFFFFF" }';
  const apply = el('button', 'primary', '스킴 더하기');
  apply.type = 'button';
  apply.onclick = () => {
    try {
      const added = parseWindowsTerminalSchemes(area.value);
      const ids = Object.keys(added);
      window.hermitTerminalConfig.replace({ ...config(), customSchemes: mergeCustomSchemes(config().customSchemes, added), scheme: ids[0] });
      byId('workbench-tools-dialog')?.close();
      onDone?.();
      toast(`스킴 ${ids.length}개를 더했습니다: ${ids.map(id => added[id].name).slice(0, 4).join(', ')}${ids.length > 4 ? ' 외' : ''}`, { kind: 'info', timeout: 4000 });
    } catch (error) {
      toast('스킴 가져오기: ' + (error?.message || error), { kind: 'warn', timeout: 5000 });
    }
  };
  content.append(el('p', 'tool-muted', 'Windows Terminal 스킴 JSON(스킴 하나, 여러 개의 배열, 또는 settings.json 전체)을 붙여 넣으세요. 이름이 같은 사용자 스킴은 새것으로 바뀝니다. 사용자 스킴은 30개까지 둡니다.'), area, apply);
  area.focus();
}

function buildAppearancePane() {
  const pane = section('appearance', '외관 & 테마', '앱 테마와 터미널 컬러 스킴. 스킴을 "앱 테마 따르기"로 두면 어둡게·밝게에 맞춰 바뀝니다.');
  const appearance = byId('appearance-settings');
  if (appearance) pane.append(appearance);
  const grid = el('div', 'scheme-grid');
  grid.setAttribute('role', 'radiogroup');
  grid.setAttribute('aria-label', '터미널 컬러 스킴');
  const colorsBox = el('div', 'scheme-colors');
  const palette = el('details', 'settings-hub-card scheme-picker');
  const summary = el('summary', 'settings-hub-card-head');
  const schemeName = el('span', 'settings-hub-muted');
  summary.append(el('strong', '', '터미널 색상표'), schemeName);
  palette.append(summary);
  dialog.addEventListener('close', () => { palette.open = false; });
  const render = () => {
    const current = config().scheme;
    schemeName.textContent = schemes[current]?.name ?? '앱 테마 따르기';
    grid.replaceChildren(...['auto', ...Object.keys(schemes)].map(id => {
      const option = el('button', 'scheme-card');
      option.type = 'button';
      option.setAttribute('role', 'radio');
      option.setAttribute('aria-checked', String(id === current));
      option.append(schemePreview(schemeTheme(id, appTheme())), el('span', 'scheme-name', id === 'auto' ? '앱 테마 따르기' : schemes[id].name));
      if (isCustomSchemeId(id)) { option.dataset.custom = 'true'; option.title = '가져온 사용자 스킴'; }
      option.onclick = () => { update({ scheme: id }); render(); };
      return option;
    }));
    removeScheme.hidden = !isCustomSchemeId(current);
    // 색 하나씩 덮어쓰기(baseKeys 5색 + ansiKeys 16색): 스워치 + hex 입력 + 개별 초기화.
    const theme = schemeTheme(current, appTheme(), config().overrides);
    const makeSwatchRow = key => {
      const wrap = el('div', 'scheme-swatch-item');
      const label = el('label', 'scheme-color');
      const input = el('input');
      input.type = 'color';
      input.value = theme[key];
      const hex = el('input', 'scheme-hex-input');
      hex.type = 'text';
      hex.maxLength = 7;
      hex.spellcheck = false;
      hex.value = theme[key];
      hex.setAttribute('aria-label', `${colorLabels[key]} HEX`);
      const applyHex = raw => {
        if (/^#[0-9a-f]{6}$/i.test(raw)) { update({ overrides: { [key]: raw.toLowerCase() } }); render(); }
      };
      input.onchange = () => applyHex(input.value);
      hex.onchange = () => applyHex(hex.value.trim());
      const changed = Object.hasOwn(config().overrides, key);
      label.dataset.changed = String(changed);
      label.append(input, el('span', '', colorLabels[key]));
      wrap.append(label, hex);
      if (changed) {
        const resetOne = el('button', 'icon-button scheme-reset-one');
        resetOne.type = 'button';
        resetOne.title = `${colorLabels[key]} 초기화`;
        resetOne.setAttribute('aria-label', `${colorLabels[key]} 초기화`);
        window.setPanelIconSvg?.(resetOne, 'close');
        resetOne.onclick = () => {
          const next = { ...config().overrides };
          delete next[key];
          window.hermitTerminalConfig.replace({ ...config(), overrides: next });
          render();
        };
        wrap.append(resetOne);
      }
      return wrap;
    };
    const baseTitle = el('div', 'scheme-colors-group-title', '기본 5색');
    const ansiTitle = el('div', 'scheme-colors-group-title', 'ANSI 16색');
    colorsBox.replaceChildren(baseTitle, ...baseKeys.map(makeSwatchRow), ansiTitle, ...ansiKeys.map(makeSwatchRow));
  };
  // 사용자 스킴(C7): Windows Terminal 스킴 JSON을 붙여 넣어 더하고, 지금 고른 사용자 스킴을 지운다.
  const importScheme = el('button', 'ghost scheme-import-btn', '스킴 가져오기…');
  importScheme.type = 'button';
  importScheme.onclick = () => openSchemeImport(render);
  const removeScheme = el('button', 'ghost scheme-remove-btn', '이 사용자 스킴 지우기');
  removeScheme.type = 'button';
  removeScheme.onclick = () => {
    const id = config().scheme;
    if (!isCustomSchemeId(id)) return;
    const name = schemes[id]?.name ?? id;
    const rest = { ...config().customSchemes };
    delete rest[id];
    window.hermitTerminalConfig.replace({ ...config(), scheme: 'auto', customSchemes: rest });
    render();
    toast(`사용자 스킴 '${name}'을 지웠습니다. 스킴은 '앱 테마 따르기'로 돌아갑니다.`, { kind: 'info', timeout: 3000 });
  };
  const schemeTools = el('div', 'settings-hub-card-head scheme-tools');
  schemeTools.append(el('span', 'settings-hub-muted', 'Windows Terminal 스킴 JSON을 가져와 목록에 더할 수 있습니다.'), importScheme, removeScheme);
  const resetColors = el('button', 'ghost', '바꾼 색 되돌리기');
  resetColors.type = 'button';
  resetColors.onclick = () => { update({ overrides: null }); render(); };
  const saveAsCustomScheme = el('button', 'ghost', '사용자 스킴으로 저장');
  saveAsCustomScheme.type = 'button';
  saveAsCustomScheme.onclick = () => {
    const baseName = (schemes[config().scheme]?.name ?? 'Custom') + ' 편집';
    const colors = schemeTheme(config().scheme, appTheme(), config().overrides);
    const created = normalizeCustomScheme({ name: baseName, colors });
    if (!created) return;
    const id = customSchemeId(created.name, config().customSchemes);
    window.hermitTerminalConfig.replace({
      ...config(),
      scheme: id,
      overrides: {},
      customSchemes: mergeCustomSchemes(config().customSchemes, { [id]: created })
    });
    render();
    toast(`사용자 스킴 '${created.name}'으로 저장했습니다.`, { kind: 'info', timeout: 3000 });
  };
  const colorsHead = el('div', 'settings-hub-card-head');
  colorsHead.append(el('strong', '', '색 직접 고르기 (기본 5색 · ANSI 16색)'), saveAsCustomScheme, resetColors);
  palette.append(schemeTools, grid, colorsHead, colorsBox);
  pane.append(palette);

  // ── Phase 5: 터미널 꾸미기(Ricing Studio) 카드 ─────────────────────────
  if (window.hermitRicing) {
    const ricing = () => window.hermitRicing.get();
    const setR = patch => window.hermitRicing.update(patch);
    // 면 세트(꾸미기 2차 분석): 예전 '스킴 ↔ 앱 크롬 동기화' 켜고 끄기를 다섯 갈래로 넓혔다.
    const surfaceLabels = window.hermitRicing.surfaceLabels ?? {};
    const surfaceSeg = segmented('면 세트', (window.hermitRicing.surfaces ?? []).map(id => [id, surfaceLabels[id] ?? id]), ricing().surface, v => setR({ surface: v }));
    const emblemSel = select([
      ['pixel-crab', '픽셀 소라게 (>_)'],
      ['phosphor-green', '포스퍼 그린 CRT'],
      ['amber-crt', '앰버 CRT'],
      ['cyber-cyan', '사이버 시안'],
      ['minimal-prompt', '미니멀 >_']
    ], ricing().emblem, v => setR({ emblem: v }), '앱 엠블럼');
    const iconPackSeg = segmented('아이콘 팩', [['sharp-svg', '샤프 SVG'], ['nerd', 'Nerd Font'], ['ascii', 'ASCII']], ricing().iconPack, v => setR({ iconPack: v }));
    const chromeFontSeg = segmented('UI 크롬 글꼴', [['sans', '산세리프'], ['mono', '고정폭']], ricing().chromeFont, v => setR({ chromeFont: v }));
    const uiZoomSeg = segmented('앱 UI 배율', [['85', '85%'], ['90', '90%'], ['100', '100%'], ['110', '110%'], ['125', '125%']], String(ricing().uiZoom), v => setR({ uiZoom: Number(v) }));
    const uiDensitySeg = segmented('UI 밀도', [['compact', '컴팩트'], ['normal', '기본'], ['relaxed', '여유']], ricing().uiDensity, v => setR({ uiDensity: v }));
    const gapSeg = segmented('패인 간격', [['0', '0px'], ['4', '4px'], ['6', '6px'], ['8', '8px']], String(ricing().paneGap), v => setR({ paneGap: Number(v) }));
    const borderSeg = segmented('패인 테두리', [['line', '실선'], ['box', '직각'], ['rounded', '둥근'], ['glow', '광채'], ['tui-frame', 'TUI']], ricing().borderStyle, v => setR({ borderStyle: v }));
    const textureSeg = segmented('캔버스 텍스처', [['none', '없음'], ['dot-grid', '도트'], ['scanline', '주사선'], ['ambient-glow', '글로우']], ricing().canvasTexture, v => setR({ canvasTexture: v }));
    const dimInput = numberInput(ricing().inactiveDim, { min: 0, max: 25, step: 1 }, v => setR({ inactiveDim: v }), '비활성 패인 흐리기(%)');
    const matSeg = segmented('창 재질', [['none', '기본'], ['mica', 'Mica'], ['acrylic', 'Acrylic']], ricing().windowMaterial, v => setR({ windowMaterial: v }));
    const opacityInput = numberInput(ricing().terminalOpacity, { min: 80, max: 100, step: 1 }, v => setR({ terminalOpacity: v }), '터미널 불투명도(%)');
    const bgWatermarkSeg = segmented('배경 워터마크', [['none', '없음'], ['crab', '프롬프트'], ['image', '이미지']], ricing().bgWatermark ?? 'none', v => setR({ bgWatermark: v }));
    const bgFitSeg = segmented('배경 맞춤', [['cover', '채우기'], ['contain', '맞추기'], ['bottom-right', '우하단']], ricing().bgImageFit ?? 'cover', v => setR({ bgImageFit: v }));
    const bgOpacityInput = numberInput(ricing().bgImageOpacity ?? 12, { min: 5, max: 35, step: 1 }, v => setR({ bgImageOpacity: v }), '배경 불투명도(%)');
    const bgBlurInput = numberInput(ricing().bgImageBlur ?? 2, { min: 0, max: 16, step: 1 }, v => setR({ bgImageBlur: v }), '배경 블러(px)');
    const bgPickWrap = el('span', 'settings-hub-inline');
    const bgPickBtn = el('button', 'ghost', '이미지 선택…');
    bgPickBtn.type = 'button';
    bgPickBtn.onclick = async () => {
      try {
        const picked = await api.pickBackground?.();
        if (picked?.name) { setR({ bgWatermark: 'image', bgImagePath: picked.name }); syncRicingControls(); }
      } catch (error) { toast('배경 이미지: ' + (error?.message || error), { kind: 'warn', timeout: 4000 }); }
    };
    const bgClearBtn = el('button', 'ghost', '제거');
    bgClearBtn.type = 'button';
    bgClearBtn.onclick = async () => {
      const old = ricing().bgImagePath;
      if (old) await api.clearBackground?.(old).catch(() => {});
      setR({ bgWatermark: 'none', bgImagePath: '' });
      syncRicingControls();
    };
    bgPickWrap.append(bgPickBtn, bgClearBtn);
    const contextSeg = segmented('패널 머리', [['collapsed', '한 줄'], ['full', '두 줄']], ricing().contextBar, v => setR({ contextBar: v }));
    const motionToggle = toggle(ricing().motion === 'on', v => setR({ motion: v ? 'on' : 'off' }), '상태 움직임');
    const statusSeg = segmented('상태줄 스킨', [['pipe', '파이프'], ['powerline', 'Powerline'], ['bracket', '브래킷'], ['capsule', '캡슐']], ricing().statusbarStyle, v => setR({ statusbarStyle: v }));
    const recapSeg = segmented('패인 Recap 바', [['auto', '자동'], ['always', '항상'], ['off', '끔']], ricing().recapBar ?? 'auto', v => setR({ recapBar: v }));
    const promptSel = select([
      ['sora', '소라 (강조색 2줄)'],
      ['hermit', 'Hermit 2줄 클린'],
      ['powerline', 'Powerline 배지'],
      ['compact', '컴팩트 1줄'],
      ['starship-rich', 'Starship Nerd Font (starship-rich.toml)'],
      ['profile', '내 PowerShell $PROFILE 유지']
    ], ricing().promptTheme, v => setR({ promptTheme: v }), '내장 프롬프트 테마');
    const claudeStatusLineBtn = el('button', 'ghost', 'Claude statusLine 스니펫 복사');
    claudeStatusLineBtn.type = 'button';
    claudeStatusLineBtn.onclick = () => {
      const snippet = window.hermitRicing?.claudeStatusLineSnippet?.() ?? '';
      if (!snippet) return;
      api.copy(snippet).then(() => toast('Claude statusLine 설정 스니펫을 클립보드에 복사했습니다.', { kind: 'info', timeout: 2500 })).catch(() => {});
    };
    const bannerSel = select([
      ['crab', '소라게 ASCII 아트'],
      ['hermit-block', 'HERMIT 블록 로고'],
      ['minimal', '미니멀 한 줄'],
      ['custom', '직접 입력']
    ], ricing().bannerPreset, v => { setR({ bannerPreset: v }); for (const leaf of leaves()) if (!leaf.workArea.tabs.size) window.renderWelcome?.(leaf.workArea); }, '시작 화면 배너');
    const currentPrefix = () => {
      const p = window.hermitPrefix?.get?.();
      return p?.enabled && p?.key ? p.key : '';
    };
    const prefixSel = select([
      ['', '사용 안 함 (기본)'],
      ['Ctrl+B', 'Ctrl+B (Herdr · tmux 표준)'],
      ['Alt+Space', 'Alt+Space'],
      ['Ctrl+Space', 'Ctrl+Space'],
      ['Ctrl+A', 'Ctrl+A']
    ], currentPrefix(), v => window.hermitPrefix?.update?.(v ? { key: v, enabled: true } : { enabled: false }), '리더(Prefix) 키');

    // 색 세트 카드: 누르면 앱 전체에 바로 반영된다. 각 카드는 data-palette로 자기 세트의 --accent-1..3을 받아 작은 화면 그림을 그린다.
    const paletteCards = el('div', 'ricing-palettes');
    paletteCards.setAttribute('role', 'radiogroup');
    paletteCards.setAttribute('aria-label', '색 세트');
    const syncPaletteCards = current => {
      for (const item of paletteCards.children) {
        item.setAttribute('aria-checked', String(item.dataset.palette === current));
        item.tabIndex = item.dataset.palette === current ? 0 : -1;
      }
      const schemeCard = paletteCards.querySelector('[data-palette=scheme]');
      if (schemeCard) for (const [k, v] of Object.entries(window.hermitRicing.schemeAccent?.() ?? {})) schemeCard.style.setProperty(k, v);
    };
    for (const id of window.hermitRicing.palettes) {
      const item = el('button', 'ricing-palette-card');
      item.type = 'button';
      item.dataset.palette = id;
      item.setAttribute('role', 'radio');
      const mini = el('span', 'ricing-palette-mini');
      mini.setAttribute('aria-hidden', 'true');
      mini.append(el('span', 'mini-rail'), el('span', 'mini-tab'), el('span', 'mini-row'), el('span', 'mini-send'));
      item.append(mini, el('span', 'ricing-palette-name', window.hermitRicing.paletteLabels[id]));
      item.onclick = () => { setR({ palette: id }); syncPaletteCards(id); };
      item.onkeydown = event => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const items = [...paletteCards.children];
        const next = items[(items.indexOf(item) + step + items.length) % items.length];
        next.focus();
        next.click();
      };
      paletteCards.append(item);
    }
    syncPaletteCards(ricing().palette);
    const paletteCard = card(el('span', '', '색 세트'),
      el('p', 'settings-hub-muted ricing-palettes-hint', '강조색은 활성 탭 밑줄, 선택한 줄, 포커스 테두리, 보내기 단추에만 쓰입니다. 작업 중·완료·대기·실패 같은 상태색은 그대로입니다.'),
      paletteCards);

    // 시작 룩 프리셋(꾸미기 2차 분석, C5 나머지): 색 세트·면 세트·터미널 스킴·프롬프트·배너·상태줄을 한 번에. 알림에서 되돌린다.
    // 스킴과 색 세트의 짝은 여기서만 맞춘다(색 세트만 바꾸면 스킴은 그대로).
    const lookCards = el('div', 'look-presets');
    lookCards.setAttribute('role', 'radiogroup');
    lookCards.setAttribute('aria-label', '룩 프리셋');
    const syncLookCards = () => {
      const current = matchLookPreset({ ricing: ricing(), terminal: config() });
      for (const item of lookCards.children) item.setAttribute('aria-checked', String(item.dataset.look === current));
    };
    const rerenderWelcome = () => { for (const leaf of leaves()) if (!leaf.workArea.tabs.size) window.renderWelcome?.(leaf.workArea); };
    for (const preset of lookPresets) {
      const item = el('button', 'look-preset-card');
      item.type = 'button';
      item.dataset.look = preset.id;
      item.dataset.palette = preset.ricing.palette;
      item.setAttribute('role', 'radio');
      item.title = preset.hint;
      const colors = schemeTheme(preset.terminal.scheme, appTheme());
      const mini = el('span', 'look-preset-mini');
      mini.setAttribute('aria-hidden', 'true');
      mini.style.background = colors.background;
      for (const [width, color] of [[58, colors.blue], [34, colors.magenta], [72, colors.foreground], [44, colors.green]]) {
        const bar = el('span', 'look-line');
        bar.style.width = width + '%';
        bar.style.background = color;
        mini.append(bar);
      }
      mini.append(el('span', 'look-accent'));
      item.append(mini, el('span', 'look-preset-name', preset.name), el('span', 'look-preset-hint', preset.hint));
      item.onclick = () => {
        const before = { ricing: { ...ricing() }, terminal: JSON.parse(JSON.stringify(config())) };
        const next = applyLookPreset(preset.id, before);
        window.hermitRicing.update(next.ricing);
        window.hermitTerminalConfig.replace(next.terminal);
        rerenderWelcome();
        syncRicingControls();
        render();
        toast(`룩 '${preset.name}'을 적용했습니다. 새로 여는 터미널부터 프롬프트가 바뀝니다.`, {
          kind: 'info', timeout: 10000, eventKey: 'look-apply-' + Date.now(),
          action: { label: '되돌리기', run: () => {
            window.hermitRicing.update(before.ricing);
            window.hermitTerminalConfig.replace(before.terminal);
            rerenderWelcome();
            syncRicingControls();
            render();
            toast('이전 모양으로 되돌렸습니다.', { kind: 'info', timeout: 2500 });
          } }
        });
      };
      lookCards.append(item);
    }
    const lookCard = card(el('span', '', '룩 프리셋'),
      el('p', 'settings-hub-muted ricing-palettes-hint', '색 세트·면 세트·터미널 스킴·프롬프트·배너·상태줄을 한 번에 바꿉니다. 글꼴·크기·밀도는 그대로 둡니다.'),
      lookCards);
    lookCard.classList.add('look-preset-card-wrap');
    pane.append(lookCard, paletteCard);

    // 터미널 실시간 미리보기(꾸미기 2차 분석, C2 나머지): 지금 스킴·글꼴·커서·프롬프트·강조색으로 xterm 하나에 그린다.
    // 터미널 설정 탭의 글꼴 견본과 같은 방식(진짜 xterm, 입력 없음). 화면에 보일 때만 만들고 고친다.
    const previewHost = el('div', 'ricing-terminal-preview');
    let livePreview = null;
    let livePromptTheme = '';
    const syncLivePreview = () => {
      if (!previewHost.getClientRects().length || typeof Terminal !== 'function') return;
      const r = ricing();
      const accent = ['--accent-1', '--accent-2'].map(name => getComputedStyle(document.documentElement).getPropertyValue(name).trim());
      const options = window.hermitTerminalConfig.options();
      const rows = previewRows(r.promptTheme);
      if (!livePreview) {
        livePreview = new Terminal({ ...options, cols: 64, rows, disableStdin: true, scrollback: 0, allowProposedApi: true });
        livePreview.open(previewHost);
      } else {
        livePreview.options = options;
        if (livePreview.rows !== rows || livePromptTheme !== r.promptTheme) livePreview.resize(64, rows);
      }
      livePromptTheme = r.promptTheme;
      // reset()은 바로 지우지만 쓰기는 줄을 서서 처리돼, 잇달아 부르면 앞 글이 남아 두 벌이 겹쳤다. 지우기도 같은 줄(ESC c)로 보낸다.
      livePreview.write('\x1bc' + previewText({ promptTheme: r.promptTheme, accent }));
      previewHost.style.background = options.theme?.background ?? '';
    };
    for (const name of ['hermit-ricing-change', 'hermit-terminal-config-change', 'hermit-theme-change']) document.addEventListener(name, () => { syncLivePreview(); syncLookCards(); });
    const previewCard = card(el('span', '', '터미널 미리보기'),
      el('p', 'settings-hub-muted ricing-palettes-hint', '지금 스킴·글꼴·커서·프롬프트·강조색으로 그립니다. 프롬프트는 새로 여는 터미널부터 바뀝니다.'),
      previewHost);
    previewCard.classList.add('ricing-terminal-preview-card');
    pane.append(previewCard);

    const resetRicing = el('button', 'ghost', '꾸미기 기본값');
    resetRicing.type = 'button';
    resetRicing.onclick = () => { window.hermitRicing.reset(); syncRicingControls(); };
    const ricingCard = card(el('span', '', '터미널 꾸미기 & 아이콘 (Ricing Studio)'),
      row('면 세트', '바탕·사이드바·패널 면 색입니다. 스킴 따르기는 터미널 컬러 스킴에서 면을 뽑습니다. 강조색(색 세트)과 따로 고릅니다.', surfaceSeg),
      row('UI 크롬 글꼴', '사이드바·탭·버튼 글꼴을 깔끔한 산세리프 또는 터미널 고정폭으로 전환합니다.', chromeFontSeg),
      row('앱 UI 전체 배율', '사이드바·패널·탭 전체 크기를 조절합니다 (85%~125%).', uiZoomSeg),
      row('UI 밀도', '목록 행 높이와 여백 밀도를 조절합니다.', uiDensitySeg),
      row('패인 간격', '분할된 터미널 패인 사이의 여백.', gapSeg),
      row('패인 테두리 스타일', '활성 패인 강조 및 모서리 조형.', borderSeg),
      row('패널 머리', '한 줄(기본)은 탭 줄 오른쪽에 브랜치와 터미널·채팅·분할 같은 도구를 둡니다. 두 줄은 탭 줄 아래에 폴더·브랜치·도구 줄을 따로 둡니다.', contextSeg),
      row('상태 움직임', '작업 중·승인 대기·안 본 완료 표시와 메뉴 열림에만 움직임을 씁니다. Windows의 애니메이션 끄기 설정을 따릅니다.', motionToggle),
      row('하단 상태줄 스킨', '상태줄 항목 전체의 모양: 세로 선, Powerline 화살표, 괄호, 알약.', statusSeg),
      row('패인 Recap / Action Required 바', '승인 대기·실패 또는 턴 완료 요약을 agent-strip 바로 위에 표시합니다.', recapSeg),
      advanced(
        row('타이틀바 엠블럼', '왼쪽 상단 시그니처 아이콘 스타일.', emblemSel),
        row('UI 아이콘 팩', '깨짐 없는 직선 벡터 SVG(기본), Nerd Font 글리프, 또는 순수 ASCII 기호.', iconPackSeg),
        row('터미널 캔버스 텍스처', '입력·선택을 방해하지 않는 은은한 도트·주사선·글로우 질감.', textureSeg),
        row('비활성 패인 흐리기 (%)', '포커스되지 않은 패인의 명도를 살짝 낮춥니다 (0~25%).', dimInput),
        row('Windows 11 창 재질', 'Mica 또는 Acrylic 반투명 배경 효과.', matSeg),
        row('터미널 불투명도 (%)', '터미널 화면 불투명도 (80~100%).', opacityInput),
        row('배경 워터마크', 'userData/backgrounds 폴더로 복사해 안전하게 표시합니다.', bgWatermarkSeg),
        row('배경 이미지', 'PNG·JPEG·WebP·GIF (8MB 이하).', bgPickWrap),
        row('배경 불투명도 (%)', '5~35% (가독성 보호).', bgOpacityInput),
        row('배경 블러 (px)', '0~16px.', bgBlurInput),
        row('배경 맞춤', '배치 방식.', bgFitSeg),
        row('내장 PowerShell 프롬프트', '새로 여는 PowerShell 5.1/7에 적용되는 프롬프트 테마.', promptSel),
        row('CLI 테마 브리지', '새 터미널에 HERMIT_THEME·HERMIT_SCHEME·HERMIT_ACCENT·HERMIT_PANE_ID 환경 변수를 전달합니다.', claudeStatusLineBtn),
        row('시작 화면 ASCII 배너', '빈 패널에 표시되는 터미널 아트 배너.', bannerSel),
        row('리더(Prefix) 키', '에이전트 CLI와 충돌 없이 패인·탭을 제어하는 2타 리더 키.', prefixSel))
    );
    ricingCard.querySelector('.settings-hub-card-head')?.append(resetRicing);
    pane.append(ricingCard);

    // 테마 공유(꾸미기 분석 C7): 꾸미기 전부 + 터미널 모양을 파일 또는 클립보드로 주고받는다. 가져오면 바로 바뀌고 알림에서 되돌린다.
    const themeButton = (label, cls, run) => {
      const button = el('button', 'ghost ' + cls, label);
      button.type = 'button';
      button.onclick = () => Promise.resolve().then(run).catch(error => toast('테마: ' + (error?.message || error), { kind: 'warn', timeout: 4000 }));
      return button;
    };
    const includeUserCssLabel = el('label', 'user-css-include-label');
    const includeUserCssBox = el('input');
    includeUserCssBox.type = 'checkbox';
    includeUserCssBox.checked = false;
    includeUserCssLabel.append(includeUserCssBox, el('span', '', 'Custom CSS 포함'));
    const currentTheme = async () => {
      let userCss = '';
      if (includeUserCssBox.checked) {
        const res = await api.readUserCss?.().catch(() => null);
        userCss = res?.text ?? '';
      }
      return buildTheme({ ricing: ricing(), terminal: config(), includeUserCss: includeUserCssBox.checked, userCss });
    };
    const themeActions = el('div', 'theme-share-actions');
    themeActions.append(
      themeButton('파일로 저장…', 'theme-save-btn', async () => {
        const bundle = await currentTheme();
        const saved = await api.themeExport(JSON.stringify(bundle, null, 2), bundle.name);
        if (saved) toast(`테마 '${bundle.name}'을 저장했습니다.`, { kind: 'info', timeout: 3000 });
      }),
      themeButton('파일 열기…', 'theme-open-btn', async () => {
        const file = await api.themeImport();
        if (file) applyThemeText(file.text);
      }),
      themeButton('복사', 'theme-copy-btn', async () => {
        const bundle = await currentTheme();
        await api.copy(JSON.stringify(bundle, null, 2));
        toast(`테마 '${bundle.name}' JSON을 클립보드에 복사했습니다.`, { kind: 'info', timeout: 2500 });
      }),
      themeButton('붙여넣기…', 'theme-paste-btn', () => {
        const content = toolDialog('테마 붙여넣기');
        const area = el('textarea', 'settings-hub-text theme-paste-text');
        area.rows = 10;
        area.spellcheck = false;
        area.placeholder = '{ "format": "hermit-theme", "version": 1, ... }';
        const apply = el('button', 'primary', '테마 적용');
        apply.type = 'button';
        apply.onclick = () => { try { if (applyThemeText(area.value)) byId('workbench-tools-dialog')?.close(); } catch (error) { toast('테마: ' + (error?.message || error), { kind: 'warn', timeout: 4000 }); } };
        content.append(el('p', 'tool-muted', '내보낸 Hermit 테마 JSON을 붙여 넣으세요. 적용하면 바로 바뀌고, 알림에서 되돌릴 수 있습니다.'), area, apply);
        area.focus();
      })
    );
    const themeCard = card(el('span', '', '테마 공유'),
      el('p', 'settings-hub-muted', '색 세트·상태줄·프롬프트·배너 같은 꾸미기 전부와 터미널 스킴·색·글꼴·크기·줄 간격·커서를 묶습니다. 셸 경로·단축키·스니펫은 담지 않습니다.'),
      includeUserCssLabel,
      themeActions);
    themeCard.classList.add('theme-share-card');
    pane.append(themeCard);

    // Custom CSS(user.css) 편집기 카드(보안 정화: @import·외부 url() 제거, 64KB 상한, --no-user-css 안전 모드).
    const cssToggle = toggle(Boolean(ricing().customCssEnabled), v => setR({ customCssEnabled: v }), 'Custom CSS 활성화');
    const cssArea = el('textarea', 'user-css-editor');
    cssArea.spellcheck = false;
    cssArea.placeholder = '/* @import 및 외부 url()은 보안상 자동 제거됩니다 (최대 64KB) */';
    const cssActions = el('div', 'user-css-actions');
    const cssApply = el('button', 'primary', '적용');
    cssApply.type = 'button';
    cssApply.onclick = async () => {
      try {
        const clean = window.hermitRicing?.sanitizeUserCss?.(cssArea.value) ?? cssArea.value;
        await api.writeUserCss?.(clean);
        cssArea.value = clean;
        setR({ customCssEnabled: true });
        window.hermitRicing?.applyUserCssText?.(clean);
        syncRicingControls();
        toast('Custom CSS를 저장하고 적용했습니다.', { kind: 'info', timeout: 2500 });
      } catch (error) { toast('Custom CSS: ' + (error?.message || error), { kind: 'warn', timeout: 4000 }); }
    };
    const cssDisable = el('button', 'ghost', '비활성화');
    cssDisable.type = 'button';
    cssDisable.onclick = () => { setR({ customCssEnabled: false }); syncRicingControls(); };
    const cssReset = el('button', 'ghost', '초기화');
    cssReset.type = 'button';
    cssReset.onclick = async () => {
      cssArea.value = '';
      await api.writeUserCss?.('').catch(() => {});
      setR({ customCssEnabled: false });
      syncRicingControls();
    };
    const cssOpenDir = el('button', 'ghost', '파일 폴더 열기');
    cssOpenDir.type = 'button';
    cssOpenDir.onclick = () => api.openUserCssDir?.().catch(() => {});
    const cssSafeBadge = el('span', 'settings-hub-muted', '');
    cssActions.append(cssApply, cssDisable, cssReset, cssOpenDir, cssSafeBadge);
    const userCssCard = card(el('span', '', 'Custom CSS (user.css)'),
      row('Custom CSS 활성화', 'userData/user.css를 <head> 끝에 주입합니다(@import·외부 url() 제거, 64KB 상한, --no-user-css 안전 모드).', cssToggle),
      cssArea, cssActions);
    pane.append(userCssCard);
    api.readUserCss?.().then(res => {
      if (res?.text && !cssArea.value) cssArea.value = res.text;
      if (res?.safeMode) cssSafeBadge.textContent = '안전 모드(--no-user-css) 적용 중';
    }).catch(() => {});

    // 묶음을 적용하고 되돌리기를 단 알림을 띄운다. 형식이 틀리면 던진다.
    function applyThemeText(text) {
      const before = { ricing: { ...ricing() }, terminal: JSON.parse(JSON.stringify(config())) };
      const next = parseTheme(text, before);
      window.hermitRicing.update(next.ricing);
      window.hermitTerminalConfig.replace(next.terminal);
      syncRicingControls();
      render();
      const extra = [next.addedSchemes && `사용자 스킴 ${next.addedSchemes}개 추가`, next.schemeMissing && '묶음의 스킴이 없어 앱 테마를 따릅니다'].filter(Boolean).join(' · ');
      toast(`테마 '${next.name}'을 적용했습니다.` + (extra ? ' (' + extra + ')' : ''), {
        kind: 'info', timeout: 10000, eventKey: 'theme-apply-' + Date.now(),
        action: { label: '되돌리기', run: () => {
          window.hermitRicing.update(before.ricing);
          window.hermitTerminalConfig.replace(before.terminal);
          syncRicingControls();
          render();
          toast('이전 테마로 되돌렸습니다.', { kind: 'info', timeout: 2500 });
        } }
      });
      return true;
    }

    function syncRicingControls() {
      const r = ricing();
      surfaceSeg.sync(r.surface);
      syncLookCards();
      requestAnimationFrame(syncLivePreview);
      syncPaletteCards(r.palette);
      emblemSel.value = r.emblem;
      iconPackSeg.sync(r.iconPack);
      chromeFontSeg.sync(r.chromeFont);
      uiZoomSeg.sync(String(r.uiZoom));
      uiDensitySeg.sync(r.uiDensity);
      gapSeg.sync(String(r.paneGap));
      borderSeg.sync(r.borderStyle);
      textureSeg.sync(r.canvasTexture);
      dimInput.value = r.inactiveDim;
      matSeg.sync(r.windowMaterial);
      opacityInput.value = r.terminalOpacity;
      bgWatermarkSeg.sync(r.bgWatermark ?? 'none');
      bgFitSeg.sync(r.bgImageFit ?? 'cover');
      bgOpacityInput.value = r.bgImageOpacity ?? 12;
      bgBlurInput.value = r.bgImageBlur ?? 2;
      cssToggle.checked = Boolean(r.customCssEnabled);
      statusSeg.sync(r.statusbarStyle);
      recapSeg.sync(r.recapBar ?? 'auto');
      contextSeg.sync(r.contextBar);
      motionToggle.checked = r.motion === 'on';
      promptSel.value = r.promptTheme;
      bannerSel.value = r.bannerPreset;
      if (window.hermitPrefix) prefixSel.value = currentPrefix();
    }
    const origRender = render;
    document.addEventListener('hermit-theme-change', origRender);
    return { element: pane, refresh: () => { origRender(); syncRicingControls(); } };
  }

  document.addEventListener('hermit-theme-change', render);
  return { element: pane, refresh: render };
}

function buildTerminalPane() {
  const reset = el('button', 'ghost', '기본값으로');
  reset.type = 'button';
  const pane = section('terminal', '터미널', '바꾸면 열린 모든 터미널에 바로 반영됩니다.', reset);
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
  const rightClick = segmented('오른쪽 단추', [['menu', '메뉴'], ['paste', '바로 붙여넣기']], 'menu', value => update({ rightClick: value }));
  const bell = segmented('벨', [['off', '끔'], ['visual', '화면 깜빡임'], ['notify', 'Windows 알림']], 'visual', value => update({ bell: value }));
  const linkModifier = toggle(true, value => update({ linkModifier: value }), '링크는 Ctrl+클릭으로 열기');
  linkModifier.dataset.key='linkModifier';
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
  const combination = select([['','직접 입력'], ...presets.map(p => [p.name,p.name])], '', name => {
    const preset = presets.find(p => p.name === name);
    if (preset) update(preset.patch);
    refresh();
  }, '글꼴 조합');
  combination.options[0].disabled = true;
  const sample = el('div','terminal-font-sample');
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
    combination.value = presets.find(p => Object.entries(p.patch).every(([k,v]) => value[k] === v))?.name ?? '';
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
    card('커서와 화면',
      row('커서 모양', '', cursor),
      row('커서 깜빡임', '', blink),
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
        row('스크롤백 보존 (실험)', '앱이 스크롤백 지우기를 보내도 무시합니다. 위로 올려 읽던 내용이 사라질 때 켜 보세요.', keepScrollback))),
    card('복사·붙여넣기와 마우스',
      row('선택하면 복사', '', copyOnSelect),
      row('스마트 Ctrl+C', '선택한 글이 있으면 복사, 없으면 중단 신호', smartCopy),
      row('Ctrl+V로 붙여넣기', '끄면 Ctrl+V가 터미널로 그대로 갑니다(Ctrl+Shift+V는 늘 붙여넣기).', ctrlV),
      row('오른쪽 단추', '마우스를 쓰는 TUI에서는 그 앱으로 넘깁니다(Shift를 누르면 메뉴).', rightClick),
      row('링크 열기', '켜면 Ctrl을 누른 채 클릭해야 URL·파일 링크가 열립니다.', linkModifier),
      row('벨', '', bell)));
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
    scrollbar.sync(value.scrollbar);
    webgl.checked = value.webgl;
    unicode.checked = value.unicode11;
    inlineImages.checked = value.inlineImages !== false;
    copyOnSelect.checked = value.copyOnSelect;
    smartCopy.checked = value.smartCopy;
    ctrlV.checked = value.ctrlVPaste;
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
  // 설치된 고정폭 글꼴 목록(가능하면). 못 읽으면 자주 쓰는 글꼴만 제안한다.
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

function buildProfilesPane() {
  const add = el('button', 'primary', '새 프로필');
  add.type = 'button';
  const pane = section('profiles', '셸 & 에이전트 프로필', '+ 단추와 Ctrl+T는 기본 프로필을 엽니다. 사용자 정의 프로필은 이름·시작 폴더·탭 색·컬러 스킴을 따로 정합니다.', add);
  const list = el('div', 'settings-hub-list');
  const editor = el('div', 'profile-editor');
  editor.hidden = true;
  // T25 외부 공급자(채팅): 등록·키·점검·사용량은 provider-ui.mjs가 만든다.
  pane.append(card('프로필', list), editor, buildProviderCard(card));
  const launcherNames = { shell: 'Windows PowerShell 5.1', pwsh: 'PowerShell 7', wsl: 'WSL', gitbash: 'Git Bash', cmd: '명령 프롬프트', custom: '실행 파일 직접 지정', claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity' };
  function render() {
    const profiles = window.hermitProfiles?.list() ?? [];
    const defaultId = window.hermitProfiles?.defaultId;
    list.replaceChildren(...profiles.map(profile => {
      const line = el('div', 'settings-hub-row profile-row');
      // 설정 검색(C7): '시작 폴더'·'새 터미널 위치' 같은 말로도 셸 프로필 줄을 찾는다(편집에서 시작 폴더를 정한다).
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
    function syncVisibility() {
      const value = launcher.value;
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
      field('이름', name), field('실행할 도구', launcher), rows.option, rows.executable, rows.args, rows.env, rows.track,
      field('시작 폴더', cwdWrap), field('탭 색', accentWrap), field('컬러 스킴', scheme), feedback, actions));
    syncVisibility();
    name.focus();
  }
  add.onclick = () => openEditor();
  window.hermitProfiles?.onChange(render);
  return { element: pane, refresh: () => { render(); window.hermitProfiles?.refresh(); } };
}

const issues = [
  ['스크롤 안 됨','terminal'],['링크가 안 열림','terminal'],
  ['모델 선택·추론 수준','instructions'],['알림 안 옴','notifications']
];
window.hermitIssueDiagnostic = async index => {
  const [label,tab] = issues[index];
  let revision = 0;
  const selected = () => {
    const id = window.hermitSelection?.get()?.input?.paneId;
    const pane=currentPane();
    return !id || pane?.id===id ? pane : null;
  };
  const view = toolDialog(label+' · 진단');
  const output = el('p');
  output.setAttribute('role','status');
  const refresh = async () => {
    const ticket = ++revision;
    const pane = selected();
    const provider = window.hermitTerminalConfig.runningAgent(pane);
    const cfg = window.hermitTerminalConfig.get();
    const execution = pane?.runId;
    const target = window.hermitAgents.isAgent(provider) ? provider : (pane ? '셸' : '선택한 터미널 없음');
    const activeBuffer = pane?.terminal.buffer.active;
    const info = [
      activeBuffer?.type==='alternate' ? '대체 화면 · 휠은 CLI가 처리합니다.' : '스크롤 기록 '+(activeBuffer?.baseY ?? 0)+'줄',
      cfg.linkModifier ? 'Ctrl+클릭 · 기본 브라우저' : '클릭 · 기본 브라우저',
      'CLI 정보 확인 중…',
      appPreferences.notifications ? '알림 켜짐 · 백그라운드에서 Windows 알림 사용' : '알림 꺼짐'
    ];
    output.textContent=target+' · '+info[index];
    if (index===2) {
      const c=window.hermitAgents.isAgent(provider) ? await api.agentCapabilities(provider,{refresh:true}).catch(()=>null) : null;
      if (ticket!==revision || !view.isConnected) return;
      if (pane!==selected() || execution!==pane?.runId || provider!==window.hermitTerminalConfig.runningAgent(pane)) {
        output.textContent='대상이 변경됐습니다. 다시 조회하세요.';
        return;
      }
      output.textContent=target+' · '+(!window.hermitAgents.isAgent(provider)?'에이전트를 선택하세요.':describeSupport(c));
    }
  };
  const retry = el('button','','재조회'), settings = el('button','','관련 설정');
  retry.type=settings.type='button';
  retry.onclick=refresh;
  settings.onclick=()=>{
    toolsDialog.close();
    openAppSettings();
    selectTab(tab,true);
    requestAnimationFrame(()=>{
      const selector=['[data-key=scrollback]','[data-key=linkModifier]','#settings-agent-models','[name=notifications]'][index];
      const field=document.querySelector('#app-settings '+selector);
      if (!field) return;
      field.scrollIntoView({block:'center'});
      (field.querySelector('button,input') ?? field).focus({preventScroll:true});
      (field.closest('.settings-hub-row') ?? field).animate(
        [{outline:'2px solid currentColor'},{outline:'2px solid transparent'}],1500);
    });
  };
  view.append(output,retry,settings);
  await refresh();
};

// 앱 진단: 버전·상태·로그를 모은 글을 보고, 파일로 저장한다(main/diagnostics.cjs). 자동으로 보내지 않는다.
window.hermitDiagnostics = async () => {
  const text = await api.diagnosticsText();
  const view = toolDialog('앱 진단');
  const pre = el('pre', 'error-detail', text);
  const action = (label, run) => { const btn = el('button', '', label); btn.type = 'button'; btn.onclick = () => Promise.resolve().then(run).catch(report); return btn; };
  const bar = el('div', 'settings-hub-inline');
  bar.append(
    action('파일로 저장…', async () => { const file = await api.diagnosticsSave(); if (file) toast('진단 파일을 저장했습니다: ' + file, { kind: 'info', timeout: 5000 }); }),
    action('복사', () => api.copy(text).then(() => toast('진단 내용을 복사했습니다.'))),
    action('로그 폴더 열기', () => api.logsOpen())
  );
  view.append(bar, pre);
};
function diagnosticsRow() {
  const btn = el('button', '', '열기');
  btn.type = 'button';
  btn.dataset.setting = 'app-diagnostics';
  btn.onclick = () => { dialog.close(); window.hermitDiagnostics().catch(report); };
  return row('앱 진단과 로그', '버전·상태·오류 기록을 보고 파일로 저장. 자동으로 보내지 않습니다', btn);
}

function buildWorkspacePane(serviceFieldset) {
  const pane = section('workspace', '작업공간 & Worktree', '터미널 목록, 닫은 작업, 노트, 외부 채팅, 저장된 배치, 폴더별 도구.');
  if (serviceFieldset) pane.append(serviceFieldset);
  pane.append(card('문제 진단',...issues.map(([label],i)=>{
    const btn = el('button','','진단');
    btn.type='button';
    btn.onclick=()=>{dialog.close();window.hermitIssueDiagnostic(i);};
    return row(label,'현재 대상과 지원 상태 확인',btn);
  }), diagnosticsRow()));
  const layouts = el('div', 'settings-hub-list');
  const tools = el('div', 'settings-hub-inline settings-hub-tools');
  const toolButton = (label, action) => { const item = el('button', '', label); item.type = 'button'; item.onclick = () => { dialog.close(); Promise.resolve().then(action).catch(report); }; return item; };
  tools.append(
    toolButton('worktree 환경 설정…', async () => showWorktreeSetup(actionTask()?.worktree?.root ?? reviewCwd() ?? await api.home())),
    toolButton('실행 프로필…', async () => showRunProfiles(projectDirectory(reviewCwd() ?? await api.home()))),
    toolButton('Git worktree 목록…', async () => showWorktrees(reviewCwd() ?? await api.home())),
    toolButton('병합된 worktree 정리…', () => window.cleanupMergedWorktrees?.())
  );
  const notesFolderPath = el('small', '', '');
  const notesFolderPick = el('button', 'ghost', '폴더 선택');
  notesFolderPick.type = 'button';
  notesFolderPick.onclick = async () => { if (await window.hermitNotes?.chooseFolder()) render(); };
  const notesFolderOpen = el('button', 'ghost', '탐색기에서 열기');
  notesFolderOpen.type = 'button';
  notesFolderOpen.onclick = () => { const f = window.hermitNotes?.getFolder(); if (f) api.openInExplorer(f); };
  const notesFolderRow = el('div', 'settings-hub-row');
  const notesFolderText = el('span');
  notesFolderText.append(el('strong', '', '노트 폴더'), notesFolderPath);
  const notesFolderActions = el('span', 'settings-hub-inline');
  notesFolderActions.append(notesFolderPick, notesFolderOpen);
  notesFolderRow.append(notesFolderText, notesFolderActions);

  const autoArchiveSelect = select(
    [['3', '3일'], ['7', '7일 (기본)'], ['14', '14일'], ['30', '30일'], ['0', '끄기']],
    String(window.hermitTaskMeta?.getAutoArchiveDays?.() ?? 7),
    val => window.hermitTaskMeta?.setAutoArchiveDays?.(Number(val)),
    '닫은 작업 자동 아카이브'
  );
  // 외부 채팅(07.6): 채팅으로 보내기 뒤에 열 주소, 복사하면 바로 열기, 클립보드의 채팅 주소 연결 묻기.
  const chat = window.hermitChat?.get() ?? { target: 'chatgpt', customUrl: '', openAfterCopy: false, detectLinks: true };
  const customUrl = el('input', 'settings-hub-text');
  customUrl.type = 'url';
  customUrl.placeholder = 'https://…';
  customUrl.value = chat.customUrl;
  customUrl.disabled = chat.target !== 'custom';
  customUrl.onchange = () => window.hermitChat?.update({ customUrl: customUrl.value.trim() });
  const chatTarget = select([['chatgpt', 'ChatGPT'], ['gemini', 'Gemini'], ['custom', '사용자 지정']], chat.target,
    value => { window.hermitChat?.update({ target: value }); customUrl.disabled = value !== 'custom'; }, '채팅 서비스');
  const chatOpen = toggle(chat.openAfterCopy, value => window.hermitChat?.update({ openAfterCopy: value }), '복사하면 채팅 열기');
  const chatDetect = toggle(chat.detectLinks, value => window.hermitChat?.update({ detectLinks: value }), '채팅 주소 연결 묻기');
  // 터미널 목록(왼쪽 패널, 설계 §3.2)
  const listPrefs = window.hermitTerminalModel?.listPrefs;
  const listNow = () => listPrefs?.get() ?? { showShells: true, hideIdleShells: false, fields: ['project', 'branch', 'location'], wideOneLine: false };
  const showShells = toggle(listNow().showShells, value => { listPrefs?.update({ showShells: value }); hideIdle.disabled = !value; }, '일반 셸 보이기');
  const hideIdle = toggle(listNow().hideIdleShells, value => listPrefs?.update({ hideIdleShells: value }), '유휴 셸 숨기기');
  hideIdle.disabled = !listNow().showShells;
  const fieldBoxes = el('span', 'settings-hub-inline');
  fieldBoxes.setAttribute('role', 'group');
  fieldBoxes.setAttribute('aria-label', '둘째 줄 칸');
  for (const [field, label] of [['project', '프로젝트'], ['branch', '브랜치'], ['location', '위치']]) {
    const box = el('label', 'settings-hub-check');
    const input = el('input');
    input.type = 'checkbox';
    input.dataset.field = field;
    input.checked = listNow().fields.includes(field);
    input.onchange = () => listPrefs?.update({ fields: [...fieldBoxes.querySelectorAll('input:checked')].map(node => node.dataset.field) });
    box.append(input, el('span', '', label));
    fieldBoxes.append(box);
  }
  // 체크 상자가 여럿이라 <label> 줄(row)로 감싸지 않는다(글자를 누르면 첫 상자가 바뀐다).
  const fieldsRow = el('div', 'settings-hub-row settings-hub-field');
  const fieldsText = el('span');
  fieldsText.append(el('strong', '', '둘째 줄'), el('small', '', '터미널 줄 아래에 보일 칸'));
  fieldsRow.append(fieldsText, fieldBoxes);
  const wideOneLine = toggle(listNow().wideOneLine, value => listPrefs?.update({ wideOneLine: value }), '넓을 때 한 줄');
  const sparkToggle = toggle(window.hermitSidebarSparkline?.isEnabled?.() ?? true, value => window.hermitSidebarSparkline?.setEnabled?.(value), '활동 스파크라인');
  const stripToggle = toggle(window.hermitAgentStrip?.isEnabled?.() ?? true, value => window.hermitAgentStrip?.setEnabled?.(value), '에이전트 실행 줄 보이기');
  const motionPrefs = window.hermitTerminalModel?.motionPrefs;
  const motionNow = () => motionPrefs?.get?.() ?? { progressRing: true, strongProgress: false, disableAnimations: false };
  const ringToggle = toggle(motionNow().progressRing, value => motionPrefs?.update?.({ progressRing: value }), '진행 링');
  const strongProgressToggle = toggle(motionNow().strongProgress, value => motionPrefs?.update?.({ strongProgress: value }), '진행 표시 강하게');
  const disableAnimToggle = toggle(motionNow().disableAnimations, value => motionPrefs?.update?.({ disableAnimations: value }), '애니메이션 끄기');
  pane.append(card('터미널 목록',
    row('일반 셸 보이기', '끄면 에이전트 터미널만 보입니다. 실패·실행 중인 셸은 그래도 보입니다.', showShells),
    row('유휴 셸 숨기기', '할 일이 없는 셸 줄을 숨깁니다.', hideIdle),
    fieldsRow,
    row('넓을 때 한 줄', '왼쪽 패널이 420px 이상이면 둘째 줄을 첫 줄 뒤에 붙입니다.', wideOneLine),
    row('활동 스파크라인', '각 터미널의 최근 10분 출력량을 작은 막대로 보입니다.', sparkToggle),
    row('에이전트 실행 줄 보이기', '에이전트 터미널 아래에 현재 모델·추론·권한·컨텍스트·세션 사용량을 상시 표시합니다.', stripToggle),
    row('진행 링', '작업 중인 세션의 에이전트 마크 둘레에 단색 회전 링을 표시합니다.', ringToggle),
    row('진행 표시 강하게', '작업 중인 세션 행 전체에 단색 테두리를 추가로 표시합니다.', strongProgressToggle),
    row('애니메이션 끄기', '진행 링과 작업 중 회전 아이콘의 움직임을 멈춥니다.', disableAnimToggle)));
  // 외부 PowerShell 연결(설계 §3.7, 6단계): hermit status는 늘 읽을 수 있고, 입력·닫기 같은 제어는 여기서 켤 때만.
  const profileLine = el('code', 'settings-hub-code', '확인하는 중…');
  const copyProfile = el('button', 'ghost', '복사');
  copyProfile.type = 'button';
  copyProfile.disabled = true;
  api.statusInfo?.().then(info => {
    profileLine.textContent = '. "' + info.profile + '"';
    copyProfile.disabled = false;
    copyProfile.onclick = () => api.copy(profileLine.textContent).then(() => toast('$PROFILE에 넣을 줄을 복사했습니다.', { kind: 'info', timeout: 2500 })).catch(report);
  }).catch(() => { profileLine.textContent = '상태 파이프를 열지 못했습니다.'; });
  const profileRow = el('div', 'settings-hub-row settings-hub-field');
  const profileText = el('span');
  profileText.append(el('strong', '', '$PROFILE에 넣을 줄'),
    el('small', '', '외부 PowerShell에서 hermit status [-Watch]를 쓰고, 직접 친 claude·codex·agy가 실행 기록에 외부 셸 실행으로 올라갑니다. Hermit 터미널에는 이미 있습니다.'));
  const profileValue = el('span', 'settings-hub-inline');
  profileValue.append(profileLine, copyProfile);
  profileRow.append(profileText, profileValue);
  const externalControl = toggle(window.hermitStatusControl?.get() ?? false, value => window.hermitStatusControl?.set(value), '외부 제어 허용');
  const externalAgents = toggle(window.hermitStatusControl?.getAgents?.() ?? false, value => window.hermitStatusControl?.setAgents?.(value), '에이전트 터미널도 허용');
  // T24: 제어 설정은 userData/control.json에 있어 창이 꺼져 있어도 CLI·실행 서비스에 적용된다. 환경 변수로 끈 항목은 이유를 보인다.
  const jobsControl = toggle(window.hermitStatusControl?.state?.()?.stored?.jobs ?? true, value => window.hermitStatusControl?.setItem?.('jobs', value), '독립 작업 시작·취소 허용');
  const startControl = toggle(window.hermitStatusControl?.state?.()?.stored?.start ?? false, value => window.hermitStatusControl?.setItem?.('start', value), '실행 시작 허용');
  const pipelinesControl = toggle(window.hermitStatusControl?.state?.()?.stored?.pipelines ?? false, value => window.hermitStatusControl?.setItem?.('pipelines', value), '파이프라인 제어 허용');
  // H3 Hermit MCP: 허용(control.json mcp)과 Claude Code·Codex 등록(버튼을 누를 때만 공식 명령으로).
  const mcpControl = toggle(window.hermitStatusControl?.state?.()?.stored?.mcp ?? false, value => window.hermitStatusControl?.setItem?.('mcp', value), 'MCP 서버 허용');
  const mcpSummary = el('span', 'settings-hub-muted', '확인 중…');
  const mcpAdd = el('button', 'ghost', 'Claude Code·Codex에 등록');
  mcpAdd.type = 'button';
  const mcpRemove = el('button', 'ghost', '해제');
  mcpRemove.type = 'button';
  const renderMcp = status => {
    const done = [status?.claude && 'Claude Code', status?.codex && 'Codex'].filter(Boolean);
    mcpSummary.textContent = done.length ? '등록됨: ' + done.join(', ') : '등록 안 됨';
    mcpRemove.hidden = !done.length;
  };
  const refreshMcp = () => api.mcpStatus?.().then(renderMcp).catch(() => { mcpSummary.textContent = '조회 실패'; });
  const runMcp = action => async () => {
    try {
      const res = await api.mcpRegister?.(action);
      const parts = (res?.results ?? []).map(r => r.label + ': ' + (r.skipped === 'not-installed' ? '설치 안 됨' : r.dryRun ? '미리 보기' : r.ok ? (action === 'add' ? '등록함' : '해제함') : '실패'));
      const failed = (res?.results ?? []).some(r => !r.ok && !r.skipped);
      toast('Hermit MCP ' + (action === 'add' ? '등록' : '해제') + ' · ' + parts.join(' · '), { kind: failed ? 'warn' : 'info', timeout: 6000 });
      window.hermitMcpLast = res;
      await refreshMcp();
    } catch (error) { report(error); }
  };
  mcpAdd.onclick = runMcp('add');
  mcpRemove.onclick = runMcp('remove');
  const mcpControls = el('span', 'settings-hub-inline');
  mcpControls.append(mcpSummary, mcpAdd, mcpRemove);
  const controlNote = el('p', 'settings-hub-empty', '');
  // H2: 최근 외부 제어(누가·무엇을·대상·결과)와 범위 토큰. 입력한 글은 기록에 없다.
  // styles.css를 늘리지 않고 기존 muted 글씨에 세로 목록 배치만 준다.
  const auditList = el('div', 'settings-hub-audit');
  const tokenList = el('div', 'settings-hub-audit');
  for (const box of [auditList, tokenList]) box.style.cssText = 'display:grid;gap:2px;max-width:460px;text-align:right';
  const when = at => new Date(at).toLocaleString('ko-KR', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const renderAudit = async () => {
    const [entries, tokens] = await Promise.all([api.controlAudit?.(8) ?? [], api.controlTokens?.() ?? []]);
    auditList.replaceChildren(...(entries.length ? entries.slice().reverse().map(e => el('div', 'settings-hub-muted settings-hub-audit-row',
      when(e.at) + '  ' + e.origin + (e.token ? '(' + e.token + ')' : '') + '  ' + e.op + '  ' + String(e.target ?? '-').slice(0, 24) + '  ' + (e.ok ? 'ok' : '거절 ' + (e.code ?? ''))))
      : [el('div', 'settings-hub-muted', '아직 없음')]));
    const active = tokens.filter(t => t.status === 'active');
    tokenList.replaceChildren(...(active.length ? active.map(t => {
      const line = el('div', 'settings-hub-muted settings-hub-audit-row settings-hub-inline');
      const revoke = el('button', 'ghost', '회수');
      revoke.type = 'button';
      revoke.onclick = async () => { await api.controlTokenRevoke?.(t.id); toast('범위 토큰 ' + t.name + '을(를) 회수했습니다.', { kind: 'info', timeout: 2400 }); renderAudit().catch(report); };
      line.append(el('span', '', t.name + '  ' + t.allow.join(',') + '  ' + (t.project ? t.project.split(/[\\/]/).filter(Boolean).at(-1) : '모든 프로젝트') + '  ~' + when(t.expiresAt)), revoke);
      return line;
    }) : [el('div', 'settings-hub-muted', '없음 (hermit token create로 만듭니다)')]));
  };
  const showControl = state => {
    if (!state?.stored) return;
    externalControl.checked = state.stored.input;
    externalAgents.checked = state.stored.agentPanes;
    jobsControl.checked = state.stored.jobs;
    startControl.checked = state.stored.start;
    pipelinesControl.checked = state.stored.pipelines;
    mcpControl.checked = state.stored.mcp;
    const forced = Object.entries(state.reasons ?? {}).map(([key, why]) => key + ' ← ' + why);
    controlNote.textContent = '창이 꺼져 있어도 적용됩니다(control.json). hermit control로도 바꿀 수 있습니다.' + (forced.length ? ' 환경 변수로 꺼짐: ' + forced.join(', ') : '');
  };
  // 설정 화면은 앱 시작 때 한 번 만들어진다. 열 때마다 control.json·감사 기록·토큰을 다시 읽는다(창 밖 CLI가 바꾼 값).
  const refreshControl = () => { window.hermitStatusControl?.refresh?.()?.then(showControl).catch(() => {}); renderAudit().catch(() => {}); refreshMcp(); };
  window.hermitSettingsControlRefresh = refreshControl;
  refreshControl();
  const skillSummary = el('span', 'settings-hub-muted', '확인 중…');
  const installSkillBtn = el('button', 'ghost', 'Skill 설치');
  installSkillBtn.type = 'button';
  const removeSkillBtn = el('button', 'ghost', '제거');
  removeSkillBtn.type = 'button';
  const renderSkillStatus = list => {
    if (!Array.isArray(list)) { skillSummary.textContent = '지원되지 않음'; return; }
    const done = list.filter(item => item.installed).map(item => item.label);
    skillSummary.textContent = done.length ? '설치됨: ' + done.join(', ') : '미설치';
    removeSkillBtn.hidden = !done.length;
  };
  api.agentSkillStatus?.().then(renderSkillStatus).catch(() => { skillSummary.textContent = '조회 실패'; });
  installSkillBtn.onclick = async () => {
    try {
      const res = await api.agentSkillInstall?.();
      renderSkillStatus(res?.status);
      toast('hermit-orchestrator Skill을 Claude·Codex·agy 경로에 설치했습니다.', { kind: 'info', timeout: 2600 });
    } catch (error) { report(error); }
  };
  removeSkillBtn.onclick = async () => {
    try {
      const res = await api.agentSkillUninstall?.();
      renderSkillStatus(res?.status);
      toast('hermit-orchestrator Skill을 제거했습니다.', { kind: 'info', timeout: 2200 });
    } catch (error) { report(error); }
  };
  const skillControls = el('span', 'settings-hub-inline');
  skillControls.append(skillSummary, installSkillBtn, removeSkillBtn);
  pane.append(card('외부 PowerShell 연결',
    profileRow,
    row('외부 제어 허용', 'hermit agent·send·close로 터미널에 입력을 보내거나 닫습니다. 끄면 상태 읽기·wait만 됩니다(기본).', externalControl),
    row('MCP 서버 허용', 'Claude Code·Codex 안의 에이전트가 hermit_runs·hermit_output·hermit_wait·hermit_input 같은 도구로 터미널을 다룹니다. 입력·시작은 위 허용을 따로 따르고, 자기 터미널에는 입력할 수 없습니다(기본 꺼짐).', mcpControl),
    row('Hermit MCP 등록', 'claude mcp add·codex mcp add로 사용자 범위에 hermit 서버를 넣습니다(누를 때만). 설정 파일을 직접 고치지 않습니다.', mcpControls),
    controlNote,
    advanced(
      row('에이전트 터미널도 허용', '켜면 에이전트가 도는 터미널에도 입력·닫기를 받습니다. 앱 안의 에이전트도 연결 파일을 읽을 수 있어, 켜 두면 한 에이전트가 다른 에이전트의 승인 화면에 입력할 수 있습니다(기본 꺼짐).', externalAgents),
      row('독립 작업 시작·취소 허용', 'hermit job start·submit·approve·cancel을 받습니다. 끄면 목록·조회만 됩니다(기본 켬, 예전과 같음).', jobsControl),
      row('실행 시작 허용', 'hermit run start로 새 Hermit 터미널을 엽니다. 창이 꺼져 있으면 실행 서비스가 띄우고, 창을 켜면 탭으로 받아들입니다(기본 꺼짐).', startControl),
      row('파이프라인 제어 허용', 'hermit pipeline cancel·approve·resume으로 파이프라인·DAG를 다룹니다. 창이 켜져 있어야 합니다(기본 꺼짐).', pipelinesControl),
      row('최근 외부 제어', 'CLI·MCP·범위 토큰이 터미널·파이프라인을 건드린 기록입니다(hermit audit). 입력한 글은 남기지 않습니다.', auditList),
      row('범위 토큰', '스크립트·에이전트에 프로젝트·권한을 좁혀 넘기는 토큰입니다(hermit token). 같은 계정의 프로그램을 막는 보안 경계는 아닙니다.', tokenList),
      row('Hermit 오케스트레이션 Skill', '에이전트가 HERMIT_ENV=1 가드를 확인하고 hermit agent prompt/wait로 협업하도록 공식 SKILL.md를 설치합니다.', skillControls)),
    el('p', 'settings-hub-empty', 'Zellij(0.44 이상, Windows 지원)를 쓰면 hermit zellij가 왼쪽에 상태 목록을 둔 배치를 만듭니다(실험).')));
  // 프리셋 공유(Phase 5, F21): 파이프라인 프리셋·역할, 저장된 배치, 터미널 프로필을 JSON 파일로 내보내고 가져온다.
  const shareBox = el('div', 'settings-hub-inline preset-share');
  const shareChecks = [['pipelines', '파이프라인 프리셋·역할'], ['layouts', '터미널 배치'], ['profiles', '터미널 프로필(환경 변수 제외)']].map(([key, label]) => {
    const box = el('input');
    box.type = 'checkbox';
    box.checked = true;
    box.dataset.include = key;
    const wrap = el('label', 'settings-hub-check');
    wrap.append(box, document.createTextNode(' ' + label));
    shareBox.append(wrap);
    return box;
  });
  const shareExport = el('button', 'ghost', '내보내기…');
  shareExport.type = 'button';
  shareExport.onclick = () => {
    const include = Object.fromEntries(shareChecks.map(box => [box.dataset.include, box.checked]));
    if (!Object.values(include).some(Boolean)) { toast('내보낼 항목을 하나 이상 고르세요.', { kind: 'warn' }); return; }
    window.hermitPresetShare?.exportBundle(include).catch(report);
  };
  const shareImport = el('button', 'ghost', '가져오기…');
  shareImport.type = 'button';
  shareImport.onclick = () => window.hermitPresetShare?.importBundle().then(result => { if (result?.applied) render(); }).catch(report);
  const shareActions = el('span', 'settings-hub-inline');
  shareActions.append(shareExport, shareImport);
  // row()는 <label>이라 안에 체크박스·단추를 여럿 두면 글을 눌러도 첫 체크박스가 바뀐다. 여기서는 div로 둔다.
  const plainRow = (...args) => { const line = row(...args); const div = el('div', line.className); div.append(...line.childNodes); return div; };
  const shareCard = card('프리셋 공유',
    plainRow('담을 항목', '다른 PC나 팀원과 나눌 묶음(JSON)입니다. 배치의 폴더 경로는 그대로 담깁니다.', shareBox),
    plainRow('파일', '가져오면 같은 ID·같은 폴더의 항목은 가져온 것으로 바뀝니다. 가져오기 전에 개수와 실행 파일을 보여 줍니다.', shareActions));
  pane.append(card('닫은 작업',
    row('닫은 작업 자동 아카이브', '고정하지 않은 닫은 작업을 지정한 기간 뒤 아카이브로 옮깁니다.', autoArchiveSelect)),
    card('Markdown 노트', notesFolderRow),
    card('외부 채팅',
      row('채팅 서비스', '채팅으로 보내기(Ctrl+Shift+M) 뒤에 열 주소입니다.', chatTarget),
      row('사용자 지정 주소', '사용자 지정을 고르면 이 주소를 엽니다.', customUrl),
      row('복사하면 바로 열기', '끄면 알림의 단추로 엽니다.', chatOpen),
      row('채팅 주소 연결 묻기', '창으로 돌아왔을 때 클립보드에 채팅 대화 주소가 있으면 지금 작업에 연결할지 묻습니다.', chatDetect)),
    card('저장된 터미널 배치', layouts), shareCard, card('폴더별 도구', tools));
  const gitIdentityCard = buildGitIdentityCard();
  // T26 원격 실행기(SSH): 등록·연결 확인·실행기 설치·최근 원격 실행은 remote-ui.mjs가 만든다.
  pane.append(gitIdentityCard.element, buildRemoteCard(card));
  function render() {
    gitIdentityCard.refresh();
    const nf = window.hermitNotes?.getFolder() || '';
    notesFolderPath.textContent = nf || '미지정 (임시 폴더에 저장됩니다)';
    notesFolderOpen.hidden = !nf;
    const saved = loadToolSettings(layoutKey);
    const keys = Object.keys(saved);
    layouts.replaceChildren(...(keys.length ? keys.map(key => {
      const entry = saved[key];
      const line = el('div', 'settings-hub-row');
      const text = el('span');
      text.append(el('strong', '', entry.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? entry.cwd), el('small', '', entry.cwd + ' · 터미널 ' + layoutSize(entry.tree) + '개'));
      const actions = el('span', 'settings-hub-inline');
      const open = el('button', 'ghost', '열기');
      open.type = 'button';
      open.onclick = () => { dialog.close(); restoreWorkspaceLayout(entry).catch(report); };
      const remove = el('button', 'ghost', '삭제');
      remove.type = 'button';
      remove.onclick = () => { const next = loadToolSettings(layoutKey); delete next[key]; localStorage.setItem(layoutKey, JSON.stringify(next)); render(); };
      actions.append(open, remove);
      line.append(text, actions);
      return line;
    }) : [el('p', 'settings-hub-empty', '저장된 배치가 없습니다. 패널 메뉴(…)의 "현재 배치 저장"으로 만들 수 있습니다.')]));
  }
  return { element: pane, refresh: render };
}

function buildShortcutsPane() {
  const resetAll = el('button', 'ghost', '모두 기본값으로');
  resetAll.type = 'button';
  const pane = section('shortcuts', '단축키 & 상태바', '단축키 칸을 누르고 새 키를 누르면 바뀝니다. Backspace는 끄기, Esc는 취소. 터미널 안의 키는 아래 표를 참고하세요.', resetAll);
  const list = el('div', 'settings-hub-list keymap-list');
  const notes = el('div', 'settings-hub-list');
  const widgets = el('div', 'settings-hub-list');
  pane.append(card('앱 단축키', list), card('터미널 안의 키', notes), card('상태바 위젯', widgets));
  function render() {
    const bindings = window.hermitKeybindings?.list() ?? [];
    const conflicts = window.hermitKeybindings?.conflicts() ?? new Map();
    const groups = [...new Set(bindings.map(binding => binding.group))];
    list.replaceChildren();
    for (const group of groups) {
      list.append(el('div', 'settings-hub-group-label', group));
      for (const binding of bindings.filter(item => item.group === group)) {
        const line = el('div', 'settings-hub-row keymap-row');
        line.dataset.keymapId = binding.id;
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
  // 키 하나를 받아 적는다. 다른 단축키 리스너는 window.keybindingRecording 동안 쉰다.
  function recordKeys(binding, button) {
    button.textContent = '키를 누르세요…';
    button.dataset.recording = 'true';
    window.keybindingRecording = true;
    const finish = () => {
      window.keybindingRecording = false;
      document.removeEventListener('keydown', onKey, true);
      render();
    };
    const onKey = event => {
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
    button.addEventListener('blur', () => { if (window.keybindingRecording) finish(); }, { once: true });
  }
  resetAll.onclick = async () => {
    if (!await confirmAction({ title: '단축키를 모두 기본값으로 되돌릴까요?', confirmLabel: '되돌리기' })) return;
    window.hermitKeybindings.reset();
    render();
  };
  document.addEventListener('hermit-keybindings-change', () => { if (activeTab === 'shortcuts') render(); });
  return { element: pane, refresh: render };
}

function buildNotificationsPane(notificationsFieldset) {
  const pane = section('notifications', '알림 & 업데이트', '');
  if (notificationsFieldset) pane.append(notificationsFieldset);
  const updates = buildNotificationsExtra();
  pane.append(updates.element);
  return { element: pane, refresh: updates.refresh };
}

function buildInstructionsTab() {
  const pane = el('section', 'settings-hub-pane');
  pane.dataset.settingsPane = 'instructions-mcp';
  const instructions = buildInstructionsPane();
  const mcp = buildMcpPane();
  const models = buildAgentModelsCard();
  const policy = buildAgentPolicyCard();
  const handoff = buildHandoffPrefsCard();
  const agents = buildAgentsExtra();
  pane.append(instructions.element, mcp.element, models.element, policy.element, handoff.element, agents.element);
  return { element: pane, refresh: () => { instructions.refresh(); mcp.refresh(); models.refresh(); policy.refresh(); handoff.refresh(); agents.refresh(false); }, dirty: instructions.dirty };
}

// A4: 에이전트별 모델 목록 편집(추가·숨김). 피커의 '목록 편집…'에서 여기로 이동한다(T-D8).
function buildAgentModelsCard() {
  const list = el('div', 'settings-hub-list');
  const box = card('에이전트 모델 목록', el('p', 'settings-hub-muted', '컴포저와 모델 피커에 보이는 항목을 숨기거나 새 모델 ID를 추가합니다. 기본 목록은 언제든 다시 켤 수 있습니다.'), list);
  box.id = 'settings-agent-models';

  function refresh() {
    const agentsApi = window.hermitAgents;
    if (!agentsApi) return;
    const prefs = agentsApi.getModelListPrefs?.() ?? {};
    list.replaceChildren();
    for (const provider of ['claude', 'codex']) {
      const defaults = agentsApi.models?.(provider) ?? [];
      const entry = prefs[provider] ?? { hidden: [], added: [] };
      const hiddenSet = new Set(entry.hidden);
      const group = el('div', 'settings-hub-list');
      group.append(el('strong', '', agentsApi.name(provider)));
      for (const m of defaults) {
        const visible = !hiddenSet.has(m.id);
        group.append(row(
          m.label + ' (' + m.id + ')',
          m.desc || '',
          toggle(visible, on => { agentsApi.setModelHidden(provider, m.id, !on); refresh(); }, `${agentsApi.name(provider)} ${m.label} 표시`)
        ));
      }
      for (const custom of entry.added) {
        const rm = el('button', 'ghost', '삭제');
        rm.type = 'button';
        rm.onclick = () => { agentsApi.removeCustomModel(provider, custom.id); refresh(); };
        group.append(row(custom.label + ' (' + custom.id + ')', custom.desc || '사용자 추가 모델', rm));
      }
      const addForm = document.createElement('div');
      addForm.className = 'settings-hub-row';
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = 64;
      input.placeholder = provider === 'claude' ? '추가할 모델 ID (예: claude-opus-5-5)' : '추가할 모델 ID (예: gpt-5.4-pro)';
      input.setAttribute('aria-label', `${agentsApi.name(provider)} 모델 ID 추가`);
      const addBtn = el('button', 'ghost', '추가');
      addBtn.type = 'button';
      addBtn.onclick = () => {
        const val = input.value.trim();
        if (!val) return;
        agentsApi.addCustomModel(provider, val);
        input.value = '';
        refresh();
      };
      addForm.append(input, addBtn);
      group.append(addForm);
      list.append(group);
    }
  }
  refresh();
  return { element: box, refresh };
}

// U6-A: 역할별 담당(renderer/core/agent-policy.mjs). DAG 노드와 단계형 파이프라인이 담당 CLI·모델·권한을 여기서 정한다.
// 고정한 역할은 한도가 바닥나도 바꾸지 않고 노드를 멈춘다. 고정하지 않은 역할만 아래 순서로 대체한다.
function buildAgentPolicyCard() {
  const seed = () => window.hermitQuotaWatch?.getPrefs?.()?.fallbackOrder ?? null;
  const table = el('table', 'agent-policy-table');
  const fallbackBox = el('div', 'settings-hub-list');
  const box = card('역할별 담당', el('p', 'settings-hub-muted', '노드·단계의 역할마다 쓸 CLI를 정합니다. 우선순위: 계획 카드에서 고른 값 → 이 표 → 리드가 계획에 적은 제안. 고정한 역할은 한도가 바닥나도 바꾸지 않고 멈춥니다.'), table, fallbackBox);
  const providerLabels = [['', '정하지 않음'], ['claude', 'Claude'], ['codex', 'Codex'], ['agy', 'Antigravity']];
  const update = (roleId, patch) => { savePolicy(localStorage, setRoleRule(loadPolicy(localStorage, { seedOrder: seed() }), roleId, patch)); refresh(); };
  function refresh() {
    const policy = loadPolicy(localStorage, { seedOrder: seed() });
    const roles = (window.hermitOrchestrator?.rolesFor?.() ?? []).filter(role => role.kind === 'agent' || !role.kind);
    const ids = [...new Set([...roles.map(role => role.id), ...Object.keys(policy.roles)])];
    const head = el('tr');
    for (const name of ['역할', 'CLI', '모델', '다음 모델', 'effort', '권한', '고정']) head.append(el('th', '', name));
    const rows = ids.map(id => {
      const rule = policy.roles[id] ?? {};
      const title = roles.find(role => role.id === id)?.title;
      const tr = el('tr');
      tr.dataset.role = id;
      const model = el('input', 'agent-policy-model');
      model.value = rule.model ?? '';
      model.placeholder = 'CLI 기본';
      model.setAttribute('aria-label', id + ' 모델');
      model.onchange = () => update(id, { model: model.value.trim() || null });
      // D4: 모델 순서. 앞 모델의 한도가 소진되면 새로 위임하는 노드만 다음 모델로 간다(쉼표로 구분, 최대 5개).
      const chain = el('input', 'agent-policy-model agent-policy-chain');
      chain.value = (rule.models ?? []).join(', ');
      chain.placeholder = '없음';
      chain.title = '모델의 한도가 소진되면 새로 위임하는 노드부터 이 순서로 바꿉니다. 이미 도는 노드는 자기 모델을 유지합니다. 모두 소진되면 아래 대체 순서로 CLI를 바꿉니다.';
      chain.setAttribute('aria-label', id + ' 다음 모델(쉼표로 구분)');
      chain.onchange = () => update(id, { models: chain.value });
      const cells = [
        el('span', '', title ? `${title} (${id})` : id),
        select(providerLabels, rule.provider ?? '', value => update(id, { provider: value || null }), id + ' CLI'),
        model,
        chain,
        select([['', 'CLI 기본'], ...VALID_EFFORT_VALUES.map(value => [value, value])], rule.effort ?? '', value => update(id, { effort: value || null }), id + ' effort'),
        select([['', '기본값 따름'], ...POLICY_PERMISSIONS.map(value => [value, PERMISSION_LABELS[value]])], rule.permission ?? '', value => update(id, { permission: value || null }), id + ' 권한'),
        toggle(Boolean(rule.pinned), value => update(id, { pinned: value }), id + ' 고정')
      ];
      for (const cell of cells) { const td = el('td'); td.append(cell); tr.append(td); }
      return tr;
    });
    table.replaceChildren(head, ...rows);
    const fb = policy.fallback;
    const setFallback = patch => { const next = loadPolicy(localStorage, { seedOrder: seed() }); Object.assign(next.fallback, patch); savePolicy(localStorage, next); refresh(); };
    const orders = [['claude,codex,agy', 'Claude → Codex → Antigravity'], ['codex,claude,agy', 'Codex → Claude → Antigravity'], ['claude,agy,codex', 'Claude → Antigravity → Codex'], ['agy,claude,codex', 'Antigravity → Claude → Codex']];
    const current = fb.order.join(',');
    if (!orders.some(([value]) => value === current)) orders.push([current, fb.order.join(' → ')]);
    const reserve = el('input', 'settings-hub-number');
    reserve.type = 'number';
    Object.assign(reserve, { min: 0, max: 50, step: 1, value: fb.reservePercent });
    reserve.setAttribute('aria-label', '대체 기준 남은 사용량');
    reserve.onchange = () => setFallback({ reservePercent: Number(reserve.value) });
    fallbackBox.replaceChildren(
      row('고정하지 않은 역할 대체', '남은 사용량이 기준 이하이거나 실행이 실패하면 다음 CLI로 바꿉니다. 바꾼 사유는 카드·배너·결과 기록에 남습니다.', toggle(fb.enabled, value => setFallback({ enabled: value }), '고정하지 않은 역할 대체')),
      row('대체 순서', '', select(orders, current, value => setFallback({ order: value.split(',') }), '대체 순서')),
      row('대체 기준(남은 사용량 %)', '상태 바 사용량 기준. 모르면 바꾸지 않습니다.', reserve)
    );
  }
  refresh();
  return { element: box, refresh };
}

function buildHandoffPrefsCard() {
  const box = el('div', 'settings-hub-card');
  const head = el('div', 'settings-hub-card-head');
  head.append(el('strong', '', '한도 소진 시 에이전트 이어받기'));
  const body = el('div', 'settings-hub-list');

  const autoWrap = document.createElement('label');
  autoWrap.className = 'settings-hub-row';
  const autoInput = document.createElement('input');
  autoInput.type = 'checkbox';
  autoInput.id = 'handoff-auto-switch';
  autoWrap.append(autoInput, el('span', '', '사용량 한도 도달 시 여유 있는 다음 에이전트로 자동 전환'));

  const delayRow = el('div', 'settings-hub-row');
  const delaySelect = document.createElement('select');
  delaySelect.id = 'handoff-auto-delay';
  for (const [sec, label] of [[5, '5초'], [8, '8초 (기본)'], [15, '15초']]) delaySelect.append(new Option(label, String(sec)));
  delayRow.append(el('span', '', '자동 전환 카운트다운'), delaySelect);

  const orderRow = el('div', 'settings-hub-row');
  const orderSelect = document.createElement('select');
  orderSelect.id = 'handoff-fallback-order';
  const presets = [
    ['claude,codex,agy', 'Claude → Codex → Antigravity'],
    ['codex,claude,agy', 'Codex → Claude → Antigravity'],
    ['agy,claude,codex', 'Antigravity → Claude → Codex']
  ];
  for (const [val, label] of presets) orderSelect.append(new Option(label, val));
  orderRow.append(el('span', '', '대체 에이전트 우선순위'), orderSelect);

  const promptRow = el('div', 'settings-hub-row');
  const promptSelect = select([['paste', '붙여 넣기만 (기본)'], ['submit', '준비되면 보내기']],
    window.hermitInitialPrompt?.get?.() ?? 'paste', value => window.hermitInitialPrompt?.set?.(value), '이어받은 첫 요청');
  promptSelect.id = 'handoff-initial-prompt';
  promptRow.append(el('span', '', '이어받은 에이전트의 첫 요청 (붙여 넣기만: 확인한 뒤 직접 Enter, 파이프라인 단계는 늘 보냄)'), promptSelect);

  const note = el('p', 'settings-hub-muted', '자동 전환이 꺼져 있어도 한도 도달 시 터미널 상단에 1클릭 전환 배너가 표시됩니다. 전환 후 기존 탭은 그대로 유지됩니다.');

  function persist() {
    window.hermitQuotaWatch?.savePrefs?.({
      autoSwitch: autoInput.checked,
      delaySec: Number(delaySelect.value) || 8,
      fallbackOrder: orderSelect.value.split(',')
    });
    delaySelect.disabled = !autoInput.checked;
  }
  autoInput.onchange = persist;
  delaySelect.onchange = persist;
  orderSelect.onchange = persist;

  function refresh() {
    const p = window.hermitQuotaWatch?.getPrefs?.() ?? { autoSwitch: false, delaySec: 8, fallbackOrder: ['claude', 'codex', 'agy'] };
    autoInput.checked = Boolean(p.autoSwitch);
    delaySelect.value = [5, 8, 15].includes(p.delaySec) ? String(p.delaySec) : '8';
    delaySelect.disabled = !autoInput.checked;
    const key = (p.fallbackOrder ?? []).join(',');
    orderSelect.value = presets.some(([v]) => v === key) ? key : 'claude,codex,agy';
    promptSelect.value = window.hermitInitialPrompt?.get?.() ?? 'paste';
  }

  body.append(autoWrap, delayRow, orderRow, promptRow, note);
  box.append(head, body);
  refresh();
  return { element: box, refresh };
}

// CLI 진단(Phase 5): 이번 실행에서 에이전트별로 실행을 몇 번 열었고 상태 알림(Hook)을 몇 번 받았는지 센다(앱 시작부터).
const agentActivity = {};
const seenRuns = new Set();
const activityOf = id => agentActivity[id] ??= { runs: 0, hooks: 0, lastHookAt: 0 };
document.addEventListener('hermit-agent-hook', event => {
  const provider = String(event.detail?.event ?? '').split('-')[0];
  if (!window.hermitAgents?.isAgent(provider)) return;
  const entry = activityOf(provider);
  entry.hooks++;
  entry.lastHookAt = Date.now();
});
api.onRunUpdate?.(run => {
  if (!run?.id || seenRuns.has(run.id) || !window.hermitAgents?.isAgent(run.agent)) return;
  seenRuns.add(run.id);
  activityOf(run.agent).runs++;
});
window.hermitAgentActivity = () => JSON.parse(JSON.stringify(agentActivity));

// 진단에 넘길 실행 파일: 사용자 에이전트 프로필의 실행 파일과 터미널 열기에서 직접 고른 에이전트 실행 파일.
// G1·G3: 내 이메일 목록(잔디의 신원)과 지금 저장소의 기대 이메일(커밋 이메일 규칙, 경고만).
function buildGitIdentityCard() {
  const emails = el('textarea', 'settings-hub-text');
  emails.rows = 2;
  emails.spellcheck = false;
  emails.placeholder = 'me@example.com, 12345+me@users.noreply.github.com';
  emails.setAttribute('aria-label', '내 이메일 목록');
  emails.onchange = () => {
    const prefs = loadIdentityPrefs();
    prefs.emails = normalizeEmails(emails.value);
    saveIdentityPrefs(prefs);
    emails.value = prefs.emails.join(', ');
  };
  const expected = el('input', 'settings-hub-text');
  expected.type = 'email';
  expected.spellcheck = false;
  expected.placeholder = '비워 두면 검사하지 않음';
  expected.setAttribute('aria-label', '이 저장소의 기대 이메일');
  const repoLabel = el('small', 'settings-hub-muted');
  let root = '';
  expected.onchange = () => {
    if (!root) return;
    try { setExpectedEmail(root, expected.value); }
    catch (error) { toast(error.message, { kind: 'warn' }); expected.value = expectedEmailFor(root); }
  };
  const box = card('Git 계정과 신원',
    row('내 이메일 목록', '잔디(활동)에서 내 커밋으로 셀 이메일입니다. noreply 주소도 넣으세요. 저장소의 user.email은 따로 넣지 않아도 셉니다.', emails),
    row('이 저장소의 기대 이메일', '커밋 상자에서 user.email이 이 값과 다르면 경고만 합니다(막지 않음).', expected),
    repoLabel);
  box.dataset.settingsCard = 'git-identity';
  async function refresh() {
    emails.value = loadIdentityPrefs().emails.join(', ');
    const cwd = activeWorkspaceCwd();
    root = '';
    expected.disabled = true;
    repoLabel.textContent = cwd ? '저장소 확인 중…' : '열린 저장소가 없습니다.';
    if (!cwd || !api.gitIdentity) return;
    try {
      const found = await api.gitIdentity(cwd, {});
      if (!found?.repository) { repoLabel.textContent = 'Git 저장소가 아닙니다: ' + cwd; return; }
      root = found.root;
      expected.disabled = false;
      expected.value = expectedEmailFor(root);
      repoLabel.textContent = '저장소: ' + root + ' · 지금 user.email: ' + (found.commit?.email ?? '없음') + (found.commit?.emailScope ? ' (' + found.commit.emailScope + ')' : '');
    } catch { repoLabel.textContent = '신원을 확인하지 못했습니다.'; }
  }
  return { element: box, refresh };
}

function diagnoseProfiles() {
  const list = (window.hermitProfiles?.list() ?? []).filter(profile => !profile.builtIn && window.hermitAgents?.isAgent(profile.launcher) && profile.executable)
    .map(profile => ({ name: profile.name, launcher: profile.launcher, executable: profile.executable }));
  for (const id of window.hermitAgents?.ids ?? []) {
    const file = localStorage.getItem('agent-exe-' + id);
    if (file) list.push({ name: '직접 고른 실행 파일', launcher: id, executable: file });
  }
  return list;
}

function buildAgentsExtra() {
  const box = el('div', 'settings-hub-card agent-diagnose');
  const head = el('div', 'settings-hub-card-head');
  head.append(el('strong', '', '에이전트 CLI 진단'));
  const refreshBtn = el('button', 'ghost', '다시 확인');
  refreshBtn.type = 'button';
  head.append(refreshBtn);
  const body = el('div', 'settings-hub-list');
  box.append(head, body);
  const ago = at => { const minutes = Math.round((Date.now() - at) / 60000); return minutes < 1 ? '방금' : minutes < 60 ? minutes + '분 전' : Math.floor(minutes / 60) + '시간 전'; };
  function agentRow(row) {
    const line = el('details', 'settings-hub-row agent-diagnose-row');
    line.dataset.agent = row.id;
    line.dataset.verdict = row.verdict.state;
    const summary = el('summary');
    const badge = el('span', 'settings-hub-badge', row.verdict.label + (row.installed && row.version ? ' · ' + row.version : ''));
    badge.dataset.state = row.verdict.state === 'ok' ? 'ok' : row.verdict.state === 'missing' ? 'muted' : 'warn';
    summary.append(el('strong', '', row.name), badge);
    const facts = el('dl', 'agent-diagnose-facts');
    const fact = (label, value) => { facts.append(el('dt', '', label), el('dd', '', value)); };
    if (row.verdict.detail) fact('판정', row.verdict.detail);
    fact('실행 파일', row.installed ? `${row.file} (${row.source})` : '찾지 못함');
    for (const profile of row.profiles) fact('프로필 · ' + profile.name, profile.ok ? `${profile.file} · ${profile.version}` : profile.file + ' · 실행 안 됨');
    fact('로그인', (row.auth ? row.auth.detail + ' · ' : '') + '확인 방법: ' + row.methods.auth);
    const hook = row.hook;
    fact('상태 알림(Hook)', row.methods.hook + ` · 이번 실행 ${hook.runs}번 실행, 알림 ${hook.received}번` + (hook.lastAt ? ' (마지막 ' + ago(hook.lastAt) + ')' : ''));
    fact('대화 재개', row.methods.resume);
    line.append(summary, facts);
    return line;
  }
  async function refresh(force = false) {
    refreshBtn.disabled = true;
    body.replaceChildren(el('p', 'settings-hub-empty', '설치된 도구를 확인하는 중…'));
    try {
      const [report, status, capsList] = await Promise.all([
        api.agentDiagnose({ refresh: force, profiles: diagnoseProfiles(), activity: window.hermitAgentActivity() }).catch(() => null),
        api.onboardingStatus(force).catch(() => null),
        Promise.all(['claude', 'codex', 'agy'].map(id => api.agentCapabilities?.(id, { refresh: force }).catch(() => null)))
      ]);
      const rows = (report?.rows ?? []).map(agentRow);
      const validCaps = (capsList ?? []).filter(c => c?.installed);
      if (validCaps.length) {
        const capWrap = el('div', 'settings-hub-cap-table');
        const capTitle = el('strong', '', 'CLI 지원 표 (--help 실측)');
        capWrap.append(capTitle);
        const fmt = v => (v === true ? '지원' : v === false ? '미지원' : '확인 불가');
        for (const c of validCaps) {
          const line = el('div', 'settings-hub-row');
          const detail = [
            `모델: ${c.model?.supported === true ? c.model.flag : fmt(c.model?.supported)}`,
            `추론: ${c.effort?.supported === true ? (c.effort.key ? `${c.effort.flag} ${c.effort.key}` : c.effort.flag) + (c.effort.values?.length ? ` (${c.effort.values.join(', ')})` : '') : fmt(c.effort?.supported)}`,
            `권한: ${c.permissionModes?.supported === true ? (c.permissionModes.values?.join(', ') || c.permissionModes.flag) : fmt(c.permissionModes?.supported)}`
          ].join(' · ');
          line.append(el('span', '', `${c.provider} ${c.version || ''}`.trim()), el('small', '', detail));
          capWrap.append(line);
        }
        rows.push(capWrap);
      }
      if (status?.github) {
        const line = el('div', 'settings-hub-row');
        const badge = el('span', 'settings-hub-badge', !status.github.installed ? '설치되지 않음' : status.github.loggedIn ? (status.github.user ?? '로그인됨') : '로그인 필요');
        badge.dataset.state = status.github.installed && status.github.loggedIn ? 'ok' : 'muted';
        line.append(el('strong', '', 'GitHub CLI'), badge);
        rows.push(line);
      }
      body.replaceChildren(...(rows.length ? rows : [el('p', 'settings-hub-empty', '도구 상태를 확인하지 못했습니다.')]));
      if (rows.length) body.append(el('p', 'settings-hub-empty', '줄을 누르면 실행 파일 위치·로그인 확인 방법·상태 알림 연결·대화 재개 방식을 봅니다. 일반 셸은 에이전트 없이 실행됩니다.'));
    } finally { refreshBtn.disabled = false; }
  }
  refreshBtn.onclick = () => refresh(true);
  return { element: box, refresh };
}

const builders = {};
const dirtyChecks = [];

function selectTab(tabId, focus = false) {
  if (!TABS.some(tab => tab.id === tabId)) return;
  activeTab = tabId;
  for (const [id, btn] of navButtons) {
    btn.setAttribute('aria-selected', String(id === tabId));
    btn.autofocus = id === tabId;
    btn.tabIndex = id === tabId ? 0 : -1;
  }
  for (const [id, elements] of panes) for (const node of elements) node.hidden = id !== tabId;
  const scrollBody = dialog.querySelector('.settings-hub-body');
  if (scrollBody) scrollBody.scrollTop = 0;
  if (focus) navButtons.get(tabId)?.focus();
  if (dialog?.open) builders[tabId]?.refresh?.();
}

function refreshActiveTab() { builders[activeTab]?.refresh?.(); }

function initSettingsHub() {
  if (!dialog || !form || dialog.classList.contains('settings-hub')) return;
  dialog.classList.add('settings-hub');
  const notificationsFieldset = form.elements['notifications']?.closest('fieldset');
  // 실행 서비스(실험) 묶음은 예전에 탭 묶음 위에 그대로 남아 설정 창 높이의 3분의 1을 차지했다. 작업공간 탭으로 옮긴다.
  const serviceFieldset = form.elements['execution-service']?.closest('fieldset');
  const actionsBar = form.querySelector(':scope > .actions');
  const shell = el('div', 'settings-hub-shell');
  const nav = el('nav', 'settings-hub-nav');
  nav.setAttribute('role', 'tablist');
  nav.setAttribute('aria-label', '설정 분류');
  nav.setAttribute('aria-orientation', 'vertical');
  const searchInput = el('input', 'settings-hub-search');
  searchInput.id = 'settings-hub-search';
  searchInput.type = 'search';
  searchInput.placeholder = '설정 검색…';
  searchInput.setAttribute('aria-label', '설정 검색');
  nav.append(searchInput);

  for (const tab of TABS) {
    const btn = el('button', 'settings-hub-tab', tab.label);
    btn.type = 'button';
    btn.dataset.settingsTab = tab.id;
    btn.setAttribute('role', 'tab');
    btn.onclick = () => {
      if (searchInput.value) { searchInput.value = ''; applySettingsSearch(''); }
      selectTab(tab.id);
    };
    navButtons.set(tab.id, btn);
    nav.append(btn);
  }
  // 세로 탭 목록: 위아래 화살표, Home·End로 옮긴다.
  nav.addEventListener('keydown', event => {
    const ids = TABS.map(tab => tab.id);
    const index = ids.indexOf(activeTab);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: ids.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectTab(ids[(next + ids.length) % ids.length], true);
  });
  const body = el('div', 'settings-hub-body');
  body.setAttribute('role', 'tabpanel');
  const add = (id, built) => {
    builders[id] = built;
    panes.set(id, [built.element]);
    body.append(built.element);
    if (built.dirty) dirtyChecks.push(built.dirty);
  };
  add('appearance', buildAppearancePane());
  add('terminal', buildTerminalPane());
  add('profiles', buildProfilesPane());
  add('workspace', buildWorkspacePane(serviceFieldset));
  add('instructions', buildInstructionsTab());
  add('notifications', buildNotificationsPane(notificationsFieldset));
  add('shortcuts', buildShortcutsPane());
  shell.append(nav, body);

  function applySettingsSearch(raw) {
    // C7: 동의어로 넓힌 검색어 묶음(하나라도 맞으면 보인다). 행의 data-search-keywords도 함께 본다.
    const alternatives = settingsQueryAlternatives(raw);
    const tokens = alternatives[0] ?? [];
    for (const [id, elements] of panes) {
      for (const paneEl of elements) {
        const rows = paneEl.querySelectorAll('.settings-hub-row, .app-setting-row');
        const cards = paneEl.querySelectorAll('.settings-hub-card, fieldset');
        const folds = paneEl.querySelectorAll('.settings-hub-advanced');
        if (!tokens.length) {
          for (const r of rows) r.hidden = false;
          for (const c of cards) c.hidden = false;
          for (const box of folds) { box.hidden = false; if (box.dataset.searchOpened) { box.open = false; delete box.dataset.searchOpened; } }
          paneEl.hidden = id !== activeTab;
          continue;
        }
        let anyInPane = false;
        for (const r of rows) {
          const cardHead = r.closest('.settings-hub-card, fieldset')?.querySelector('.settings-hub-card-head, legend')?.textContent ?? '';
          const ariaLabels = [...r.querySelectorAll('[aria-label]')].map(n => n.getAttribute('aria-label')).join(' ');
          const haystack = ((r.textContent ?? '') + ' ' + cardHead + ' ' + ariaLabels + ' ' + (r.dataset.searchKeywords ?? '')).toLowerCase();
          const hit = matchesSettingsQuery(haystack, alternatives);
          r.hidden = !hit;
          if (hit) anyInPane = true;
        }
        // 접힌 '고급'에서 찾았으면 펼쳐 보이고, 검색을 지우면 다시 접는다.
        for (const box of folds) {
          box.hidden = ![...box.querySelectorAll('.settings-hub-row')].some(r => !r.hidden);
          if (!box.hidden && !box.open) { box.open = true; box.dataset.searchOpened = 'true'; }
        }
        for (const c of cards) {
          const cardRows = [...c.querySelectorAll('.settings-hub-row, .app-setting-row')];
          if (!cardRows.length) {
            c.hidden = !matchesSettingsQuery(c.textContent ?? '', alternatives);
          } else c.hidden = !cardRows.some(r => !r.hidden);
          if (!c.hidden) anyInPane = true;
        }
        paneEl.hidden = !anyInPane;
      }
    }
  }
  searchInput.addEventListener('input', () => applySettingsSearch(searchInput.value));

  // 화이트리스트 설정 JSON 내보내기 / 가져오기 (백업·기기 간 동기화)
  const backupKeys = [
    'hermit-terminal-config-v1', 'hermit-ricing-v1', 'hermit-prefix-v1', 'hermit-keybindings-v1',
    'hermit-snippets-v1', 'hermit-space-meta-v1', 'hermit-terminal-list-v1', 'hermit-profiles-v1', 'hermit-watchers-v1'
  ];
  const exportBtn = el('button', 'ghost settings-backup-btn', '설정 내보내기');
  exportBtn.type = 'button';
  exportBtn.title = '터미널·라이싱·단축키·스니펫 설정을 JSON으로 복사합니다';
  exportBtn.onclick = async () => {
    const payload = { version: 1, exportedAt: new Date().toISOString(), values: {} };
    for (const key of backupKeys) {
      const val = localStorage.getItem(key);
      if (val !== null) payload.values[key] = val;
    }
    try {
      await api.copy(JSON.stringify(payload, null, 2));
      toast('설정 JSON을 클립보드에 복사했습니다.', { kind: 'info', timeout: 2200 });
    } catch (error) { report(error); }
  };
  const importBtn = el('button', 'ghost settings-backup-btn', '설정 가져오기…');
  importBtn.type = 'button';
  importBtn.onclick = () => {
    const content = toolDialog('설정 JSON 가져오기');
    const note = el('p', 'tool-muted', '내보낸 Hermit 설정 JSON을 붙여 넣고 적용을 누르세요.');
    const area = el('textarea', 'settings-hub-text');
    area.rows = 10;
    area.spellcheck = false;
    area.placeholder = '{ "version": 1, "values": { ... } }';
    const applyBtn = el('button', 'primary', '가져오기 적용');
    applyBtn.type = 'button';
    applyBtn.onclick = () => {
      try {
        const parsed = JSON.parse(area.value);
        const values = parsed?.values && typeof parsed.values === 'object' ? parsed.values : null;
        if (!values) throw new Error('올바른 Hermit 설정 JSON 형식이 아닙니다.');
        let applied = 0;
        for (const key of backupKeys) {
          if (typeof values[key] === 'string') {
            localStorage.setItem(key, values[key]);
            applied++;
          }
        }
        if (!applied) throw new Error('적용할 수 있는 설정 항목이 없습니다.');
        window.hermitRicing?.apply?.();
        window.hermitTerminalConfig?.applyAll?.();
        refreshActiveTab();
        byId('workbench-tools-dialog')?.close();
        toast(applied + '개 설정 항목을 복원했습니다. (일부 항목은 재시작 시 완전 반영)', { kind: 'info', timeout: 3000 });
      } catch (error) {
        toast('설정 가져오기 실패: ' + (error.message || error), { kind: 'warn', timeout: 3000 });
      }
    };
    content.append(note, area, applyBtn);
  };
  if (actionsBar) {
    actionsBar.prepend(exportBtn, importBtn);
    form.insertBefore(shell, actionsBar);
  } else form.append(shell);
  selectTab('appearance');
  // 대화상자가 열릴 때 지금 탭의 내용을 새로 읽는다.
  new MutationObserver(() => {
    if (!dialog.open) return;
    if (searchInput.value) { searchInput.value = ''; applySettingsSearch(''); }
    navButtons.get(activeTab)?.focus({ preventScroll: true });
    body.scrollTop = 0;
    refreshActiveTab();
  }).observe(dialog, { attributes: true, attributeFilter: ['open'] });
  // 저장하지 않은 지침 편집이 있으면 닫기 전에 확인한다.
  dialog.addEventListener('cancel', async event => {
    if (!dirtyChecks.some(check => check())) return;
    event.preventDefault();
    if (await confirmAction({ title: '저장하지 않은 변경이 있습니다', result: '지침 파일에서 고친 내용이 사라집니다.', confirmLabel: '버리고 닫기', danger: true })) dialog.close();
  });
}

initSettingsHub();

window.openTerminalSettings = () => { openAppSettings(); selectTab('terminal'); };
window.hermitSettingsHub = {
  selectTab,
  refresh: refreshActiveTab,
  currentTab: () => activeTab,
  tabs: TABS.map(tab => tab.id)
};
