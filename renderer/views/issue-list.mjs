// U7-B: PR 탭의 PR | Issue 전환과 Issue 목록·[리드로 시작] 대화상자(docs/design/handoff-U7-release.md §3.B).
// 외부 데이터(Issue 제목·라벨·작성자)는 반드시 textContent로만 넣고, 브라우저 열기는 githubOpen(repo, number, 'issues')만 쓴다.
import { issueKey, relativeAge, issuePrompt, findLeadForIssue } from '../core/issue-rules.mjs';

export const GITHUB_VIEW_KEY = 'hermit-github-view';

export const STALE_MESSAGES = Object.freeze({
  auth: 'gh 인증 필요 · 터미널에서 gh auth login',
  'no-gh': 'GitHub CLI(gh)를 설치하면 Issue를 볼 수 있습니다',
  network: 'Issue를 새로 읽지 못했습니다(이전 목록)'
});

export function staleMessage(error) {
  return STALE_MESSAGES[error] ?? STALE_MESSAGES.network;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const api = window.workbench;
  let testData = null;

  const normPath = value => String(value ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

  function getView() {
    return localStorage.getItem(GITHUB_VIEW_KEY) === 'issue' ? 'issue' : 'pr';
  }

  function syncSwitchUi(mode = getView()) {
    const sw = document.getElementById('github-view-switch');
    if (sw) {
      for (const btn of sw.querySelectorAll('[data-github-view]')) {
        btn.setAttribute('aria-pressed', String(btn.dataset.githubView === mode));
      }
    }
    const filters = document.getElementById('github-pr-filters');
    if (filters) filters.hidden = mode === 'issue';
  }

  function setView(mode, { refresh = true } = {}) {
    const next = mode === 'issue' ? 'issue' : 'pr';
    localStorage.setItem(GITHUB_VIEW_KEY, next);
    syncSwitchUi(next);
    if (refresh) window.refreshGitHub?.();
    return next;
  }

  function setDataForTest(data) {
    testData = data ?? null;
  }

  async function fetchList(cwd) {
    if (testData) {
      if (typeof testData === 'function') return await testData(cwd);
      if (testData.byCwd) {
        if (testData.byCwd instanceof Map) {
          if (testData.byCwd.has(cwd)) return testData.byCwd.get(cwd);
          const wanted = normPath(cwd);
          for (const [key, val] of testData.byCwd) if (normPath(key) === wanted) return val;
          return { repository: null, issues: [], stale: false, error: 'not-github' };
        }
        if (Object.hasOwn(testData.byCwd, cwd)) return testData.byCwd[cwd];
        const wanted = normPath(cwd);
        for (const [key, val] of Object.entries(testData.byCwd)) if (normPath(key) === wanted) return val;
        return { repository: null, issues: [], stale: false, error: 'not-github' };
      }
      if (typeof testData.list === 'function') return await testData.list(cwd);
      return testData;
    }
    return await api.gitIssues(cwd);
  }

  async function fetchView(cwd, number) {
    if (testData) {
      if (typeof testData.view === 'function') return await testData.view(cwd, number);
      const listRes = await fetchList(cwd);
      const item = (listRes?.issues ?? []).find(entry => entry.number === number);
      const override = testData.details?.[number] ?? testData.details?.[issueKey(listRes?.repository, number)];
      const base = override ?? item;
      if (!base) return { ok: false, repository: listRes?.repository ?? null, error: 'network' };
      return {
        ok: true,
        repository: base.repository ?? listRes?.repository ?? '',
        number: base.number ?? number,
        title: base.title ?? '',
        body: base.body ?? '',
        url: base.url ?? item?.url ?? '',
        labels: base.labels ?? item?.labels ?? [],
        comments: base.comments ?? [],
        fetchedAt: base.fetchedAt ?? listRes?.fetchedAt ?? Date.now()
      };
    }
    return await api.gitIssueView(cwd, number);
  }

  async function collectConversations() {
    const active = [];
    for (const chat of window.hermitAgentChat?.activeChats?.values?.() ?? []) {
      const issue = chat.issue?.();
      if (issue) active.push({ id: chat.chatId, issue });
    }
    const saved = await api.conversationList?.().catch(() => []) ?? [];
    return [...active, ...saved];
  }

  async function openConversation(conversationId) {
    if (!conversationId) return;
    const open = window.hermitAgentChat?.activeChats?.get(conversationId);
    if (open?.tab?.workArea) {
      window.activateWorkAreaTab?.(open.tab);
      return;
    }
    const saved = await api.conversationLoad?.(conversationId);
    if (!saved) {
      window.toast?.('연결된 리드 대화 기록을 찾지 못했습니다.', { kind: 'warn' });
      return;
    }
    window.openAgentChatTab?.({
      conversationId,
      provider: saved.provider,
      cwd: saved.cwd,
      name: saved.title,
      lead: saved.lead ?? true,
      issue: saved.issue ?? null
    });
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  async function openIssueLeadDialog(cwd, repository, issue) {
    const key = issueKey(repository, issue.number);
    const convs = await collectConversations();
    const existingId = findLeadForIssue(convs, key);
    if (existingId && typeof window.confirmAction === 'function') {
      const choice = await window.confirmAction({
        title: '이미 연결된 리드가 있습니다',
        target: `#${issue.number} ${issue.title}`,
        result: '기존 리드 대화를 열거나, 이 Issue로 새 리드를 시작할 수 있습니다.',
        confirmLabel: '열기',
        secondaryLabel: '그래도 새로'
      });
      if (choice === true) {
        await openConversation(existingId);
        return;
      }
      if (choice !== 'secondary') return;
    }

    const content = window.toolDialog?.('Issue로 리드 시작');
    if (!content) return;
    const dialog = document.getElementById('workbench-tools-dialog');

    const summary = el('p', 'issue-lead-summary', `${repository} #${issue.number} · ${issue.title}`);
    const form = el('form', 'issue-lead-form');

    const cwdLabel = el('label');
    cwdLabel.append(el('span', '', '프로젝트 폴더'));
    const cwdRow = el('div', 'issue-lead-cwd-row');
    const cwdInput = document.createElement('input');
    cwdInput.id = 'issue-lead-cwd';
    cwdInput.type = 'text';
    cwdInput.required = true;
    cwdInput.value = cwd || window.reviewCwd?.() || '';
    const browseBtn = el('button', 'ghost', '폴더 선택');
    browseBtn.type = 'button';
    browseBtn.onclick = async () => {
      const picked = await api.folder?.().catch(() => null);
      if (picked) cwdInput.value = picked;
    };
    cwdRow.append(cwdInput, browseBtn);
    cwdLabel.append(cwdRow);

    const providerLabel = el('label');
    providerLabel.append(el('span', '', '리드 CLI'));
    const providerSelect = document.createElement('select');
    providerSelect.id = 'issue-lead-provider';
    for (const [value, label] of [['claude', 'Claude Code'], ['codex', 'Codex']]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      providerSelect.append(opt);
    }
    providerSelect.value = localStorage.getItem('hermit-lead-provider') === 'codex' ? 'codex' : 'claude';
    providerLabel.append(providerSelect);

    const followLabel = el('label', 'issue-lead-check');
    const followCheck = document.createElement('input');
    followCheck.id = 'issue-lead-autofollowup';
    followCheck.type = 'checkbox';
    followCheck.checked = false;
    followLabel.append(followCheck, el('span', '', '실행이 끝나면 한 번 자동 후속'));

    const errorEl = el('p', 'tool-error');
    errorEl.id = 'issue-lead-error';
    errorEl.setAttribute('role', 'alert');
    errorEl.hidden = true;

    const actions = el('div', 'tool-actions');
    const cancelBtn = el('button', 'ghost', '취소');
    cancelBtn.type = 'button';
    cancelBtn.onclick = () => dialog?.close();
    const submitBtn = el('button', 'primary', '리드로 시작');
    submitBtn.id = 'issue-lead-submit';
    submitBtn.type = 'submit';
    actions.append(cancelBtn, submitBtn);

    form.append(summary, cwdLabel, providerLabel, followLabel, errorEl, actions);
    form.onsubmit = async event => {
      event.preventDefault();
      const targetCwd = cwdInput.value.trim();
      if (!targetCwd) {
        errorEl.textContent = '프로젝트 폴더를 선택하세요.';
        errorEl.hidden = false;
        return;
      }
      submitBtn.disabled = true;
      errorEl.hidden = true;
      try {
        const detail = await fetchView(cwd, issue.number);
        if (!detail || detail.ok === false) {
          errorEl.textContent = detail?.error === 'auth'
            ? STALE_MESSAGES.auth
            : detail?.error === 'no-gh'
              ? STALE_MESSAGES['no-gh']
              : 'Issue 본문을 읽지 못했습니다. 로그인과 네트워크를 확인하세요.';
          errorEl.hidden = false;
          submitBtn.disabled = false;
          return;
        }
        const prompt = issuePrompt(detail, { fetchedAt: detail.fetchedAt });
        dialog?.close();
        window.hermitAgentChat?.openLead?.({
          cwd: targetCwd,
          provider: providerSelect.value,
          initialPrompt: prompt,
          issue: {
            repo: detail.repository,
            number: detail.number,
            url: detail.url,
            fetchedAt: detail.fetchedAt
          },
          autoFollowUp: followCheck.checked ? 'run-end' : 'off'
        });
        window.refreshGitHub?.();
      } catch (err) {
        errorEl.textContent = window.ipcMessage?.(err) ?? String(err?.message ?? err);
        errorEl.hidden = false;
        submitBtn.disabled = false;
      }
    };
    content.append(form);
  }

  async function render({ list, link, cwd, isCurrent = () => true }) {
    const result = await fetchList(cwd);
    if (!isCurrent()) return;
    if (!result || result.error === 'not-github' || !result.repository) {
      link.hidden = true;
      list.textContent = 'GitHub origin이 있는 작업 폴더를 선택하세요.';
      return;
    }

    link.textContent = result.repository + ' ↗';
    link.title = result.repository;
    link.onclick = () => api.githubOpen(result.repository).catch(window.report);
    link.hidden = false;

    const convs = await collectConversations();
    if (!isCurrent()) return;

    list.replaceChildren();
    if (result.stale || result.error) {
      const banner = el('div', 'issue-stale-banner', staleMessage(result.error));
      banner.setAttribute('role', 'status');
      banner.dataset.error = String(result.error ?? '');
      list.append(banner);
    }

    const items = Array.isArray(result.issues) ? result.issues : [];
    if (!items.length) {
      if (!result.stale && !result.error) {
        list.append(el('p', 'issue-empty', '열린 Issue가 없습니다.'));
      }
      return;
    }

    for (const issue of items) {
      const key = issueKey(result.repository, issue.number);
      const row = el('article', 'github-issue');
      row.dataset.issueNumber = String(issue.number);
      row.dataset.issueKey = key;

      const head = el('div', 'github-issue-head');
      head.append(el('span', 'github-issue-title', `#${issue.number} ${issue.title}`));

      const leadId = findLeadForIssue(convs, key);
      if (leadId) {
        const badge = el('button', 'github-issue-lead-badge', '리드 진행 중');
        badge.type = 'button';
        badge.title = '연결된 리드 대화 열기';
        badge.onclick = () => openConversation(leadId).catch(window.report);
        head.append(badge);
      }

      const metaParts = [
        issue.labels?.length ? issue.labels.join(', ') : '',
        issue.author || '',
        relativeAge(issue.updatedAt)
      ].filter(Boolean);
      const meta = el('small', 'github-issue-meta', metaParts.join(' · '));

      const actions = el('div', 'github-issue-actions');
      const startBtn = el('button', 'issue-start-lead', '리드로 시작');
      startBtn.type = 'button';
      startBtn.onclick = () => openIssueLeadDialog(cwd, result.repository, issue).catch(window.report);
      const browserBtn = el('button', 'ghost issue-open-browser', '브라우저');
      browserBtn.type = 'button';
      browserBtn.onclick = () => api.githubOpen(result.repository, issue.number, 'issues').catch(window.report);
      actions.append(startBtn, browserBtn);

      row.append(head, meta, actions);
      list.append(row);
    }
  }

  // PR | Issue 전환 버튼 연결
  const sw = document.getElementById('github-view-switch');
  if (sw) {
    for (const btn of sw.querySelectorAll('[data-github-view]')) {
      btn.onclick = () => setView(btn.dataset.githubView);
    }
  }
  syncSwitchUi();

  window.hermitIssues = {
    getView,
    setView,
    render,
    setDataForTest,
    openIssueLeadDialog
  };
}
