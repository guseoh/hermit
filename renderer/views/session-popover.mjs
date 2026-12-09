// U4-C: 채팅·터미널 공통 세션 팝오버(폭 290px, 컨텍스트 원 클릭 시 열림).
// 모델·컨텍스트 막대·턴/입력/출력 토큰·API 환산 어림값·출처/갱신 시각(추정 포함)·ID 복사.
// 5시간·주간 한도는 상태 바에 이미 있으므로 넣지 않는다.
import { formatShortTokens } from '../core/composer-rules.mjs';
import { computeQuotaDelta } from './session-tracker.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const pop = document.createElement('div');
  pop.id = 'session-info-popover';
  pop.className = 'session-popover';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', '세션 정보');
  pop.hidden = true;
  document.body.append(pop);

  let openAnchor = null;

  function formatAge(updatedAt) {
    if (!Number.isFinite(updatedAt) || updatedAt <= 0) return '방금';
    const sec = Math.max(0, Math.round((Date.now() - updatedAt) / 1000));
    if (sec < 5) return '방금';
    if (sec < 60) return `${sec}초 전`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}분 전`;
    return `${Math.floor(min / 60)}시간 전`;
  }

  function formatElapsed(startedAt) {
    if (!Number.isFinite(startedAt) || startedAt <= 0) return '';
    const mins = Math.max(0, Math.floor((Date.now() - startedAt) / 60000));
    if (mins < 1) return '1분 미만';
    if (mins < 60) return `${mins}분`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `${h}시간 ${m}분` : `${h}시간`;
  }

  function formatUsd(usd) {
    if (!Number.isFinite(usd) || usd < 0) return '—';
    if (usd < 0.01) return '< $0.01';
    return '$' + usd.toFixed(2);
  }

  function close() {
    pop.hidden = true;
    openAnchor = null;
  }

  function positionNear(anchor) {
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const width = 290;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width));
    pop.style.left = left + 'px';
    const popHeight = pop.offsetHeight || 220;
    const top = Math.max(8, rect.top - popHeight - 8);
    pop.style.top = top + 'px';
  }

  function open({ anchor, mode = 'chat', provider = 'claude', session = null, sessionId = null } = {}) {
    if (!pop.hidden && openAnchor === anchor) {
      close();
      return;
    }
    openAnchor = anchor || null;

    const cliName = window.hermitAgents?.name?.(provider) || (provider === 'codex' ? 'Codex' : provider === 'claude' ? 'Claude Code' : provider || 'CLI');
    const contextKind = mode === 'chat' ? '이 채팅' : '실행 중인 터미널 세션';
    const sid = sessionId || session?.sessionId || null;

    const frag = document.createDocumentFragment();

    // 머리: [agentTile] CLI 이름 · 이 채팅 | 실행 중인 터미널 세션
    const head = document.createElement('div');
    head.className = 'sp-head';
    if (window.hermitGlyphs?.agentTile) {
      head.append(window.hermitGlyphs.agentTile(provider, { size: 18, tile: true, chat: mode === 'chat' }));
    }
    const titleWrap = document.createElement('div');
    titleWrap.className = 'sp-head-text';
    const strong = document.createElement('strong');
    strong.textContent = cliName;
    const sub = document.createElement('span');
    sub.textContent = contextKind;
    titleWrap.append(strong, sub);
    head.append(titleWrap);
    frag.append(head);

    // 모델 & 컨텍스트 막대
    const ctxSec = document.createElement('div');
    ctxSec.className = 'sp-section';
    const modelRow = document.createElement('div');
    modelRow.className = 'sp-row';
    const mLbl = document.createElement('span');
    mLbl.className = 'sp-key';
    mLbl.textContent = '모델';
    const mVal = document.createElement('span');
    mVal.className = 'sp-val mono';
    if (session?.model) {
      const resolved = window.hermitSessions?.resolveAlias?.(provider, session.model) ?? null;
      mVal.textContent = window.hermitAgents?.displayModel?.(provider, session.model, { resolved }) || session.model;
      mVal.title = session.model + (session.modelSource === 'screen' ? ' · 화면 기준' : '');
    } else {
      mVal.textContent = '확인 전';
    }
    modelRow.append(mLbl, mVal);
    ctxSec.append(modelRow);

    const hasCtx = Number.isFinite(session?.contextTokens);
    const hasWin = Number.isFinite(session?.contextWindow) && session.contextWindow > 0;
    const pct = hasCtx && hasWin ? Math.min(100, Math.round((session.contextTokens / session.contextWindow) * 100)) : null;

    const barRow = document.createElement('div');
    barRow.className = 'sp-row';
    const cLbl = document.createElement('span');
    cLbl.className = 'sp-key';
    cLbl.textContent = '컨텍스트';
    const cVal = document.createElement('span');
    cVal.className = 'sp-val mono';
    cVal.textContent = hasCtx
      ? (hasWin ? `${formatShortTokens(session.contextTokens)} / ${formatShortTokens(session.contextWindow)} (${pct}%)` : `${formatShortTokens(session.contextTokens)} 토큰`)
      : '—';
    barRow.append(cLbl, cVal);
    ctxSec.append(barRow);

    const track = document.createElement('div');
    track.className = 'sp-bar-track';
    const fill = document.createElement('div');
    fill.className = 'sp-bar-fill';
    fill.style.width = (pct != null ? pct : 0) + '%';
    if (pct != null && pct >= 80) fill.dataset.level = 'warn';
    track.append(fill);
    ctxSec.append(track);
    frag.append(ctxSec);

    // E4: 이 세션이 쓴 한도(어림) + 세션 단위 기록(시작·경과·턴·입출력·캐시·어림값·모델 변경 이력)
    const statSec = document.createElement('div');
    statSec.className = 'sp-section';
    const hasTranscript = Boolean(session && session.modelSource !== 'screen');
    const isAgy = provider === 'agy';
    const currentQuota = window.hermitAgentUsage?.getQuotaSnapshot?.(provider) ?? null;
    const quotaDelta = computeQuotaDelta(session?.quotaAtStart, currentQuota, { concurrent: Boolean(session?.concurrentOtherSession) });

    const rows = [];
    if (isAgy) {
      rows.push(['이 세션 한도 (한도 변화만)', quotaDelta ? quotaDelta.text : '측정 전']);
    } else {
      if (Number.isFinite(session?.startedAt)) {
        const startedText = new Date(session.startedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
        const elapsed = formatElapsed(session.startedAt);
        rows.push(['시작 / 경과', elapsed ? `${startedText} · ${elapsed}` : startedText]);
      }
      rows.push(['이 세션', hasTranscript ? `${session.turns ?? 0}턴` : '기록 없음']);
      rows.push(['입력 / 출력', hasTranscript ? `${formatShortTokens(session.input ?? 0)} / ${formatShortTokens(session.output ?? 0)}` : '—']);
      if (hasTranscript && ((session.cacheRead ?? 0) > 0 || (session.cacheWrite ?? 0) > 0)) {
        rows.push(['캐시 읽기 / 쓰기', `${formatShortTokens(session.cacheRead ?? 0)} / ${formatShortTokens(session.cacheWrite ?? 0)}`]);
      }
      rows.push(['API 환산 어림값', hasTranscript && Number.isFinite(session?.estimatedCostUsd) ? formatUsd(session.estimatedCostUsd) : '—']);
      rows.push(['이 세션이 쓴 한도(어림)', quotaDelta ? quotaDelta.text : '변화 없음']);
    }
    if (Array.isArray(session?.modelSwitches) && session.modelSwitches.length > 0) {
      const fmtM = m => window.hermitAgents?.displayModel?.(provider, m) || m;
      const trail = session.modelSwitches.slice(-3).map(sw => (sw.from ? `${fmtM(sw.from)} → ${fmtM(sw.model)}` : fmtM(sw.model))).join(', ');
      rows.push([`모델 변경 (${session.modelSwitches.length}회)`, trail]);
    }
    for (const [k, v] of rows) {
      const r = document.createElement('div');
      r.className = 'sp-row';
      const ks = document.createElement('span');
      ks.className = 'sp-key';
      ks.textContent = k;
      const vs = document.createElement('span');
      vs.className = 'sp-val mono';
      vs.textContent = v;
      r.append(ks, vs);
      statSec.append(r);
    }
    const refNote = document.createElement('p');
    refNote.className = 'sp-note';
    refNote.textContent = isAgy
      ? 'agy는 대화 기록이 없어 한도 변화만 표시합니다.'
      : '구독 요금제와 무관 · API 환산 어림값은 참고용입니다.';
    statSec.append(refNote);
    frag.append(statSec);

    // 바닥: 출처 · 갱신 시각 (추정 포함) + ID 복사
    const foot = document.createElement('div');
    foot.className = 'sp-foot';
    const src = document.createElement('span');
    src.className = 'sp-source';
    if (session?.modelSource === 'screen') {
      src.textContent = '화면 기준 · ' + formatAge(session.updatedAt);
    } else if (session) {
      const parts = ['대화 기록', formatAge(session.updatedAt)];
      if (session.sessionGuess) parts.push('추정');
      src.textContent = parts.join(' · ');
    } else {
      src.textContent = '세션 기록 대기 중';
    }
    const copyId = document.createElement('button');
    copyId.type = 'button';
    copyId.className = 'sp-copy-id';
    copyId.textContent = 'ID 복사';
    copyId.disabled = !sid;
    copyId.title = sid || '세션 ID가 아직 없습니다';
    copyId.onclick = async () => {
      if (!sid) return;
      try {
        await window.workbench?.copy?.(sid);
        copyId.textContent = '복사됨 ✓';
        setTimeout(() => { copyId.textContent = 'ID 복사'; }, 1200);
      } catch (err) { window.report?.(err); }
    };
    foot.append(src, copyId);
    frag.append(foot);

    pop.replaceChildren(frag);
    pop.hidden = false;
    positionNear(anchor);
  }

  document.addEventListener('click', e => {
    if (pop.hidden) return;
    if (pop.contains(e.target) || (openAnchor && openAnchor.contains(e.target))) return;
    close();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !pop.hidden) close();
  });

  window.hermitSessionPopover = { open, close, isOpen: () => !pop.hidden, el: pop };
}
