// 명령어·출력 검색(Ctrl+Shift+K): 터미널에서 실행한 명령과 그 출력을 모두 색인해 찾고, 찾은 명령을 활성 터미널에서 다시 실행한다.
// 색인은 셸 통합(OSC 777)이 명령 하나를 기록할 때마다 비차단으로 더한다. 예전 채팅 기록도 색인에 남아 있으면 "대화"로 보인다.

function indexCommand(pane, record) {
  if (!api?.knowledgeAppend || !record) return;
  const text = String(record.text ?? record.output ?? '').trim();
  if (!text) return;
  const project = record.sourceCwd ?? pane?.cwd ?? '';
  api.knowledgeAppend({
    id: 'cmd:' + record.id,
    kind: 'command',
    role: 'command',
    taskId: '',
    taskName: pane?.tab?.name ?? '',
    provider: 'shell',
    project,
    title: String(record.label ?? '').trim(),
    command: String(record.command ?? '').trim(),
    text,
    at: record.at ?? Date.now()
  }).catch(() => {});
}

function appendHighlightedText(container, text, terms) {
  if (!terms?.length) {
    container.textContent = text;
    return;
  }
  const escaped = terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean);
  if (!escaped.length) {
    container.textContent = text;
    return;
  }
  const regex = new RegExp('(' + escaped.join('|') + ')', 'gi');
  const parts = String(text ?? '').split(regex);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    if (i % 2 === 1) {
      const mark = document.createElement('mark');
      mark.textContent = part;
      container.append(mark);
    } else {
      container.append(document.createTextNode(part));
    }
  }
}

