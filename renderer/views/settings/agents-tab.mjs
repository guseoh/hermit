// 설정 허브: 지침 & MCP · 에이전트 모델·역할·인계·CLI 진단 · Git 신원 카드(renderer/views/settings/agents-tab.mjs).
import { loadPolicy, savePolicy, setRoleRule, POLICY_PERMISSIONS, PERMISSION_LABELS } from '../../core/agent-policy.mjs';
import efforts from '../../core/efforts.cjs';
import { loadIdentityPrefs, saveIdentityPrefs, normalizeEmails, expectedEmailFor, setExpectedEmail } from '../../git/identity-prefs.mjs';
import { el, activeWorkspaceCwd, card, onPage, row, toggle, select } from './controls.mjs';
import { agoText } from '../../core/time-format.mjs';
import { setSuggestionsOn, suggestionsOn } from '../prompt-suggestion.mjs';
import { overviewOn, setOverviewOn } from '../chat-overview.mjs';
import { setTalkEnabled, talkEnabled } from '../talk-link.mjs';

let instructionsState = { cwd: null, items: [], selectedPath: null, original: '', loading: false };
let mcpState = { cwd: null, servers: [], sources: [], loading: false };

// CLI 진단(Phase 5): 이번 실행에서 에이전트별로 실행을 몇 번 열었고 상태 알림(Hook)을 몇 번 받았는지 센다(앱 시작부터).
const agentActivity = {};
const seenRuns = new Set();
const activityOf = id => agentActivity[id] ??= { runs: 0, hooks: 0, lastHookAt: 0 };
if (typeof document !== 'undefined') {
  document.addEventListener('hermit-agent-hook', event => {
    const detail = event instanceof CustomEvent ? event.detail : null;
    const provider = String(detail?.event ?? '').split('-')[0];
    if (!window.hermitAgents?.isAgent(provider)) return;
    const entry = activityOf(provider);
    entry.hooks++;
    entry.lastHookAt = Date.now();
  });
}
if (typeof api !== 'undefined') {
  api.onRunUpdate?.(run => {
    if (!run?.id || seenRuns.has(run.id) || !window.hermitAgents?.isAgent(run.agent)) return;
    seenRuns.add(run.id);
    activityOf(run.agent).runs++;
  });
}
if (typeof window !== 'undefined') {
  // 끊김은 터미널마다 다르다. 에이전트별로 합치면 하나만 끊겨도 정상으로 보인다(core/hook-health.mjs).
  window.hermitAgentActivity = () => {
    const out = JSON.parse(JSON.stringify(agentActivity));
    for (const item of typeof terminalItems === 'function' ? terminalItems() : []) {
      if (item.hookTrouble && window.hermitAgents?.isAgent(item.agent)) ((out[item.agent] ??= { runs: 0, hooks: 0, lastHookAt: 0 }).troubled ??= []).push({ name: window.hermitSidePanel?.title(item) ?? item.name, why: item.hookTrouble.why });
    }
    return out;
  };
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
    saveBtn.disabled = saving || !instructionsState.selectedPath || instructionsState.loading || textarea.value === instructionsState.original;
  }

  const dirty = () => !!instructionsState.selectedPath && !textarea.disabled && textarea.value !== instructionsState.original;

  let fileRequest = 0;
  let listRequest = 0;
  let saving = false;
  async function selectFile(item) {
    if (saving || (dirty() && item.path === instructionsState.selectedPath)) return;
    const request = ++fileRequest;
    if (item.path !== instructionsState.selectedPath && dirty() && !await confirmAction({
      title: '저장하지 않은 변경이 있습니다', target: instructionsState.selectedPath,
      result: '다른 파일을 열면 이 파일에서 고친 내용이 사라집니다.', confirmLabel: '버리고 열기', danger: true
    })) {
      for (const btn of fileList.querySelectorAll('button[data-file-path]')) btn.setAttribute('aria-selected', String(btn.dataset.filePath === instructionsState.selectedPath));
      return;
    }
    if (request !== fileRequest || saving) return;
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
      if (request !== fileRequest) return;
      instructionsState.original = result.content ?? '';
      textarea.value = instructionsState.original;
      textarea.disabled = !result.writable;
      setFeedback(result.exists ? `${result.size}바이트` : '아직 파일이 없습니다. 내용을 입력하고 저장하면 생성됩니다.');
      updateSaveState();
    } catch (error) {
      if (request !== fileRequest) return;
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
    saving = true;
    const savedText = textarea.value;
    setFeedback('저장하는 중…');
    try {
      const result = await api.agentHubWrite(instructionsState.cwd, instructionsState.selectedPath, savedText);
      instructionsState.original = savedText;
      const target = instructionsState.items.find(item => item.path === instructionsState.selectedPath);
      if (target) { target.exists = true; target.size = result.size; }
      renderFileList();
      setFeedback(`저장함 (${result.size}바이트)`);
      updateSaveState();
    } catch (error) {
      setFeedback(error.message || String(error), true);
      updateSaveState();
    } finally { saving = false; updateSaveState(); }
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
    if (saving || dirty()) {
      setFeedback('열려 있는 지침을 저장한 뒤 대상 폴더를 새로고침하세요.');
      return;
    }
    const request = ++listRequest;
    ++fileRequest;
    instructionsState.loading = true;
    refreshBtn.disabled = true;
    const cwd = activeWorkspaceCwd();
    try {
      const result = await api.agentHubInstructions(cwd);
      if (request !== listRequest || dirty() || saving) return;
      instructionsState.cwd = cwd;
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
      if (request === listRequest) setFeedback(error.message || String(error), true);
    } finally {
      if (request === listRequest) {
        instructionsState.loading = false;
        refreshBtn.disabled = false;
        updateSaveState();
      }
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
          const itemCard = el('div', 'settings-hub-mcp-card');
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
          const details = el('details', 'settings-hub-mcp-detail');
          const count = server.envKeys?.length ?? 0;
          details.append(el('summary', '', count ? '연결 정보 · 환경 변수 ' + count + '개' : '연결 정보'), target);
          itemCard.append(top, details);
          if (server.envKeys?.length) {
            details.append(el('div', 'settings-hub-muted', '환경 변수: ' + server.envKeys.join(', ')));
          }
          list.append(itemCard);
        }
      }

      if (mcpState.sources.length) {
        sourcesBox.append(el('div', 'settings-hub-group-label', '탐색한 설정 파일'));
        for (const src of mcpState.sources) {
          const line = el('div', 'settings-hub-row');
          const left = el('div');
          left.append(el('strong', '', src.source), el('small', 'settings-hub-mono', src.path));
          const stateText = src.error ? '오류: ' + src.error : src.exists ? `서버 ${src.count}개` : '파일 없음';
          const badge = el('span', 'settings-hub-badge', stateText);
          badge.dataset.state = src.error ? 'error' : src.exists ? 'ok' : 'muted';
          line.append(left, badge);
          sourcesBox.append(line);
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

function buildAgentModelsCard() {
  const list = el('div', 'settings-hub-list');
  const box = card('에이전트 모델 목록', el('p', 'settings-hub-muted', '컴포저와 모델 피커에 보이는 항목을 숨기거나 새 모델 ID를 추가합니다. 기본 목록은 언제든 다시 켤 수 있습니다.'), list);
  box.id = 'settings-agent-models';
  const expanded = new Set(['claude']);
  const drafts = new Map(), catalogs = new Map();
  async function load(provider) {
    if (catalogs.has(provider)) return;
    catalogs.set(provider, { note: '모델 목록을 확인하는 중입니다.' });
    refresh();
    const result = await Promise.resolve(window.workbench?.modelCatalog?.(provider, false)).catch(() => null);
    if (result?.models?.length) catalogs.set(provider, { models: result.models, note: result.source === 'fallback' ? '새로 읽지 못해 지난번 목록을 보입니다.' : '' });
    else catalogs.set(provider, { note: '모델 목록을 읽지 못했습니다. 설치와 로그인을 확인하세요.' });
    refresh();
  }

  function refresh() {
    const agentsApi = window.hermitAgents;
    if (!agentsApi) return;
    const prefs = agentsApi.getModelListPrefs?.() ?? {};
    list.replaceChildren();
    for (const provider of ['claude', 'codex']) {
      // 묶음 안에 목록이 없는 CLI(Codex)는 펼칠 때 CLI에 묻는다. 고르는 창과 같은 목록이다.
      const read = catalogs.get(provider), fixed = agentsApi.models?.(provider) ?? [];
      const defaults = fixed.length ? fixed : (read?.models ?? []).filter(model => !model.removed);
      const entry = prefs[provider] ?? { hidden: [], added: [] };
      const hiddenSet = new Set(entry.hidden);
      const group = el('details', 'settings-model-provider settings-hub-advanced');
      group.open = expanded.has(provider);
      const total = defaults.filter(model => !hiddenSet.has(model.id)).length + entry.added.length;
      const known = fixed.length || read?.models;
      group.append(el('summary', '', agentsApi.name(provider) + (known ? ' · 표시 ' + total + '개' : ' · 펼치면 CLI 목록을 읽습니다')));
      if (!fixed.length && read?.note) group.append(el('p', 'settings-hub-muted', read.note));
      group.ontoggle = () => {
        if (!group.isConnected || group.dataset.searchOpened) return;
        if (group.open) { expanded.add(provider); if (!fixed.length) load(provider); }
        else expanded.delete(provider);
      };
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
      input.value = drafts.get(provider) ?? '';
      input.oninput = () => drafts.set(provider, input.value);
      input.placeholder = provider === 'claude' ? '추가할 모델 ID (예: claude-opus-5-5)' : '추가할 모델 ID (예: gpt-5.4-pro)';
      input.setAttribute('aria-label', `${agentsApi.name(provider)} 모델 ID 추가`);
      const addBtn = el('button', 'ghost', '추가');
      addBtn.type = 'button';
      addBtn.onclick = () => {
        const val = input.value.trim();
        if (!val) return;
        agentsApi.addCustomModel(provider, val);
        drafts.delete(provider);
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
        select([['', 'CLI 기본'], ...efforts.effortLevels(rule.provider).map(value => [value, efforts.effortLabel(value)])], rule.effort ?? '', value => update(id, { effort: value || null }), id + ' effort'),
        select([['', '기본값 따름'], ...POLICY_PERMISSIONS.map(value => [value, id === 'review' && value === 'default' ? 'CLI 기본 (Codex는 읽기 전용)' : PERMISSION_LABELS[value]])], rule.permission ?? '', value => update(id, { permission: value || null }), id + ' 권한'),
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

// 대화 연결(명세 6절 B-4, 7절 F-1). 새로 여는 채팅부터 바뀐다.
function buildTalkCard() {
  const codex = row('Codex', '승인할 일을 대화 안에서 묻고, 일하는 중에도 글을 끼워 넣을 수 있습니다. 리드 채팅에는 쓰지 않습니다.', toggle(talkEnabled('codex'), on => setTalkEnabled('codex', on), 'Codex 채팅에서 일하는 중에 묻고 끼워 넣기'));
  codex.id = 'settings-codex-talk';
  const agy = row('Antigravity', 'agy가 승인을 물으면 대화 안에서 답하고, 지난 대화를 이어 엽니다. 무엇을 물을지는 agy의 권한 설정을 따릅니다.', toggle(talkEnabled('agy'), on => setTalkEnabled('agy', on), 'Antigravity 채팅에서 일하는 중에 묻기'));
  agy.id = 'settings-agy-talk';
  return { element: card('일하는 중에 묻는 채팅 (실험)', codex, agy, el('p', 'settings-hub-muted', '새로 여는 채팅부터 바뀌고, 끄면 지금 방식으로 돌아갑니다.')), rows: { codex, agy } };
}

// 다음 요청부터 바로 바뀐다. 터미널에서 직접 띄운 Claude Code의 제안은 CLI 설정을 따르므로 여기서 다루지 않는다.
function buildSuggestionCard() {
  const line = row('Claude', '답이 끝나면 다음에 할 만한 요청을 입력칸에 흐리게 보입니다. Tab으로 채우고, 보내기는 직접 누릅니다. 사용량이 약간 늘어납니다.', toggle(suggestionsOn(), setSuggestionsOn, 'Claude 채팅의 프롬프트 제안'));
  line.id = 'settings-prompt-suggestions';
  return { element: card('프롬프트 제안', line, el('p', 'settings-hub-muted', '대화의 두 번째 답부터 나옵니다. Codex와 Antigravity는 이 기능이 없습니다.')), line };
}

function buildOverviewCard() {
  const line = row('개요 카드', '오른쪽 패널이 닫혀 있고 글 옆이 비었을 때, 답할 것·할 일·바뀐 파일·검사·PR을 대화 옆에 보입니다.', toggle(overviewOn(), setOverviewOn, '대화 옆 개요 카드'));
  line.id = 'settings-chat-overview';
  return { element: card('대화 옆 개요', line), line };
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

export function buildGitIdentityCard() {
  const emails = el('div', 'settings-hub-inline');
  const account = el('select');
  account.ariaLabel = '수정할 내 이메일';
  const address = el('input', 'settings-hub-text');
  address.type = 'email';
  address.placeholder = 'me@example.com';
  address.ariaLabel = '선택한 이메일';
  const saveEmail = el('button', 'ghost', '저장');
  const removeEmail = el('button', 'ghost', '삭제…');
  removeEmail.type = saveEmail.type = 'button';
  const showAddress = () => {
    address.value = account.value;
    removeEmail.disabled = !account.value;
    saveEmail.textContent = account.value ? '변경' : '추가';
  };
  const renderAccounts = preferred => {
    const values = loadIdentityPrefs().emails;
    account.replaceChildren(...values.map(value => new Option(value, value)), new Option('새 이메일', ''));
    account.value = values.includes(preferred) ? preferred : values[0] || '';
    showAddress();
  };
  account.onchange = showAddress;
  saveEmail.onclick = () => {
    const prefs = loadIdentityPrefs();
    const candidate = address.value.trim();
    if (normalizeEmails([candidate]).length !== 1) return toast('유효한 이메일 한 개를 입력하세요.', { kind: 'warn' });
    const index = prefs.emails.indexOf(account.value);
    if (account.value && index === -1) return renderAccounts();
    if (index === -1 && prefs.emails.length >= 20) return toast('이메일은 최대 20개까지 저장할 수 있습니다.', { kind: 'warn' });
    if (prefs.emails.some((email, i) => i !== index && email.toLowerCase() === candidate.toLowerCase())) return toast('이미 등록한 이메일입니다.', { kind: 'warn' });
    prefs.emails[index === -1 ? prefs.emails.length : index] = candidate;
    saveIdentityPrefs(prefs);
    renderAccounts(candidate);
  };
  removeEmail.onclick = async () => {
    const selected = account.value;
    if (!selected || !await confirmAction({ title: '내 이메일 목록에서 1개를 뺄까요?', target: selected,
      result: '활동 집계에서 제외됩니다. 다시 추가할 수 있으며 저장소의 Git 신원은 유지됩니다.', confirmLabel: '목록에서 제거' })) return;
    if (account.value !== selected) return;
    const prefs = loadIdentityPrefs();
    prefs.emails = prefs.emails.filter(value => value !== selected);
    saveIdentityPrefs(prefs);
    renderAccounts();
  };
  emails.append(account, address, saveEmail, removeEmail);
  const expected = el('input', 'settings-hub-text');
  expected.type = 'email';
  expected.spellcheck = false;
  expected.placeholder = '비워 두면 검사하지 않음';
  expected.setAttribute('aria-label', '이 저장소의 기대 이메일');
  const repoLabel = el('small', 'settings-hub-muted');
  let root = '';
  expected.onchange = () => {
    if (!root || expected.dataset.cwd !== activeWorkspaceCwd()) {
      expected.disabled = true;
      repoLabel.textContent = '작업 폴더가 바뀌었습니다. 연결 설정을 다시 여세요.';
      return;
    }
    try { setExpectedEmail(root, expected.value); }
    catch (error) { toast(error.message, { kind: 'warn' }); expected.value = expectedEmailFor(root); }
  };
  const box = card('Git 계정과 신원',
    repoLabel,
    row('내 이메일 목록', '잔디(활동)에서 내 커밋으로 셀 이메일입니다. noreply 주소도 넣으세요. 저장소의 user.email은 따로 넣지 않아도 셉니다.', emails),
    row('이 저장소의 기대 이메일', '커밋 상자에서 user.email이 이 값과 다르면 경고만 합니다(막지 않음).', expected));
  box.dataset.settingsCard = 'git-identity';
  let identityRequest = 0;
  async function refresh() {
    const request = ++identityRequest;
    if (!account.options.length || address.value === account.value) renderAccounts(account.value);
    const cwd = activeWorkspaceCwd();
    root = '';
    expected.value = '';
    expected.disabled = true;
    repoLabel.textContent = cwd ? '저장소 확인 중…' : '열린 저장소가 없습니다.';
    if (!cwd || !api.gitIdentity) return;
    try {
      const found = await api.gitIdentity(cwd, {});
      if (request !== identityRequest || activeWorkspaceCwd() !== cwd) return;
      if (!found?.repository) { repoLabel.textContent = 'Git 저장소가 아닙니다: ' + cwd; return; }
      root = found.root;
      expected.dataset.cwd = cwd;
      expected.disabled = false;
      expected.value = expectedEmailFor(root);
      repoLabel.textContent = '확인 ' + new Date().toLocaleTimeString('ko-KR') + ' · 저장소 ' + root + ' · 지금 user.email: ' + (found.commit?.email ?? '없음') + (found.commit?.emailScope ? ' (' + found.commit.emailScope + ')' : '');
    } catch { if (request === identityRequest) repoLabel.textContent = '신원을 확인하지 못했습니다.'; }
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
  const ago = at => agoText(at);
  function agentRow(item) {
    const line = el('details', 'settings-hub-row agent-diagnose-row');
    line.dataset.agent = item.id;
    line.dataset.verdict = item.verdict.state;
    const summary = el('summary');
    const badge = el('span', 'settings-hub-badge', item.verdict.label + (item.installed && item.version ? ' · ' + item.version : ''));
    badge.dataset.state = item.verdict.state === 'ok' ? 'ok' : item.verdict.state === 'missing' ? 'muted' : 'warn';
    summary.append(el('strong', '', item.name), badge);
    const facts = el('dl', 'agent-diagnose-facts');
    const fact = (label, value) => { facts.append(el('dt', '', label), el('dd', '', value)); };
    if (item.verdict.detail) fact('판정', item.verdict.detail);
    fact('실행 파일', item.installed ? `${item.file} (${item.source})` : '찾지 못함');
    for (const profile of item.profiles) fact('프로필 · ' + profile.name, profile.ok ? `${profile.file} · ${profile.version}` : profile.file + ' · 실행 안 됨');
    fact('로그인', (item.auth ? item.auth.detail + ' · ' : '') + '확인 방법: ' + item.methods.auth);
    const hook = item.hook;
    fact('상태 알림(Hook)', item.methods.hook + ` · 이번 실행 ${hook.runs}번 실행, 알림 ${hook.received}번` + (hook.lastAt ? ' (마지막 ' + ago(hook.lastAt) + ')' : ''));
    fact('대화 재개', item.methods.resume);
    line.append(summary, facts);
    return line;
  }
  async function refresh(force = false) {
    refreshBtn.disabled = true;
    body.replaceChildren(el('p', 'settings-hub-empty', '설치된 도구를 확인하는 중…'));
    try {
      const [report, statusInfo, capsList] = await Promise.all([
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
      if (statusInfo?.github) {
        const line = el('div', 'settings-hub-row');
        const badge = el('span', 'settings-hub-badge', !statusInfo.github.installed ? '설치되지 않음' : statusInfo.github.loggedIn ? (statusInfo.github.user ?? '로그인됨') : '로그인 필요');
        badge.dataset.state = statusInfo.github.installed && statusInfo.github.loggedIn ? 'ok' : 'muted';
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

export function buildInstructionsTab() {
  const pane = el('section', 'settings-hub-pane');
  pane.dataset.settingsPane = 'instructions-mcp';
  const instructions = buildInstructionsPane();
  const mcp = buildMcpPane();
  const models = buildAgentModelsCard();
  const policy = buildAgentPolicyCard();
  const handoff = buildHandoffPrefsCard();
  const talk = buildTalkCard();
  const suggestion = buildSuggestionCard();
  const overview = buildOverviewCard();
  const agents = buildAgentsExtra();
  pane.append(instructions.element, onPage('tools', mcp.element), onPage('models', models.element), onPage('models', policy.element), onPage('models', talk.element), onPage('models', suggestion.element), onPage('models', overview.element), onPage('models', handoff.element), onPage('tools', agents.element));
  return {
    element: pane,
    refresh: () => { overview.line.querySelector('input').checked = overviewOn(); instructions.refresh(); mcp.refresh(); models.refresh(); policy.refresh(); for (const [provider, box] of Object.entries(talk.rows)) box.querySelector('input').checked = talkEnabled(provider); suggestion.line.querySelector('input').checked = suggestionsOn(); handoff.refresh(); agents.refresh(false); },
    dirty: instructions.dirty
  };
}
