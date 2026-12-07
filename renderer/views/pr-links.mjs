// U7-C: PR 줄의 리드 배지(branch 정확 비교)와 [리뷰 스레드] 시작(docs/design/handoff-U7-release.md §3.C).
// 외부 데이터(PR 제목)는 textContent와 인용 블록으로만 다룬다.
import { linkPullsToRuns, buildPrReviewPlan } from '../core/issue-rules.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const api = window.workbench;
  let testData = null;

  const normPath = value => String(value ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

  function setDataForTest(data) {
    testData = data ?? null;
  }

  async function fetchPulls(cwd, state, scope) {
    if (testData) {
      if (typeof testData === 'function') return await testData(cwd, state, scope);
      if (testData.byCwd) {
        if (Object.hasOwn(testData.byCwd, cwd)) return testData.byCwd[cwd];
        const wanted = normPath(cwd);
        for (const [key, val] of Object.entries(testData.byCwd)) if (normPath(key) === wanted) return val;
        return null;
      }
      return testData;
    }
    return await api.githubPulls(cwd, state, scope);
  }

  function linkRuns(pulls) {
    return linkPullsToRuns(pulls, window.hermitDag?.getRuns?.() ?? []);
  }

  async function openRunTarget(run) {
    if (!run) return;
    if (run.parentConversationId) {
      const open = window.hermitAgentChat?.activeChats?.get(run.parentConversationId);
      if (open?.tab?.workArea) {
        window.activateWorkAreaTab?.(open.tab);
        return;
      }
      const saved = await api.conversationLoad?.(run.parentConversationId).catch(() => null);
      if (saved) {
        window.openAgentChatTab?.({
          conversationId: run.parentConversationId,
          provider: saved.provider,
          cwd: saved.cwd,
          name: saved.title,
          lead: saved.lead ?? true,
          issue: saved.issue ?? null
        });
        return;
      }
    }
    window.hermitDagView?.show?.(run.id);
  }

  async function startPrReviewThread(cwd, repository, pr) {
    if (!cwd || !pr || !Number.isSafeInteger(pr.number) || pr.number < 1) return null;
    if (!window.hermitDag?.startDagRun) {
      window.toast?.('DAG 실행기를 불러오지 못했습니다.', { kind: 'error' });
      return null;
    }
    const fetched = await api.dagFetchPrHead(cwd, pr.number);
    const expected = String(pr.headRefOid ?? '').trim().toLowerCase();
    const actual = String(fetched?.sha ?? '').trim().toLowerCase();
    if (!expected || !actual || actual !== expected) {
      window.toast?.('PR 최신 커밋이 목록과 다릅니다. 새로고침한 뒤 다시 시도하세요.', { kind: 'warn', timeout: 7000 });
      return null;
    }
    const plan = buildPrReviewPlan(pr, repository);
    const run = await window.hermitDag.startDagRun({
      plan,
      cwd,
      parentConversationId: null,
      baseSha: actual,
      baseBranch: pr.headRefName || '',
      integrate: false
    });
    window.hermitDagView?.show?.(run.id);
    window.toast?.(`PR #${pr.number} 리뷰 스레드를 시작했습니다.`, { kind: 'info', timeout: 5000 });
    return run;
  }

  function wrapRow(row, { cwd, repository, pr, link }) {
    const item = document.createElement('div');
    item.className = 'github-pr-item';
    item.dataset.prNumber = String(pr.number);
    item.append(row);

    const extras = document.createElement('div');
    extras.className = 'github-pr-extras';

    if (link) {
      const run = window.hermitDag?.getRun?.(link.runId);
      if (run) {
        const shortGoal = String(run.goal ?? '').split(/\r?\n/, 1)[0].trim().slice(0, 28) || 'DAG 실행';
        const badge = document.createElement('button');
        badge.type = 'button';
        badge.className = 'github-pr-lead-badge';
        badge.dataset.runId = run.id;
        badge.textContent = `리드: ${shortGoal}`;
        badge.title = run.parentConversationId ? '연결된 리드 대화 열기' : '연결된 DAG 실행 보기';
        badge.onclick = () => openRunTarget(run).catch(window.report);
        extras.append(badge);
      }
    }

    if (pr.state === 'OPEN') {
      const reviewBtn = document.createElement('button');
      reviewBtn.type = 'button';
      reviewBtn.className = 'ghost github-pr-review-btn';
      reviewBtn.textContent = '리뷰 스레드';
      reviewBtn.title = '이 PR의 최신 커밋에서 읽기 전용 리뷰 스레드를 시작합니다';
      reviewBtn.onclick = async () => {
        reviewBtn.disabled = true;
        try {
          await startPrReviewThread(cwd, repository, pr);
        } catch (error) {
          window.report?.(error);
        } finally {
          reviewBtn.disabled = false;
        }
      };
      extras.append(reviewBtn);
    }

    if (extras.childElementCount) item.append(extras);
    return item;
  }

  window.hermitPrLinks = {
    setDataForTest,
    fetchPulls,
    linkRuns,
    wrapRow,
    startPrReviewThread
  };
}