function formatTime(at) {
  if (!Number.isFinite(at)) return '';
  return new Date(at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function basename(filePath) {
  if (!filePath) return '';
  const parts = String(filePath).replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

function showKnowledgeSearch(initialQuery = '') {
  const content = toolDialog('명령어·출력 검색');
  content.classList.add('knowledge-search-view');

  const controls = toolElement('form', '', 'knowledge-search-controls');
  controls.setAttribute('role', 'search');
  const input = toolElement('input');
  input.id = 'knowledge-search-input';
  input.type = 'search';
  input.placeholder = '터미널 명령과 출력 검색…';
  input.setAttribute('aria-label', '지식 검색어');
  input.spellcheck = false;
  input.maxLength = 300;
  input.value = initialQuery;

  const kindSelect = toolElement('select');
  kindSelect.id = 'knowledge-search-kind';
  kindSelect.setAttribute('aria-label', '종류 필터');
  for (const [value, label] of [['command', '명령 출력'], ['all', '전체'], ['chat', '예전 대화']]) {
    const option = toolElement('option', label);
    option.value = value;
    kindSelect.append(option);
  }

  const projectSelect = toolElement('select');
  projectSelect.id = 'knowledge-search-project';
  projectSelect.setAttribute('aria-label', '프로젝트 필터');
  const allProject = toolElement('option', '전체 프로젝트');
  allProject.value = '';
  projectSelect.append(allProject);

  controls.append(input, kindSelect, projectSelect);

  const summary = toolElement('p', '색인을 불러오는 중…', 'tool-muted knowledge-search-summary');
  summary.id = 'knowledge-search-summary';
  summary.setAttribute('role', 'status');

  const results = toolElement('div', '', 'knowledge-search-results');
  results.id = 'knowledge-search-results';

  content.append(controls, summary, results);

  let epoch = 0;
  let timer = null;
  // 프로젝트 목록은 검색할 때마다 새로 채운다(그사이 색인된 새 프로젝트도 보인다). 고른 값은 그대로 둔다.
  function populateProjects(projects) {
    const current = projectSelect.value;
    projectSelect.replaceChildren();
    const allOpt = toolElement('option', '전체 프로젝트');
    allOpt.value = '';
    projectSelect.append(allOpt);
    for (const proj of projects ?? []) {
      const opt = toolElement('option', basename(proj));
      opt.value = proj;
      opt.title = proj;
      projectSelect.append(opt);
    }
    projectSelect.value = [...projectSelect.options].some(option => option.value === current) ? current : '';
  }

  async function runSearch() {
    const currentEpoch = ++epoch;
    try {
      const data = await api.knowledgeSearch({
        query: input.value,
        kind: kindSelect.value,
        project: projectSelect.value,
        limit: 60
      });
      if (currentEpoch !== epoch || !content.isConnected) return;
      populateProjects(data.stats?.projects);
      const statsText = `총 ${(data.stats?.total ?? 0).toLocaleString('ko-KR')}건 색인 (대화 ${(data.stats?.chatCount ?? 0).toLocaleString('ko-KR')} · 명령 ${(data.stats?.commandCount ?? 0).toLocaleString('ko-KR')})`;
      summary.textContent = input.value.trim()
        ? `${data.total.toLocaleString('ko-KR')}건 일치 · ${statsText}`
        : statsText;

      results.replaceChildren();
      if (!data.items?.length) {
        const empty = toolElement('p',
          data.stats?.total
            ? '일치하는 대화나 명령 출력이 없습니다.'
            : '아직 색인된 기록이 없습니다. PowerShell 터미널에서 명령을 실행하면 자동으로 기록됩니다.',
          'tool-muted knowledge-search-empty');
        results.append(empty);
        return;
      }

      for (const item of data.items) {
        const card = toolElement('article', '', 'knowledge-result');
        const head = toolElement('div', '', 'knowledge-result-head');
        const badge = toolElement('span', item.kind === 'chat' ? (item.role === 'user' ? '질문' : '답변') : '명령', 'knowledge-badge');
        badge.dataset.kind = item.kind;
        const title = toolElement('strong', item.title || item.taskName || '(제목 없음)', 'knowledge-result-title');
        const meta = toolElement('span', [basename(item.project), formatTime(item.at)].filter(Boolean).join(' · '), 'knowledge-result-meta');
        head.append(badge, title, meta);

        const snippet = toolElement('p', '', 'knowledge-result-snippet');
        appendHighlightedText(snippet, item.snippet || item.text, data.terms);

        const actions = toolElement('div', '', 'tool-actions knowledge-result-actions');
        const copyBtn = button('복사', async () => {
          await api.copy(item.text || item.title);
          status('검색 결과를 클립보드에 복사했습니다.');
        });
        copyBtn.className = 'ghost';
        actions.append(copyBtn);

        if (item.kind === 'chat' && item.taskId) {
          const target = tasks.find(t => t.id === item.taskId);
          if (target) {
            const jumpBtn = button('작업으로 이동', () => {
              toolsDialog.close();
              chooseTask(target);
            });
            jumpBtn.className = 'ghost';
            actions.append(jumpBtn);
          }
        } else if (item.kind === 'command') {
          const rawCommand = String(item.command || '').trim();
          const fallbackTitle = String(item.title || '').trim();
          const insertText = rawCommand || fallbackTitle;
          if (rawCommand) {
            const rerun = button('활성 터미널에서 다시 실행', async () => {
              const target = window.ptyBridge.activePane?.();
              if (!target) {
                toolsDialog.close();
                return window.ptyBridge.pasteToActiveTerminal(rawCommand, { submit: false, label: fallbackTitle || rawCommand.slice(0, 60) });
              }
              const targetCwd = target.promptDirectory || target.cwd || '';
              const sameFolder = !item.project || targetCwd.toLowerCase() === item.project.toLowerCase();
              const targetDesc = `대상 터미널: ${target.tab?.name || '현재 터미널'} (${targetCwd || '알 수 없음'})`;
              const folderWarn = sameFolder ? '' : `\n기록 폴더(${item.project})와 다른 폴더에서 실행됩니다.`;
              const preview = rawCommand.length > 600 ? rawCommand.slice(0, 600) + '\n…' : rawCommand;
              const ok = await confirmAction({
                title: '기록한 명령을 다시 실행할까요?',
                result: `${targetDesc}${folderWarn}\n\n${preview}`,
                confirmLabel: '실행',
                cancelLabel: '취소'
              });
              if (!ok) return;
              toolsDialog.close();
              return window.ptyBridge.pasteToActiveTerminal(rawCommand, { pane: target, submit: true, label: fallbackTitle || rawCommand.slice(0, 60) });
            });
            rerun.className = 'primary';
            actions.append(rerun);
          }
          if (insertText) {
            const pasteBtn = button('입력창에 넣기', () => {
              toolsDialog.close();
              return window.ptyBridge.pasteToActiveTerminal(insertText, { submit: false, label: fallbackTitle || insertText.slice(0, 60) });
            });
            pasteBtn.className = rawCommand ? 'ghost' : 'primary';
            if (!rawCommand) pasteBtn.title = '원문이 없는 과거 기록입니다. 입력창에 넣어 확인한 뒤 실행하세요.';
            actions.append(pasteBtn);
          }
          if (item.project) {
            const termBtn = button('그 폴더에서 새 터미널', () => {
              toolsDialog.close();
              return newShellTab(item.project);
            });
            termBtn.className = 'ghost';
            actions.append(termBtn);
          }
        }

        card.append(head, snippet, actions);
        results.append(card);
      }
    } catch (error) {
      if (currentEpoch === epoch) toolError(summary, error);
    }
  }

  function scheduleSearch() {
    clearTimeout(timer);
    timer = setTimeout(() => runSearch(), 120);
  }

  controls.onsubmit = event => {
    event.preventDefault();
    clearTimeout(timer);
    runSearch();
  };
  input.addEventListener('input', scheduleSearch);
  kindSelect.addEventListener('change', () => runSearch());
  projectSelect.addEventListener('change', () => runSearch());

  runSearch();
  input.focus();
}

byId('nav-knowledge-search').onclick = () => showKnowledgeSearch();

window.showKnowledgeSearch = showKnowledgeSearch;
window.knowledgeSearch = { indexCommand, show: showKnowledgeSearch };
