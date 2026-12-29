// U4-A: 채팅·터미널 공통 컴포저 바(createComposerBar).
// 둥근 입력 상자(+ 첨부 / 입력 / ↑ 전송·■ 중단) + 아래 선택 줄(폴더·브랜치·worktree | 모델·추론·권한·컨텍스트 원형 게이지)
// + 위로 열리는 모델·추론 팝오버(폭 280px) + @멘션·/프리셋·이미지 붙여넣기.
import { canRestartResume } from '../core/agent-actions.mjs';
import effortRules from '../core/efforts.cjs';
import {
  isValidModelId,
  shouldShowSelectorRow,
  effortOptionsFor,
  permissionShortLabel,
  formatArgsPreview,
  formatContextChip
} from '../core/composer-rules.mjs';
import {
  capsCache,
  cliConfigCache,
  ensureCapabilities,
  ensureCliConfig,
  setIcon,
  makeContextRingSvg,
  folderBaseName,
  resolveDisplayWithAlias,
  modelDisplayLabel,
  nextModelLabel,
  lastAliasNote,
  isModelMismatch,
  effortShortLabel,
  renderModelLabel,
  openPermissionMenu
} from './composer-helpers.mjs';
import { nextModelNote, seenModel, saidModel } from '../core/model-facts.mjs';
import { createComposerSuggest } from './composer-suggest.mjs';

export {
  ensureCapabilities,
  ensureCliConfig,
  makeContextRingSvg,
  modelDisplayLabel,
  isModelMismatch,
  effortShortLabel,
  renderModelLabel,
  openPermissionMenu
};

const branchCache = new Map(); // cwd -> { at, branch }

// E1: 컴포저 바·패널 머리 공용 모델·추론 팝오버 컨트롤러.
export function createModelPopoverController({
  popoverEl,
  triggerEl,
  getAnchor = null,   // 단추가 숨는 좁은 칸에서 대신 기댈 자리
  mode = 'terminal',
  getContext,
  onConfigChange,
  onSync,
  fetchCatalog = null
} = {}) {
  let open = false;
  let customModelMode = false;
  let customModelError = '';

  let expanded = false, cancelDrag;
  let draft, original, renderedKey, committed = false;
  const staging = mode === 'terminal';
  // T10: 마우스 클릭·Enter·Space는 모두 버튼의 click 한 경로로 들어온다. 이미 고른 값을 다시 고르면(더블클릭·연타)
  // 아무것도 실행하지 않아 같은 설정 변경이 두 번 나가지 않는다.
  function choose(patch) {
    if (!open || committed) return;
    const live = getContext?.();
    if (live?.pane !== original.pane || live?.provider !== original.provider || live?.pane?.runId !== original.runId || live?.pane?.exited) return close();
    if ('model' in patch) {
      const allowed = window.hermitAgents?.visibleModels?.(live.provider,catalog)?.find(m => m.id === patch.model)?.efforts;
      const effort = staging ? draft.effort : live.effort;
      if (effort && Array.isArray(allowed) && !allowed.includes(effort)) patch.effort = null;
    }
    if (staging && 'model' in patch) {
      Object.assign(draft, patch);
      setExpanded(false);
      return;
    }
    const now = staging ? draft : (getContext?.() ?? {});
    const same = Object.entries(patch).every(([key, value]) => (now?.[key] ?? null) === (value ?? null));
    if (same && !customModelMode) { if (!staging && 'model' in patch) { close(); focusBack(); } return; }
    if (!staging) {
      onConfigChange?.({...patch,source:'user'});
      if ('model' in patch) { close(); focusBack(); }   // 키보드로 골라도 마우스로 골라도 초점은 원래 단추로
      else render();
      onSync?.();
      return;
    }
    Object.assign(draft,patch);
    customModelMode = false;
    render();
  }
  let catalog, metadata, request = 0;
  function refreshCatalog(force=false) {
    const ticket = ++request;
    catalog = metadata = undefined;
    const provider = getContext?.()?.provider;
    const loader = fetchCatalog ?? window.workbench?.modelCatalog;
    if (!loader || !window.hermitAgents.isAgent(provider)) return;
    if (force) capsCache.delete(provider);
    Promise.resolve(loader(provider,force)).catch(()=>null).then(result => {
      if (!open || ticket !== request || getContext?.()?.provider !== provider) return;
      metadata = result;
      catalog = result?.models ?? [];
      render();
    });
  }
  let target;
  const anchor = () => getAnchor?.() ?? triggerEl;
  const focusBack = () => anchor()?.focus?.(); // 단추가 숨어 ⋯에 기대어 열었으면 ⋯로 돌아간다
  function place() {
    if (!open || !triggerEl || !popoverEl) return;
    const r = anchor().getBoundingClientRect();
    if (!r.width || !triggerEl.isConnected) return close();
    // T08: 아래 끝은 상태 표시줄 위(공용 사용 가능 영역).
    const floor = window.hermitPopoverPlacement?.bounds().bottom ?? innerHeight - 4;
    const up = r.top - 14, down = floor - r.bottom - 10;
    const chat = triggerEl.closest('.agent-chat-tab');
    const bounds = (chat ?? triggerEl.closest('.terminal-pane'))?.getBoundingClientRect();
    const left = Math.max(8, bounds?.left ?? 8);
    const right = Math.min(innerWidth - 8, bounds?.right ?? innerWidth - 8);
    const width = Math.min(280, !chat && right-left < 280 ? innerWidth-16 : right-left);
    Object.assign(popoverEl.style, { position:'fixed', margin:'0', inset:'auto', width:width+'px',
      maxWidth:'none', left:Math.max(8, Math.min(innerWidth-width-8, Math.max(left, Math.min(r.left, right-width))))+'px',
      maxHeight:Math.min(540, Math.max(up, down))+'px',
      ...(up >= down ? {bottom:innerHeight-r.top+6+'px'} : {top:r.bottom+6+'px'}) });
  }
  const selection = e => { if (open && ((target && e.detail.paneId !== target) || !anchor()?.getClientRects().length)) close(); };
  function close() {
    cancelDrag?.();
    if (popoverEl?.matches(':popover-open')) popoverEl.hidePopover();
    window.removeEventListener('resize', place);
    document.removeEventListener('hermit-selection', selection);
    open = false;
    renderedKey = undefined;
    customModelMode = false;
    customModelError = '';
    if (popoverEl) popoverEl.hidden = true;
    triggerEl?.setAttribute?.('aria-expanded', 'false');
  }

  function setExpanded(value) {
    expanded = value;
    customModelMode = false;
    customModelError = '';
    render();
    const row = expanded && (popoverEl.querySelector('[data-model-id][data-active=true]:enabled')
      ?? popoverEl.querySelector('[data-model-id]:enabled, .cmp-model-list button:enabled'));
    const focus = row || popoverEl.querySelector('.cmp-model-toggle');
    focus?.focus({preventScroll:true});
    focus?.scrollIntoView({block:'nearest'});
  }

  function render() {
    if (!popoverEl || !open) return;
    const current = getContext?.() ?? {};
    if (current.pane?.exited || current.provider !== original.provider || current.pane !== original.pane || current.pane?.runId !== original.runId) return close();
    const owner = current.pane?.tab?.task ?? current.pane;
    const reservation = owner?.modelReservation?.provider === current.provider && (owner !== current.pane || owner.modelReservation.runId === current.pane.runId) ? owner.modelReservation : null;
    const ctx = staging ? {...current,...draft} : current;
    const provider = ctx.provider || 'claude';
    const caps = ensureCapabilities(provider, () => { if (open) render(); onSync?.(); });
    const cliConfig = ensureCliConfig(provider, () => { if (open) render(); onSync?.(); });
    const models = window.hermitAgents?.visibleModels?.(provider, catalog) ?? window.hermitAgents?.models?.(provider) ?? [];
    const modelUnsupported = caps?.model?.supported === false || (provider === 'agy' && caps?.model?.supported !== true);

    const recents = window.hermitAgents?.visibleRecentModels?.(provider,catalog) ?? [];
    const key = JSON.stringify([expanded,!!current.pane?.commandRunning,provider,metadata?.source,metadata?.fetchedAt,models,recents,caps,cliConfig,ctx.model,ctx.effort,ctx.permission,
      ctx.session?.model,ctx.session?.effort,ctx.session?.modelSource,current.model,current.effort,
      reservation?.model,reservation?.effort,!!reservation,customModelMode,customModelError,!!catalog,
      current.pane?.hookState,!!current.session?.sessionId,!!current.pane?.session?.id,
      !!current.pane?.tab?.task?.sessionId,!!current.pane?.tab?.task?.threadId,
      window.hermitModelSwitch?.isInputDirty(current.pane?.id),
      models.map(m=>window.hermitSessions?.resolveAlias?.(provider,m.id))]);
    if (renderedKey === key) return;
    cancelDrag?.();
    const frag = document.createDocumentFragment();

    const listSec = document.createElement('div');
    listSec.className = 'cmp-pop-section cmp-model-list';
    listSec.hidden = !expanded;
    const toggleModel = document.createElement('button');
    toggleModel.type = 'button';
    toggleModel.className = 'cmp-model-toggle';
    toggleModel.setAttribute('aria-expanded', String(expanded));
    const toggleMeta = document.createElement('span');
    toggleMeta.className = 'cmp-model-toggle-main';
    const toggleTile = window.hermitGlyphs?.agentTile?.(provider, { size: 16, tile: false });
    if (toggleTile) toggleMeta.append(toggleTile);
    const toggleTexts = document.createElement('span');
    toggleTexts.className = 'cmp-model-toggle-texts';
    const toggleCaption = document.createElement('span');
    toggleCaption.className = 'cmp-model-toggle-kicker';
    toggleCaption.textContent = (window.hermitAgents?.short?.(provider) || provider) + ' · 모델';
    const toggleVal = document.createElement('strong');
    toggleVal.className = 'cmp-model-toggle-value';
    toggleVal.textContent = nextModelLabel(provider, ctx.model, ctx.session, cliConfig);
    toggleTexts.append(toggleCaption, toggleVal);
    toggleMeta.append(toggleTexts);
    const toggleChevron = document.createElement('span');
    toggleChevron.className = 'cmp-model-toggle-chevron';
    toggleChevron.setAttribute('aria-hidden', 'true');
    toggleChevron.textContent = expanded ? '▴' : '▾';
    toggleModel.append(toggleMeta, toggleChevron);
    toggleModel.title = ctx.model || (cliConfig?.model ? 'CLI 기본값 · ' + cliConfig.model : 'CLI 기본값');
    toggleModel.onclick = () => setExpanded(!expanded);
    let summaryEl = null;
    if (staging) {
      const summary = document.createElement('div');
      summary.className = 'cmp-model-summary';
      const title = document.createElement('strong');
      title.textContent = window.hermitAgents?.name?.(provider) || provider;
      if (reservation) summary.append(title);
      const launch = current.pane?.launchConfig;
      const next = reservation ?? current;
      const shared = !reservation && launch && (launch.model ?? null) === (next.model ?? null)
        && (launch.effort ?? null) === (next.effort ?? null);
      for (const [label,model,effort] of [
        [ctx.session?.modelSource === 'screen' ? '현재 화면' : '현재 실행',ctx.session?.model,ctx.session?.effort],
        ['실행 인수',launch?.model,launch?.effort],
        [shared ? '인수·다음 시작' : '다음 시작',next.model,next.effort]
      ]) {
        if (label === '실행 인수' && shared) continue;
        const row = document.createElement('div');
        const key = document.createElement('span');
        key.textContent = label;
        const known = label.includes('다음 시작') || (label === '실행 인수' && launch);
        const fallback = known ? '기본' : '미확인';
        const name = model ? resolveDisplayWithAlias(provider,model) : fallback;
        const detail = model || effort ? name + ' · 추론 ' + (effortShortLabel(effort) || fallback) : known ? 'CLI 기본값' : fallback;
        row.append(key, detail);
        row.title = [model, effort].filter(Boolean).join(' · ') || detail;
        summary.append(row);
      }
      if (!ctx.session?.effort) {
        const hint = document.createElement('div');
        hint.className = 'cmp-pop-note';
        hint.textContent = '현재 추론 미확인 · 기본은 CLI 설정을 따릅니다.';
        summary.append(hint);
      }
      if (current.pane?.launchDropped) {
        const dropped = document.createElement('div');
        dropped.className = 'cmp-pop-note';
        dropped.textContent = current.pane.launchDropped;
        summary.append(dropped);
      }
      if (!ctx.session?.effort) summary.title='세션 기록에서 현재 추론 수준을 확인하지 못했습니다.';
      if (reservation) {
        const reset = document.createElement('button');
        reset.type='button';reset.textContent='예약 해제';
        reset.onclick=()=>{close();onConfigChange?.({cancelReservation:true});onSync?.();};
        summary.append(reset);
        if (!current.pane.tab?.task) {
          const launch = document.createElement('button');
          launch.type='button';launch.textContent='예약 설정으로 새 탭 열기';
          launch.onclick=()=>{close();window.hermitModelSwitch.openReserved(current.pane,provider).catch(window.report);};
          summary.append(launch);
        }
      }
      if (reservation) title.append(' · 예약됨');
      summaryEl = summary;
    }
    const head = document.createElement('div');
    head.className = 'cmp-pop-title';
    const headLabel = document.createElement('span');
    headLabel.className = 'cmp-pop-title-text';
    headLabel.textContent = '모델';
    head.append(headLabel);
    listSec.append(head);
    if (window.hermitAgents?.isAgent?.(provider)) {
      const source = metadata?.source === 'cli' ? 'CLI 목록' : metadata?.source === 'config' ? '별칭·설정'
        : metadata?.fetchedAt ? '이전 목록' : catalog ? '기본 목록' : '조회 중';
      headLabel.textContent = '모델 · ' + source;
      const tipParts = [];
      if (metadata?.fetchedAt) tipParts.push('조회 ' + new Date(metadata.fetchedAt).toLocaleTimeString());
      if (metadata?.expiresAt) tipParts.push('만료 ' + new Date(metadata.expiresAt).toLocaleString());
      if (tipParts.length) head.title = tipParts.join(' · ');
      const refresh = document.createElement('button');
      refresh.type = 'button';
      refresh.className = 'cmp-pop-refresh';
      refresh.textContent = '새로고침';
      refresh.onclick = () => { refreshCatalog(true); render(); };
      head.append(refresh);
    }

    if (ctx.model && catalog?.length && !models.some(m=>m.id===ctx.model && !m.removed)) {
      const warning = document.createElement('p');
      warning.className = 'cmp-pop-note';
      warning.textContent = ctx.model+' · 목록에 없음 · 기존 설정 유지';
      listSec.append(warning);
    }
    if (modelUnsupported) {
      const note = document.createElement('p');
      note.className = 'cmp-pop-note';
      note.textContent = caps?.model?.supported !== false ? (caps ? '모델 지원 여부를 확인할 수 없습니다. CLI 설치 상태를 확인하세요.' : '모델 지원 여부 확인 중…') : '이 CLI는 모델 선택 인수를 지원하지 않아 CLI 기본값으로 고정됩니다.';
      listSec.append(note);
      if (caps) {
        const settings = document.createElement('button');
        settings.type = 'button';
        settings.className = 'nx-btn';
        settings.textContent = 'CLI 설치와 지원 확인…';
        settings.onclick = () => { close(); openAppSettings(); window.hermitSettingsHub.selectPage('tools'); };
        listSec.append(settings);
      }
    } else {
      const agyEffortTailRe = /\s*\((Low|Medium|High|Very High|Extra High|XHigh|Max|Minimal)\)\s*$/i;
      const listedIds = new Set();
      for (const m of models) {
        listedIds.add(m.id);
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'cmp-pop-row';
        row.dataset.modelId = m.id;
        const active = ctx.model === m.id;
        row.dataset.active = String(active);
        const textWrap = document.createElement('span');
        textWrap.className = 'cmp-pop-row-text';
        const titleLine = document.createElement('span');
        titleLine.className = 'cmp-pop-row-head';
        const name = document.createElement('strong');
        const agyTail = provider === 'agy' ? agyEffortTailRe.exec(m.label || '') : null;
        const cleanLabel = agyTail ? m.label.slice(0, agyTail.index).trim() : m.label;
        name.textContent = cleanLabel + (m.removed ? ' · 제거됨' : '');
        titleLine.append(name);
        row.disabled = !!m.removed;
        const cachedAliasId = window.hermitAgents?.isModelAlias?.(provider, m.id)
          ? window.hermitSessions?.resolveAlias?.(provider, m.id)
          : null;
        const cachedLabel = cachedAliasId ? window.hermitAgents?.displayModel?.(provider, cachedAliasId) : null;
        const rowBadgeText = agyTail ? agyTail[1] : cachedLabel ? '지난번 ' + cachedLabel : null;
        if (rowBadgeText) {
          const badge = document.createElement('span');
          badge.className = 'cmp-row-badge';
          if (agyTail) {
            const norm = agyTail[1].toLowerCase();
            badge.dataset.tone = (norm === 'xhigh' || norm === 'high' || norm === 'max' || norm === 'very high' || norm === 'extra high') ? 'high' : 'normal';
          }
          badge.textContent = rowBadgeText;
          titleLine.append(badge);
        }
        const desc = document.createElement('small');
        desc.textContent = (m.desc === 'Codex 목록' ? '' : m.desc || '');
        row.title = cachedAliasId || m.id;
        textWrap.append(titleLine, desc);
        const check = document.createElement('span');
        check.className = 'cmp-pop-check';
        check.textContent = active ? '✓' : '';
        row.append(textWrap, check);
        row.onclick = () => {
          choose({model: m.id});
        };
        listSec.append(row);
      }

      for (const recentId of new Set(recents.filter(id => !listedIds.has(id)))) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'cmp-pop-row';
        row.dataset.modelId = recentId;
        const active = ctx.model === recentId;
        row.dataset.active = String(active);
        row.title = recentId;
        const textWrap = document.createElement('span');
        textWrap.className = 'cmp-pop-row-text';
        const name = document.createElement('strong');
        name.textContent = window.hermitAgents?.displayModel?.(provider, recentId) || recentId;
        const desc = document.createElement('small');
        desc.textContent = '최근 직접 입력 · ' + recentId;
        textWrap.append(name, desc);
        const check = document.createElement('span');
        check.className = 'cmp-pop-check';
        check.textContent = active ? '✓' : '';
        row.append(textWrap, check);
        row.onclick = () => {
          choose({model: recentId});
        };
        listSec.append(row);
      }

      const defRow = document.createElement('button');
      defRow.type = 'button';
      defRow.className = 'cmp-pop-row';
      defRow.dataset.modelId = '';
      const defActive = !ctx.model;
      defRow.dataset.active = String(defActive);
      const defWrap = document.createElement('span');
      defWrap.className = 'cmp-pop-row-text';
      const defName = document.createElement('strong');
      const defDesc = document.createElement('small');
      if (cliConfig?.model) {
        const resolvedLabel = resolveDisplayWithAlias(provider, cliConfig.model);
        defName.textContent = `CLI 기본값 · ${resolvedLabel}`;
        defDesc.textContent = `${cliConfig.source || 'CLI 설정'} (${cliConfig.model})`;
        defRow.title = `CLI 기본값: 지금 ${resolvedLabel} (${cliConfig.source || 'CLI 설정'}의 ${cliConfig.model})`;
      } else if (ctx.session?.model) {
        const curLabel = resolveDisplayWithAlias(provider, ctx.session.model);
        defName.textContent = 'CLI 기본값';
        defDesc.textContent = `CLI 자체 설정 모델을 그대로 사용 · 마지막 응답 ${curLabel}`;
        defRow.title = defDesc.textContent;
      } else {
        defName.textContent = 'CLI 기본값';
        defDesc.textContent = 'CLI 자체 설정 모델을 그대로 사용';
      }
      defWrap.append(defName, defDesc);
      const defCheck = document.createElement('span');
      defCheck.className = 'cmp-pop-check';
      defCheck.textContent = defActive ? '✓' : '';
      defRow.append(defWrap, defCheck);
      defRow.onclick = () => {
        choose({model:null});
      };
      listSec.insertBefore(defRow, listSec.querySelector('[data-model-id]'));
      const choices = document.createElement('div');
      choices.setAttribute('role','radiogroup');
      choices.setAttribute('aria-label','모델 선택');
      for (const option of listSec.querySelectorAll('[data-model-id]')) {
        option.setAttribute('role','radio');
        option.setAttribute('aria-checked',option.dataset.active);
        choices.append(option);
      }
      listSec.append(choices);

      if (!customModelMode) {
        const customBtn = document.createElement('button');
        customBtn.type = 'button';
        customBtn.className = 'cmp-pop-row cmp-pop-custom-trigger';
        const customWrap = document.createElement('span');
        customWrap.className = 'cmp-pop-row-text';
        const cn = document.createElement('strong');
        cn.textContent = '직접 입력…';
        const cd = document.createElement('small');
        cd.textContent = '모델 ID 직접 지정 (최근 5개 기억)';
        customWrap.append(cn, cd);
        customBtn.append(customWrap);
        customBtn.onclick = () => {
          customModelMode = true;
          customModelError = '';
          render();
        };
        listSec.append(customBtn);
      } else {
        const form = document.createElement('form');
        form.className = 'cmp-pop-custom-form';
        form.noValidate = true;
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'cmp-pop-custom-input';
        input.placeholder = provider + ' 모델 ID';
        input.value = ctx.model || '';
        input.maxLength = 64;
        const apply = document.createElement('button');
        apply.type = 'submit';
        apply.className = 'cmp-pop-custom-apply';
        apply.textContent = staging ? '선택' : '적용';
        form.append(input, apply);
        const err = document.createElement('p');
        err.className = 'cmp-pop-error';
        err.id = 'cmp-pop-error-' + Math.random().toString(36).slice(2, 8);
        err.setAttribute('role', 'alert');
        err.textContent = customModelError;
        err.hidden = !customModelError;
        if (customModelError) {
          input.setAttribute('aria-invalid', 'true');
          input.setAttribute('aria-describedby', err.id);
        }
        input.oninput = () => {
          input.removeAttribute('aria-invalid');
          input.removeAttribute('aria-describedby');
          if (customModelError) {
            customModelError = '';
            err.textContent = '';
            err.hidden = true;
          }
        };
        form.onsubmit = e => {
          e.preventDefault();
          const val = input.value.trim();
          if (!isValidModelId(val, provider)) {
            customModelError = '영문·숫자·._:- 만 1~64자로 입력하세요.';
            err.textContent = customModelError;
            err.hidden = false;
            input.setAttribute('aria-invalid', 'true');
            input.setAttribute('aria-describedby', err.id);
            input.focus();
            return;
          }
          customModelError = '';
          err.textContent = '';
          err.hidden = true;
          input.removeAttribute('aria-invalid');
          input.removeAttribute('aria-describedby');
          window.hermitAgents?.rememberCustomModel?.(provider, val);
          choose({model: val});
        };
        listSec.append(form, err);
        requestAnimationFrame(() => input.focus());
      }

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'cmp-pop-row cmp-pop-edit-list';
      const editWrap = document.createElement('span');
      editWrap.className = 'cmp-pop-row-text';
      const en = document.createElement('strong');
      en.textContent = '목록 편집…';
      const ed = document.createElement('small');
      ed.textContent = '설정에서 모델 추가·숨김';
      editWrap.append(en, ed);
      editBtn.append(editWrap);
      editBtn.onclick = () => {
        close();
        window.openAppSettings?.();
        window.hermitSettingsHub?.selectTab?.('instructions', true);
        requestAnimationFrame(() => {
          document.getElementById('settings-agent-models')?.scrollIntoView?.({ block: 'nearest' });
        });
      };
      listSec.append(editBtn);
    }
    frag.prepend(listSec);
    frag.append(toggleModel);

    const modelEntry = models.find(m => m.id === (ctx.model || ctx.session?.model));
    const hasExplicitAllowed = Array.isArray(modelEntry?.efforts);
    const allowed = hasExplicitAllowed ? modelEntry.efforts : null;
    // 모델이 알려 준 단계만 보인다. 모르는 모델에는 흔한 단계만 보인다(이미 고른 값은 남긴다).
    const offered = hasExplicitAllowed ? allowed : [...effortRules.effortChoices(provider), ctx.effort];
    const effectiveCaps = caps?.effort?.supported
      ? {...caps,effort:{...caps.effort,values:(caps.effort.values ?? []).filter(v=>offered.includes(v))}}
      : caps;
    const efforts = hasExplicitAllowed && !allowed.length
      ? []
      : effortOptionsFor(provider, effectiveCaps).filter(e => !e.value || !hasExplicitAllowed || allowed.includes(e.value));
    if (!efforts.length) {
      const hint = document.createElement('p');
      hint.className = 'cmp-pop-note';
      const emptyIntersection = caps?.effort?.supported === true && (caps.effort.values?.length > 0) && hasExplicitAllowed;
      hint.textContent = caps?.effort?.supported === false
        ? '추론 수준 · 이 CLI에서는 지원을 확인하지 못했습니다.'
        : emptyIntersection
          ? '추론 수준 · 이 모델에서 지원하는 단계가 없습니다.'
          : '추론 수준 · 진단 정보 없음';
      frag.append(hint);
    }
    if (!staging && ctx.session?.effort && ctx.effort && ctx.session.effort !== ctx.effort) {
      const hint = document.createElement('p');
      hint.className = 'cmp-pop-note';
      hint.textContent = '현재 추론 ' + effortShortLabel(ctx.session.effort) + ' · 설정 ' + effortShortLabel(ctx.effort);
      frag.append(hint);
    }
    if (efforts.length) {
      const effortCard = document.createElement('div');
      effortCard.className = 'cmp-effort-card';
      const embeddedAgyEffort = provider === 'agy' && ctx.model
        ? /\((Low|Medium|High|Very High|Extra High|XHigh|Max|Minimal)\)\s*$/i.exec(modelEntry?.label || '')?.[1] ?? null
        : null;
      if (embeddedAgyEffort) effortCard.dataset.embeddedEffort = 'true';

      const hero = document.createElement('div');
      hero.className = 'cmp-effort-hero';
      const heroLeft = document.createElement('div');
      heroLeft.className = 'cmp-effort-hero-left';
      const bolt = document.createElement('span');
      bolt.className = 'cmp-effort-bolt';
      bolt.setAttribute('aria-hidden', 'true');
      const boltSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      boltSvg.setAttribute('viewBox', '0 0 24 24');
      boltSvg.setAttribute('width', '14');
      boltSvg.setAttribute('height', '14');
      boltSvg.setAttribute('fill', 'none');
      boltSvg.setAttribute('stroke', 'currentColor');
      boltSvg.setAttribute('stroke-width', '1.8');
      boltSvg.setAttribute('stroke-linecap', 'round');
      boltSvg.setAttribute('stroke-linejoin', 'round');
      const boltPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      boltPath.setAttribute('d', 'M13 2 3 14h9l-1 8 10-12h-9l1-8z');
      boltSvg.append(boltPath);
      bolt.append(boltSvg);
      const heroTitle = document.createElement('span');
      heroTitle.className = 'cmp-effort-kicker';
      heroTitle.textContent = '추론 수준';
      heroLeft.append(bolt, heroTitle);
      const label = document.createElement('strong');
      label.className = 'cmp-effort-label';
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'cmp-effort-reset';
      resetBtn.textContent = '↺';
      resetBtn.title = '추론 단계 기본값으로 되돌리기';
      resetBtn.setAttribute('aria-label', '기본값으로 되돌리기');
      resetBtn.disabled = !ctx.effort;
      resetBtn.onclick = () => choose({ effort: null });
      hero.append(heroLeft, label, resetBtn);
      effortCard.append(hero);

      const seg = document.createElement('div');
      seg.className = 'cmp-effort-seg';
      const levels = efforts.filter(opt => opt.value != null);
      const selected = levels.findIndex(opt => opt.value === ctx.effort);
      const track = document.createElement('div');
      track.className = 'cmp-effort-track';
      const tick = (opt, isRadio = false) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cmp-effort-btn';
        b.dataset.effort = opt.value ?? 'default';
        const isSelected = (ctx.effort ?? null) === opt.value;
        b.setAttribute('aria-pressed', String(isSelected));
        if (isRadio) {
          b.setAttribute('role', 'radio');
          b.setAttribute('aria-checked', String(isSelected));
        }
        b.textContent = opt.label;
        b.title = opt.value ? opt.label : 'CLI 기본값 (추가 인수 없음)' + (cliConfig?.effort ? ' · ' + cliConfig.effort : '');
        b.onclick = event => {
          if (opt.value != null && levels.length > 1 && event.detail > 0) return;
          choose({ effort: opt.value });
        };
        return b;
      };
      seg.append(tick(efforts[0], false));
      for (const opt of levels) {
        const b = tick(opt, levels.length > 1);
        track.append(b);
      }
      const scaleNodes = [];
      const paint = i => {
        label.textContent = levels[i]?.label ?? (ctx.effort ? '추론 수준 재선택' : '기본');
        label.dataset.custom = String(i >= 0);
        track.setAttribute('aria-valuenow', String(i + 1));
        track.setAttribute('aria-valuetext', label.textContent);
        track.style.setProperty('--effort-fill', i < 0 ? '0%' : (i + .5) / levels.length * 100 + '%');
        track.dataset.active = String(i >= 0);
        for (const [n, b] of [...track.children].entries()) {
          const on = i === n;
          b.dataset.thumb = String(on);
          b.setAttribute('aria-pressed', String(on));
          if (levels.length > 1) b.setAttribute('aria-checked', String(on));
        }
        for (let n = 0; n < scaleNodes.length; n++) {
          scaleNodes[n].dataset.active = String(i === n);
        }
      };
      if (levels.length > 1) {
        track.tabIndex = 0;
        track.setAttribute('role', 'slider');
        track.setAttribute('aria-label', staging ? '다음 실행 추론 강도' : '다음 요청 추론 강도');
        track.setAttribute('aria-valuemin', '0');
        track.setAttribute('aria-valuemax', String(levels.length));
        for (const b of track.children) {
          b.tabIndex = -1;
          b.setAttribute('aria-hidden', 'true');
        }
        track.onkeydown = e => {
          if (e.isComposing || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault();
          e.stopPropagation();
          if (cancelDrag) return;
          const delta = ['ArrowLeft', 'ArrowDown'].includes(e.key) ? -1 : 1;
          const i = e.key === 'Home' ? -1 : e.key === 'End' ? levels.length - 1 : Math.max(-1, selected + delta);
          if (i < levels.length) choose({ effort: levels[i]?.value ?? null });
        };
        track.onpointerdown = e => {
          if (e.button !== 0 || cancelDrag) return;
          e.preventDefault();
          track.focus({ preventScroll: true });
          track.setPointerCapture(e.pointerId);
          const position = event => {
            const r = track.getBoundingClientRect();
            return Math.min(levels.length - 1, Math.max(0, Math.floor((event.clientX - r.left) * levels.length / r.width)));
          };
          cancelDrag = () => {
            cancelDrag = null;
            track.onpointermove = track.onpointerup = track.onpointercancel = track.onlostpointercapture = null;
            if (track.hasPointerCapture(e.pointerId)) track.releasePointerCapture(e.pointerId);
            paint(selected);
          };
          track.onpointercancel = track.onlostpointercapture = cancelDrag;
          track.onpointermove = event => { if (event.pointerId === e.pointerId) paint(position(event)); };
          track.onpointerup = event => {
            if (event.pointerId !== e.pointerId) return;
            const opt = levels[position(event)];
            cancelDrag();
            render();
            if (open && track.isConnected) choose({ effort: opt.value });
          };
          paint(position(e));
        };
      } else {
        label.textContent = selected < 0 ? '기본' : levels[0].label + ' · 고정 지원';
      }
      seg.append(track);
      if (levels.length > 1) {
        const scale = document.createElement('div');
        scale.className = 'cmp-effort-scale';
        scale.style.gridTemplateColumns = `repeat(${levels.length}, minmax(0, 1fr))`;
        for (let idx = 0; idx < levels.length; idx++) {
          const opt = levels[idx];
          const stepLabel = document.createElement('span');
          stepLabel.className = 'cmp-effort-step-label';
          stepLabel.textContent = opt.label;
          stepLabel.title = opt.label;
          stepLabel.onclick = () => choose({ effort: opt.value });
          scaleNodes.push(stepLabel);
          scale.append(stepLabel);
        }
        seg.append(scale);
        paint(selected);
      }
      effortCard.append(seg);
      if (embeddedAgyEffort) {
        const embNote = document.createElement('p');
        embNote.className = 'cmp-pop-note cmp-effort-embedded-note';
        embNote.textContent = `선택한 agy 모델에 추론 강도(${embeddedAgyEffort})가 이미 포함되어 있습니다.`;
        effortCard.append(embNote);
      }
      frag.append(effortCard);
    }

    const preview = document.createElement('div');
    preview.className = 'cmp-pop-preview';
    const previewText = ctx.permissionOptions ? '추가 인수 없음' : formatArgsPreview({ // 대화 연결은 CLI 인수로 넘기지 않는다
      provider,
      model: ctx.model,
      effort: ctx.effort,
      permission: ctx.permission,
      capabilities: effectiveCaps,
      mode
    });
    preview.textContent = previewText;
    if (previewText === '추가 인수 없음') preview.dataset.empty = 'true';
    preview.title = previewText;
    const details = document.createElement('details');
    details.className = 'cmp-pop-details';
    const detSum = document.createElement('summary');
    detSum.textContent = reservation ? '예약·실행 상세 ▾' : '실행 상세 ▾';
    details.append(detSum);
    if (summaryEl) details.append(summaryEl);
    details.append(preview);
    if (reservation) details.open = true;
    frag.append(details);
    if (staging) {
      const controls = document.createElement('div');
      controls.className = 'cmp-model-actions';
      const patch = {};
      for (const key of ['model','effort']) if (draft[key] !== (current[key] ?? null)) patch[key] = draft[key];
      const removed = models.some(m=>m.id===ctx.model && m.removed);
      const invalid = removed || (ctx.effort && !efforts.some(e=>e.value===ctx.effort));
      if (invalid) {
        details.open = true;
        preview.textContent = removed
          ? '제거된 모델입니다. 다른 모델을 선택하세요.'
          : `기존 추론 단계(${effortShortLabel(ctx.effort)})는 선택한 모델에서 지원하지 않아 재선택이 필요합니다.`;
      }
      const scopeHint = document.createElement('span');
      scopeHint.className = 'cmp-apply-scope';
      scopeHint.textContent = '다음 실행에 적용';
      controls.append(scopeHint);
      const action = (text,fn,disabled=false,cls='') => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = text;
        if (cls) button.className = cls;
        button.disabled = disabled;
        button.onclick = fn;
        controls.append(button);
      };
      const commit = nextOnly => {
        if (!open || committed || !controls.isConnected) return;
        render();
        if (!open || !controls.isConnected) return;   // T10: 같은 열림에서 적용은 한 번만(Enter 반복·연타)
        committed = true;
        const now = getContext?.();
        close();
        focusBack();
        if (now?.pane !== original.pane || now?.provider !== provider || now?.pane?.runId !== original.runId || now?.pane?.exited) return;
        onConfigChange?.({...patch,nextOnly,source:'user'});
        onSync?.();
      };
      const disabled = !!invalid || !Object.keys(patch).length || customModelMode;
      const pane = current.pane;
      const session = current.session;
      const busy = ['working','waiting'].includes(pane?.hookState) || ['working','waiting'].includes(pane?.detectedState) || pane?.commandRunning || window.hermitModelSwitch?.isInputDirty(pane?.id);
      const resume = canRestartResume({provider,actions:window.hermitAgents.actions(provider),
        sessionId:session?.sessionId || pane?.session?.id || pane?.tab?.task?.sessionId || pane?.tab?.task?.threadId,
        hasTranscript:!!(session && session.modelSource!=='screen' && (session.turns || session.model || session.sessionId)),
        isIdle:!busy,hasRunningTool:!!pane?.commandRunning});
      const slash = provider === 'claude' && patch.model && !('effort' in patch);
      const known = (!ctx.model || caps?.model?.supported===true) && (!ctx.effort || caps?.effort?.supported===true);
      const canApplyNow = known && (resume.ok || slash) && !busy;
      if (canApplyNow) {
        scopeHint.textContent = slash ? '지금 바로 적용 가능' : '재시작 또는 다음 실행';
      }
      if (!disabled && (!known || busy || (!slash && !resume.ok))) {
        const reason = document.createElement('p');
        reason.className = 'cmp-pop-note';
        reason.textContent = !known ? '지원 미확인 · CLI 진단 필요' : busy ? '작업·입력 대기 중 · 예약만 가능' : resume.reason;
        details.append(reason);
      }
      action('취소',()=>{ close(); focusBack(); });
      if (canApplyNow) {
        action('다음 시작에 적용',()=>commit(true),disabled);
        action(slash ? '지금 적용' : '재시작 적용',()=>commit(false),disabled,'primary');
      } else {
        action('적용',()=>commit(true),disabled,'primary');
      }
      if (Object.keys(patch).length || customModelMode) frag.append(controls);
    }

    const focused = popoverEl.contains(document.activeElement) ? document.activeElement : null;
    const index = [...popoverEl.querySelectorAll('button,input')].indexOf(focused);
    if (focused?.tagName === 'INPUT' && customModelMode) return;
    renderedKey = key;
    if (popoverEl.childNodes.length === frag.childNodes.length &&
        [...frag.childNodes].every((node,i) => node.isEqualNode(popoverEl.childNodes[i]))) return;
    const y = popoverEl.scrollTop;
    const listY = popoverEl.querySelector('.cmp-model-list')?.scrollTop ?? 0;
    const rowKey = node => node.dataset.modelId;
    const keyed = '[data-model-id]';
    const old = new Map([...popoverEl.querySelectorAll(keyed)].map(el=>[rowKey(el),el]));
    for (const node of frag.querySelectorAll(keyed)) {
      const row = old.get(rowKey(node));
      if (!row || !row.isEqualNode(node)) continue;
      row.onclick = node.onclick;
      node.replaceWith(row);
    }
    popoverEl.replaceChildren(frag);
    if (focused?.matches('.cmp-effort-track')) popoverEl.querySelector('.cmp-effort-track')?.focus({preventScroll:true});
    else if (index >= 0) {
      const controls = [...popoverEl.querySelectorAll('button,input')];
      const same = controls.find(el => el.className === focused.className &&
        (focused.matches(keyed) ? rowKey(el) === rowKey(focused) : el.textContent === focused.textContent));
      (same ?? controls[index])?.focus({preventScroll:true});
    }
    popoverEl.scrollTop = y;
    listSec.scrollTop = listY;
  }

  function show() {
    const ctx = getContext?.() ?? {};
    const owner = ctx.pane?.tab?.task ?? ctx.pane;
    const res = owner?.modelReservation?.provider === ctx.provider && (owner !== ctx.pane || owner.modelReservation.runId === ctx.pane?.runId)
      ? owner.modelReservation
      : null;
    original = {pane:ctx.pane,provider:ctx.provider,runId:ctx.pane?.runId};
    draft = {model:res ? (res.model ?? null) : (ctx.model ?? null),effort:res ? (res.effort ?? null) : (ctx.effort ?? null)};
    committed = false;
    expanded = false;
    open = true;
    customModelMode = false;
    customModelError = '';
    refreshCatalog();
    target = getContext?.()?.pane?.id;
    if (popoverEl) {
      popoverEl.popover = 'manual';
      popoverEl.hidden = false;
      if (popoverEl.isConnected) popoverEl.showPopover();
      place();
      window.addEventListener('resize', place);
      document.addEventListener('hermit-selection', selection);
    }
    triggerEl?.setAttribute?.('aria-expanded', 'true');
    render();
    if (open) popoverEl?.querySelector('.cmp-model-toggle')?.focus({preventScroll:true});
  }

  function toggle() {
    if (open) close();
    else show();
  }

  const onDocClick = e => {
    if (!open) return;
    if (!e.composedPath().includes(popoverEl) && !triggerEl?.contains(e.target)) close();
  };
  const onDocKeydown = e => {
    if (e.isComposing || e.keyCode === 229 || (e.target.tagName === 'INPUT' && e.key !== 'Escape')) return;
    // T10: 누르고 있는 Enter·Space의 반복 입력은 버튼을 다시 누르지 않는다(마우스 한 번 = 키 한 번).
    if (e.repeat && (e.key === 'Enter' || e.key === ' ') && (popoverEl?.contains(e.target) || triggerEl?.contains?.(e.target))) { e.preventDefault(); return; }
    if (open && popoverEl.contains(e.target) && e.target.matches('[data-model-id]') && ['ArrowDown','ArrowUp'].includes(e.key)) {
      e.preventDefault();
      const buttons=[...popoverEl.querySelectorAll('[data-model-id]:enabled')];
      const i=buttons.indexOf(e.target),delta=['ArrowDown','ArrowRight'].includes(e.key)?1:-1;
      buttons[(i+buttons.length+delta)%buttons.length]?.focus();
    }
    if (open && e.key === 'Tab' && popoverEl.contains(e.target)) {
      const focusables = [...popoverEl.querySelectorAll('button:enabled, summary, input:enabled, [tabindex="0"]')]
        .filter(el => el.offsetParent !== null && el.tabIndex >= 0);
      if (focusables.length) {
        const idx = focusables.indexOf(document.activeElement);
        e.preventDefault();
        const next = idx < 0 ? 0 : (idx + focusables.length + (e.shiftKey ? -1 : 1)) % focusables.length;
        focusables[next]?.focus();
        return;
      }
    }
    if (open && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (cancelDrag) return cancelDrag();
      if (customModelMode) {
        setExpanded(true);
        popoverEl.querySelector('.cmp-pop-custom-trigger')?.focus();
      } else if (expanded) setExpanded(false);
      else { close(); focusBack(); }
    }
  };
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onDocKeydown);

  return {
    isOpen: () => open,
    open: show,
    close,
    toggle,
    render,
    destroy: () => {
      close();
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onDocKeydown);
    }
  };
}

export function createComposerBar({
  mode = 'chat',
  getContext,
  onSubmit,
  onQueue,
  onAbort,
  onConfigChange,
  onOpenSession,
  onEscape,
  onClose,
  inputId = null,
  placeholder = ''
} = {}) {
  const attachments = []; // { name, path, kind }
  let localSwitchStatus = null; // { text, kind }

  const el = document.createElement('div');
  el.className = 'composer-bar';
  el.dataset.mode = mode;

  const suggestPop = document.createElement('div');
  suggestPop.className = 'composer-suggest';
  suggestPop.hidden = true;
  suggestPop.setAttribute('role', 'listbox');

  const queueBar = document.createElement('div');
  queueBar.className = 'composer-queue-bar';
  queueBar.hidden = true;

  const attachBar = document.createElement('div');
  attachBar.className = 'composer-attach-bar';
  attachBar.hidden = true;

  // ── 입력 줄: 둥근 상자(radius 10, #212121), 왼쪽 +, 오른쪽 ↑/■ ───────
  const box = document.createElement('div');
  box.className = 'composer-box';

  // V05.3: 실제 실행(streaming) 중인 활성 입력창 하나에만 나타나는 2.6초 주기 파형 SVG
  const waveWrap = document.createElement('div');
  waveWrap.className = 'composer-active-wave';
  waveWrap.setAttribute('aria-hidden', 'true');
  waveWrap.hidden = true;
  const nsWave = 'http://www.w3.org/2000/svg';
  const waveSvg = document.createElementNS(nsWave, 'svg');
  waveSvg.setAttribute('viewBox', '0 0 600 28');
  waveSvg.setAttribute('preserveAspectRatio', 'none');
  for (let i = 0; i < 6; i++) {
    const p = document.createElementNS(nsWave, 'path');
    p.setAttribute('d', `M0 28 Q75 ${20 - i} 140 28 C215 ${28 + i} 225 ${6 + i * 2} 310 24 S435 ${i * 3 - 2} 495 14 S545 29 600 28`);
    p.setAttribute('stroke', i < 3 ? '#8cc6ff' : '#e1e4e6');
    p.setAttribute('stroke-opacity', '0.45');
    p.setAttribute('stroke-width', '1');
    p.setAttribute('fill', 'none');
    waveSvg.append(p);
  }
  waveWrap.append(waveSvg);
  box.append(waveWrap);

  const attachBtn = document.createElement('button');
  attachBtn.type = 'button';
  attachBtn.className = 'composer-icon-btn composer-attach-btn';
  attachBtn.title = '첨부(@diff, @error, 파일, 이미지)';
  attachBtn.setAttribute('aria-label', '첨부 추가');
  setPanelIcon(attachBtn, 'plus');

  const textarea = document.createElement('textarea');
  if (inputId) textarea.id = inputId;
  textarea.className = 'composer-textarea';
  textarea.rows = mode === 'chat' ? 2 : 1;
  textarea.placeholder = placeholder || '메시지 보내기 · / 프리셋 · @ 첨부';
  textarea.setAttribute('aria-label', mode === 'chat' ? '에이전트 채팅 입력' : '에이전트 프롬프트 입력');

  const boxActions = document.createElement('div');
  boxActions.className = 'composer-box-actions';

  const helpBtn = document.createElement('button');
  helpBtn.type = 'button';
  helpBtn.className = 'composer-help-btn';
  setPanelIcon(helpBtn, 'question');
  helpBtn.title = 'Enter 전송 · Shift+Enter 줄바꿈 · @파일/diff/error 첨부 · /프리셋 · Ctrl+V 스크린샷';
  helpBtn.setAttribute('aria-label', '입력 단축키 안내');
  helpBtn.onclick = () => {
    window.toast?.('Enter 전송 · Shift+Enter 줄바꿈 · @파일/diff/error · /프리셋 · Ctrl+V 스크린샷', { kind: 'info', timeout: 3500 });
  };

  const queueBtn = document.createElement('button');
  queueBtn.type = 'button';
  queueBtn.className = 'composer-queue-add-btn';
  queueBtn.textContent = '대기열 +';
  queueBtn.title = '현재 작업이 끝난 뒤 자동 실행되도록 대기열에 추가';
  queueBtn.hidden = mode !== 'terminal';

  const stopBtn = document.createElement('button');
  stopBtn.type = 'button';
  stopBtn.className = 'composer-action-btn composer-stop-btn';
  stopBtn.textContent = '■';
  stopBtn.title = '응답 중단';
  stopBtn.setAttribute('aria-label', '응답 중단');
  stopBtn.hidden = true;
  stopBtn.onclick = () => onAbort?.();

  const sendBtn = document.createElement('button');
  sendBtn.type = 'button';
  sendBtn.className = 'composer-action-btn composer-send-btn';
  setPanelIcon(sendBtn, 'arrow-up');
  sendBtn.title = '전송 (Enter)';
  sendBtn.setAttribute('aria-label', '전송');

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'composer-icon-btn composer-close-btn';
  setPanelIcon(closeBtn, 'close');
  closeBtn.title = '컴포저 닫기 (Ctrl+Shift+Space)';
  closeBtn.setAttribute('aria-label', '컴포저 닫기');
  closeBtn.hidden = !onClose;
  closeBtn.onclick = () => onClose?.();

  boxActions.append(helpBtn, queueBtn, stopBtn, sendBtn, closeBtn);
  box.append(attachBtn, textarea, boxActions);

  // ── 선택 줄 (입력 줄 아래 칩 한 줄, 셸 패인에는 숨김) ───────────────
  const selectors = document.createElement('div');
  selectors.className = 'composer-selectors';

  const locGroup = document.createElement('div');
  locGroup.className = 'composer-loc-group';

  const folderChip = document.createElement('button');
  folderChip.type = 'button';
  folderChip.className = 'composer-sel-chip loc-chip loc-folder';
  const folderIcon = document.createElement('span');
  folderIcon.className = 'composer-chip-ico';
  setIcon(folderIcon, 'folder');
  const folderText = document.createElement('span');
  folderText.className = 'composer-chip-text';
  const folderCaret = document.createElement('span');
  folderCaret.className = 'composer-chip-caret';
  setPanelIcon(folderCaret, 'chevron-down');
  folderChip.append(folderIcon, folderText, folderCaret);

  const branchChip = document.createElement('button');
  branchChip.type = 'button';
  branchChip.className = 'composer-sel-chip loc-chip loc-branch';
  const branchIcon = document.createElement('span');
  branchIcon.className = 'composer-chip-ico';
  setIcon(branchIcon, 'branch');
  const branchText = document.createElement('span');
  branchText.className = 'composer-chip-text';
  const branchCaret = document.createElement('span');
  branchCaret.className = 'composer-chip-caret';
  setPanelIcon(branchCaret, 'chevron-down');
  branchChip.append(branchIcon, branchText, branchCaret);

  // v2 C1: 체크 상자 대신 [로컬 | Worktree] 두 칸 선택(STYLEGUIDE: 선택지 2~4개는 .segmented).
  const wtChip = document.createElement('div');
  wtChip.className = 'segmented composer-loc-mode loc-worktree';
  wtChip.setAttribute('role', 'group');
  wtChip.setAttribute('aria-label', '작업 위치');
  const wtLocal = document.createElement('button');
  wtLocal.type = 'button';
  wtLocal.dataset.value = 'local';
  wtLocal.textContent = '로컬';
  const wtIsolated = document.createElement('button');
  wtIsolated.type = 'button';
  wtIsolated.dataset.value = 'worktree';
  const wtIcon = document.createElement('span');
  wtIcon.className = 'composer-chip-ico';
  setIcon(wtIcon, 'branch');
  wtIsolated.append(wtIcon, document.createTextNode('Worktree'));
  wtChip.append(wtLocal, wtIsolated);

  locGroup.append(folderChip, branchChip, wtChip);

  const runGroup = document.createElement('div');
  runGroup.className = 'composer-run-group';

  const switchStatusEl = document.createElement('span');
  switchStatusEl.className = 'composer-switch-status';
  switchStatusEl.hidden = true;

  const modelChip = document.createElement('button');
  modelChip.type = 'button';
  modelChip.className = 'composer-sel-chip run-chip run-model';
  modelChip.setAttribute('aria-haspopup', 'dialog');
  modelChip.setAttribute('aria-expanded', 'false');
  const modelText = document.createElement('span');
  modelText.className = 'composer-chip-label';
  const modelCaret = document.createElement('span');
  modelCaret.className = 'composer-chip-caret';
  setPanelIcon(modelCaret, 'chevron-down');
  modelChip.append(modelText, modelCaret);

  const permChip = document.createElement('button');
  permChip.type = 'button';
  permChip.className = 'composer-sel-chip run-chip run-perm';
  permChip.setAttribute('aria-haspopup', 'menu');
  const permIcon = document.createElement('span');
  permIcon.className = 'composer-chip-ico';
  setIcon(permIcon, 'shield');
  const permText = document.createElement('span');
  permText.className = 'composer-chip-label';
  const permCaret = document.createElement('span');
  permCaret.className = 'composer-chip-caret';
  setPanelIcon(permCaret, 'chevron-down');
  permChip.append(permIcon, permText, permCaret);

  const ctxChip = document.createElement('button');
  ctxChip.type = 'button';
  ctxChip.className = 'composer-sel-chip run-chip run-ctx';
  ctxChip.setAttribute('aria-haspopup', 'dialog');
  const ctxRingHost = document.createElement('span');
  ctxRingHost.className = 'composer-ctx-ring-host';
  const ctxText = document.createElement('span');
  ctxText.className = 'composer-chip-label';
  ctxChip.append(ctxRingHost, ctxText);

  runGroup.append(switchStatusEl, modelChip, permChip, ctxChip);
  const compact = document.createElement('button');
  compact.type = 'button';
  compact.className = 'composer-compact ghost';
  compact.setAttribute('aria-expanded', 'false');
  compact.onclick = () => compact.setAttribute('aria-expanded', String(compact.getAttribute('aria-expanded') !== 'true'));
  selectors.append(locGroup);
  if (mode === 'chat') selectors.append(compact);
  selectors.append(runGroup);

  // ── 모델·추론 팝오버 (위로 열림, 폭 280px) ──────────────────────────
  const modelPopover = document.createElement('div');
  modelPopover.className = 'composer-model-popover';
  modelPopover.setAttribute('role', 'dialog');
  modelPopover.setAttribute('aria-label', '모델 및 추론 수준 선택');
  modelPopover.hidden = true;

  el.append(suggestPop, modelPopover, queueBar, attachBar, box, selectors);

  // ── 첨부 바 ──────────────────────────────────────────────────────────
  function renderAttachBar() {
    if (!attachments.length) {
      attachBar.hidden = true;
      attachBar.replaceChildren();
      return;
    }
    attachBar.hidden = false;
    attachBar.replaceChildren(...attachments.map((att, idx) => {
      const chip = document.createElement('span');
      chip.className = 'composer-chip';
      const mark = document.createElement('span');
      setPanelIcon(mark, att.kind === 'image' ? 'image' : 'file');
      const name = document.createElement('span');
      name.textContent = att.name;
      chip.append(mark, name);
      chip.title = att.path || att.name;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'composer-chip-rm';
      setPanelIcon(rm, 'close');
      rm.title = att.name + ' 첨부 제거';
      rm.setAttribute('aria-label', rm.title);
      rm.onclick = () => { attachments.splice(idx, 1); renderAttachBar(); };
      chip.append(rm);
      return chip;
    }));
  }

  function addAttachment(att) {
    if (!att) return;
    attachments.push(att);
    renderAttachBar();
  }

  // ── @멘션 / /슬래시 자동완성 ─────────────────────────────────────────
  const suggest = createComposerSuggest({ textarea, suggestPop, getContext });
  const hideSuggest = suggest.hide;
  const updateSuggest = suggest.update;
  const resolveDynamicMention = suggest.resolveDynamicMention;

  attachBtn.onclick = () => {
    const rect = attachBtn.getBoundingClientRect();
    const insertToken = async kind => {
      if (kind === 'mention') {
        const pos = textarea.selectionStart ?? textarea.value.length;
        textarea.value = textarea.value.slice(0, pos) + '@' + textarea.value.slice(pos);
        textarea.selectionStart = textarea.selectionEnd = pos + 1;
        textarea.focus();
        updateSuggest();
        return;
      }
      const snippet = await resolveDynamicMention(kind);
      if (snippet) {
        textarea.value = (textarea.value ? textarea.value + '\n' : '') + snippet;
        textarea.focus();
      }
    };
    if (typeof window.showContextMenu === 'function') {
      window.showContextMenu([
        ['@파일 경로 멘션', () => insertToken('mention')],
        ['@diff 현재 변경사항 삽입', () => insertToken('diff')],
        ['@error 최근 실패 명령 삽입', () => insertToken('error')]
      ], rect.left, Math.max(12, rect.top - 110), '첨부');
    }
  };

  // ── 모델·추론 팝오버 (공용 컨트롤러) ─────────────────────────────────
  const modelPopCtl = createModelPopoverController({
    popoverEl: modelPopover,
    triggerEl: modelChip,
    mode,
    getContext,
    onConfigChange,
    onSync: () => sync()
  });
  const closeModelPopover = () => modelPopCtl.close();
  const openModelPopover = () => modelPopCtl.open();

  modelChip.onclick = e => {
    e.stopPropagation();
    if (modelChip.disabled) return;
    modelPopCtl.toggle();
  };

  // ── 권한 메뉴 (공용 헬퍼) ────────────────────────────────────────────
  permChip.onclick = () => openPermissionMenu({
    anchorEl: permChip,
    mode,
    getContext,
    onConfigChange,
    onSync: () => sync()
  });

  // ── 위치 칩 클릭(채팅에서만 변경 가능, 터미널은 읽기 전용) ──────────
  folderChip.onclick = () => {
    if (mode !== 'chat') return;
    const ctx = getContext?.() ?? {};
    const seen = new Set();
    const folders = [];
    const addFolder = p => {
      const clean = String(p ?? '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      folders.push(clean);
    };
    if (ctx.cwd) addFolder(ctx.cwd);
    try {
      const savedSpaces = JSON.parse(localStorage.getItem('agent-workbench-spaces-v1') ?? '[]');
      if (Array.isArray(savedSpaces)) for (const s of savedSpaces) addFolder(typeof s === 'string' ? s : s?.cwd);
    } catch {}
    if (typeof tasks !== 'undefined' && Array.isArray(tasks)) {
      for (const t of tasks) addFolder(t?.cwd);
    }
    if (typeof panes !== 'undefined') {
      for (const p of panes.values()) addFolder(p?.promptDirectory || p?.cwd);
    }
    const entries = folders.slice(0, 12).map(dir => [
      (dir.toLowerCase() === String(ctx.cwd ?? '').toLowerCase() ? '✓ ' : '   ') + folderBaseName(dir),
      () => { onConfigChange?.({ cwd: dir, source: 'user' }); sync(); }
    ]);
    if (window.workbench?.folder) {
      entries.push(null, ['다른 폴더 찾아보기…', async () => {
        const picked = await window.workbench.folder().catch(() => null);
        if (picked) { onConfigChange?.({ cwd: picked, source: 'user' }); sync(); }
      }]);
    }
    const rect = folderChip.getBoundingClientRect();
    window.showContextMenu?.(entries, rect.left, Math.max(12, rect.top - Math.min(entries.length, 10) * 28 - 20), '작업 폴더');
  };

  branchChip.onclick = async () => {
    const ctx = getContext?.() ?? {};
    if (mode !== 'chat' || ctx.worktreeMade) return;
    if (!ctx.cwd || !window.workbench?.gitBranches) {
      window.toast?.('Git 브랜치를 조회할 폴더가 없습니다.', { kind: 'info', timeout: 1800 });
      return;
    }
    const rect = branchChip.getBoundingClientRect();
    const res = await window.workbench.gitBranches(ctx.cwd).catch(() => null);
    const list = res?.local ?? [];
    if (!list.length) {
      window.toast?.('이 폴더에 Git 브랜치가 없습니다.', { kind: 'info', timeout: 1800 });
      return;
    }
    // 지금 브랜치는 '지금 커밋에서'와 같다. 다른 브랜치는 새 worktree의 시작점이 된다(지금 폴더의 브랜치는 바꾸지 않는다).
    const entries = list.slice(0, 16).map(({ name, current }) => [
      ((ctx.branch ? name === ctx.branch : current) ? '✓ ' : '   ') + name,
      () => { onConfigChange?.({ branch: current ? '' : name, source: 'user' }); sync(); }
    ]);
    window.showContextMenu?.(entries, rect.left, Math.max(12, rect.top - Math.min(entries.length, 12) * 28 - 20), '새 worktree를 시작할 브랜치');
  };

  for (const option of [wtLocal, wtIsolated]) {
    option.onclick = () => {
      if (mode !== 'chat') return;
      const want = option.dataset.value === 'worktree';
      const ctx = getContext?.() ?? {};
      if (Boolean(ctx.worktree) !== want) onConfigChange?.({ worktree: want, source: 'user' });
      sync();
    };
  }

  ctxChip.onclick = () => onOpenSession?.(ctxChip);

  // ── 제출 / 입력 이벤트 ───────────────────────────────────────────────
  let submitLock = false;
  function doSubmit(forceQueue = false) {
    if (submitLock) return;
    const ctx = getContext?.() ?? {};
    if (ctx.disabled || ctx.offline) return;
    const raw = textarea.value.trim();
    if (!raw && !attachments.length) return;
    submitLock = true;
    try {
      const payload = { text: raw, attachments: [...attachments], forceQueue };
      const handler = forceQueue && onQueue ? onQueue : onSubmit;
      const ok = handler?.(payload);
      if (ok !== false) {
        textarea.value = '';
        attachments.length = 0;
        renderAttachBar();
        hideSuggest();
      }
    } finally {
      queueMicrotask(() => { submitLock = false; });
    }
  }

  sendBtn.onclick = () => doSubmit(false);
  queueBtn.onclick = () => doSubmit(true);

  textarea.addEventListener('input', () => { updateSuggest(); });
  textarea.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || event.repeat) return;
    if (suggest.handleKeydown(event)) return;
    if (event.key === 'Escape' && modelPopCtl.isOpen()) {
      event.preventDefault();
      closeModelPopover();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      doSubmit(false);
    } else if (event.key === 'Escape' && onEscape) {
      event.preventDefault();
      onEscape();
    }
  });

  textarea.addEventListener('paste', async event => {
    const items = [...(event.clipboardData?.items ?? [])];
    const imgItem = items.find(it => it.type && it.type.startsWith('image/'));
    if (!imgItem || !window.workbench?.saveAttachment) return;
    event.preventDefault();
    try {
      const blob = imgItem.getAsFile();
      if (!blob) return;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const saved = await window.workbench.saveAttachment(bytes, blob.type || 'image/png');
      const filePath = typeof saved === 'string' ? saved : saved?.path;
      if (filePath) {
        const name = filePath.split(/[\\/]/).at(-1) || 'image.png';
        addAttachment({ name, path: filePath, kind: 'image' });
        window.toast?.('스크린샷을 첨부했습니다: ' + name, { kind: 'info', timeout: 2000 });
      }
    } catch (error) { window.report?.(error); }
  });

  // ── 상태 동기화 ──────────────────────────────────────────────────────
  function fetchBranchIfNeeded(cwd) {
    if (!cwd || !window.workbench?.gitStatus) return '';
    const cached = branchCache.get(cwd);
    if (cached && Date.now() - cached.at < 20000) return cached.branch;
    branchCache.set(cwd, { at: Date.now(), branch: cached?.branch ?? '' });
    window.workbench.gitStatus(cwd).then(st => {
      const b = st?.branch || '';
      branchCache.set(cwd, { at: Date.now(), branch: b });
      if (b !== cached?.branch) sync();
    }).catch(() => {});
    return cached?.branch ?? '';
  }

  function setSwitchStatus(status) {
    localSwitchStatus = status || null;
    sync();
  }

  function sync() {
    const ctx = getContext?.() ?? {};
    const provider = ctx.provider || '';
    const showSel = shouldShowSelectorRow({ mode, provider });
    selectors.hidden = !showSel;

    const streaming = Boolean(ctx.streaming);
    const offline = Boolean(ctx.offline);
    const disabled = Boolean(ctx.disabled) || offline;
    const activeWave = streaming && !offline && !disabled && !ctx.waiting;
    waveWrap.hidden = !activeWave;
    box.dataset.streaming = String(activeWave);
    box.dataset.offline = String(offline);
    stopBtn.hidden = !streaming;
    // ctx.steer: 일하는 중에도 글을 끼워 넣을 수 있는 채팅. 보내기가 '지금 끼워 넣기'가 되고, 끝난 뒤에 보낼 글은 따로 담는다.
    const steer = mode === 'chat' && streaming && Boolean(ctx.steer);
    sendBtn.hidden = mode === 'chat' && streaming && !steer;
    sendBtn.classList.toggle('steer', steer);
    if (steer && sendBtn.textContent !== '지금 끼워 넣기') sendBtn.textContent = '지금 끼워 넣기';
    if (!steer && !sendBtn.querySelector('svg')) setPanelIcon(sendBtn, 'arrow-up');
    if (mode === 'chat') queueBtn.hidden = !streaming || !ctx.queueLabel;
    if (ctx.placeholder && textarea.placeholder !== ctx.placeholder) textarea.placeholder = ctx.placeholder;
    sendBtn.setAttribute('aria-label', offline ? '연결 대기 중' : steer ? '지금 끼워 넣기' : ctx.busy ? '다음 차례에 보내기' : '전송');
    if (ctx.queueLabel) { queueBtn.textContent = ctx.queueLabel; queueBtn.title = '지금 하는 일이 끝나면 보냅니다'; }
    sendBtn.disabled = disabled;
    queueBtn.disabled = disabled;
    if (offline) {
      sendBtn.title = '연결 대기 중 · 초안은 보존됩니다';
      delete sendBtn.dataset.queued;
    } else if (steer) {
      sendBtn.title = '하는 일에 지금 끼워 넣습니다 (Enter)';
      delete sendBtn.dataset.queued;
    } else if (ctx.busy) {
      sendBtn.title = '대기열에 추가 (Enter)';
      sendBtn.dataset.queued = 'true';
    } else {
      sendBtn.title = '전송 (Enter)';
      delete sendBtn.dataset.queued;
    }

    if (!showSel) {
      if (modelPopCtl.isOpen()) closeModelPopover();
      return;
    }

    const caps = ensureCapabilities(provider, () => sync());
    const cliConfig = ensureCliConfig(provider, () => sync());
    const readOnlyLoc = mode === 'terminal';

    // 왼쪽 위치 칩
    const cwd = ctx.cwd || '';
    folderText.textContent = folderBaseName(cwd);
    folderChip.title = cwd || '작업 폴더 미지정';
    folderChip.dataset.readonly = String(readOnlyLoc);
    folderCaret.hidden = readOnlyLoc;

    const branch = ctx.branch || fetchBranchIfNeeded(cwd);
    branchText.textContent = branch || '브랜치';
    const madeWorktree = Boolean(ctx.worktreeMade), fixedBranch = readOnlyLoc || madeWorktree;
    branchChip.title = !branch ? (fixedBranch ? '브랜치 정보 없음' : '브랜치 목록 확인') : ctx.branch ? `새 worktree를 시작할 브랜치: ${branch}` : `브랜치: ${branch}`;
    branchChip.dataset.readonly = String(fixedBranch);
    branchCaret.hidden = fixedBranch;

    const isolated = Boolean(ctx.worktree);
    wtChip.dataset.active = String(isolated);
    wtChip.dataset.readonly = String(readOnlyLoc || mode !== 'chat');
    for (const option of [wtLocal, wtIsolated]) {
      const on = (option.dataset.value === 'worktree') === isolated;
      option.setAttribute('aria-pressed', String(on));
      option.disabled = (mode !== 'chat' || madeWorktree) && !on;
    }
    wtLocal.title = mode !== 'chat' ? '기본 작업 폴더' : madeWorktree ? '이미 worktree에서 일하고 있습니다. 나오려면 폴더를 고르세요' : '지금 작업 폴더에서 이어갑니다';
    wtIsolated.title = mode === 'chat'
      ? madeWorktree ? 'worktree에서 일하고 있습니다' : (isolated ? '다음 턴 전에 새 worktree(격리 브랜치)에서 이어갑니다' : '고르면 다음 턴 전에 새 worktree(격리 브랜치)를 만듭니다')
      : 'worktree 작업 폴더';

    // 오른쪽 실행 설정 칩
    const seen = seenModel(ctx.session);
    const nameOf = id => resolveDisplayWithAlias(provider, id, id === ctx.model ? null : id);
    // 지금 보낸 요청이 이미 고른 모델로 가고 있으면 '다음 요청부터'가 아니다.
    const nextNote = mode === 'chat' && !ctx.modelLocked && ctx.sentModel !== (ctx.model || '')
      ? nextModelNote({ next: ctx.model || cliConfig?.model, seen, tui: ctx.tui }, (a, b) => window.hermitAgents?.sameModel?.(provider, a, b) ?? null, nameOf) : null;
    const mismatchNextStart = mode === 'terminal' && isModelMismatch(provider, ctx.model, saidModel(ctx.session) ?? ctx.session?.model)
      ? { text: '다음 시작 때 적용', kind: 'info' }
      : null;
    const st = ctx.switchStatus ?? localSwitchStatus ?? nextNote ?? mismatchNextStart;
    if (st?.text) {
      switchStatusEl.textContent = st.text;
      switchStatusEl.title = st.text;
      switchStatusEl.dataset.kind = st.kind || 'info';
      switchStatusEl.hidden = false;
      switchStatusEl.style.cursor = st.openSession && onOpenSession ? 'pointer' : '';
      switchStatusEl.onclick = st.openSession && onOpenSession ? e => { e.stopPropagation(); onOpenSession(switchStatusEl); } : null;
    } else {
      switchStatusEl.textContent = '';
      switchStatusEl.title = '';
      switchStatusEl.hidden = true;
      switchStatusEl.style.cursor = '';
      switchStatusEl.onclick = null;
    }

    const modelUnsupported = caps?.model?.supported === false;
    // 대화의 단추는 다음 요청의 값, 터미널은 마지막 답의 값이다. 모델과 추론을 다른 때의 값으로 섞지 않는다.
    const effectiveEffort = mode === 'chat' || !seen ? ctx.effort : seen.effort;
    const chipLabel = () => mode === 'chat' ? nextModelLabel(provider, ctx.model, ctx.session, cliConfig)
      : modelDisplayLabel(provider, ctx.model, ctx.session, cliConfig).replace(/^기본 · (?=.+)/, '');
    const effPart = effortShortLabel(effectiveEffort);
    if (ctx.modelLocked) {
      closeModelPopover();
      renderModelLabel(modelText, 'CLI 기본값', '');
      modelChip.disabled = true;
      modelChip.title = ctx.modelLocked;
    } else if (modelUnsupported) {
      const agyLabel = mode === 'chat' ? nextModelLabel(provider, null, null, cliConfig) : modelDisplayLabel(provider, null, ctx.session, cliConfig).replace(/^기본 · (?=.+)/, '');
      renderModelLabel(modelText, agyLabel, effPart);
      modelChip.disabled = false;
      const rawTip = ctx.session?.model
        ? `${ctx.session.model}${ctx.session.modelSource === 'screen' ? ' · 화면 기준' : ''}\n${provider || '이 CLI'}는 모델 선택 인수를 지원하지 않습니다`
        : `${provider || '이 CLI'}는 모델 선택 인수를 지원하지 않습니다`;
      modelChip.title = rawTip;
    } else {
      modelChip.disabled = false;
      renderModelLabel(modelText, chipLabel(), effPart);
      const rawModelId = mode === 'chat' ? ctx.model || cliConfig?.model || '' : ctx.session?.model || ctx.model || cliConfig?.model || '';
      const previewStr = ctx.permissionOptions ? '' : formatArgsPreview({
        provider,
        model: ctx.model,
        effort: ctx.effort,
        permission: ctx.permission,
        capabilities: caps,
        mode
      });
      const tipParts = [];
      if (rawModelId) tipParts.push(rawModelId + (mode !== 'chat' && seen?.screen ? ' · 화면 기준' : ''));
      if (mode === 'chat') tipParts.push(seen ? '마지막 응답 ' + nameOf(seen.model) + (seen.screen ? ' · 화면 기준' : '') : ['마지막 응답 확인 전', lastAliasNote(provider, ctx.model || cliConfig?.model)].filter(Boolean).join(' · '));
      if (previewStr) tipParts.push(previewStr);
      modelChip.title = tipParts.join('\n');
    }

    permText.textContent = ctx.permissionOptions?.find(option => option.value === ctx.permission)?.shortLabel ?? permissionShortLabel(provider, ctx.permission || 'default', caps, mode);
    compact.textContent = ['실행 옵션', permText.textContent, modelText.dataset.model].filter(Boolean).join(' · ');
    const scope = mode === 'terminal' ? '다음 터미널 시작 때 적용' : '이 대화의 다음 요청부터 적용';
    compact.ariaLabel = compact.title = compact.textContent + ' · ' + scope;
    permChip.ariaLabel = permChip.title = '권한 모드 · ' + permText.textContent + ' · ' + scope;
    modelChip.ariaLabel = modelChip.title = ['모델과 추론', modelChip.title, ctx.modelLocked ? '' : scope].filter(Boolean).join(' · ');
    folderChip.ariaLabel = '작업 폴더 · ' + folderChip.title;
    branchChip.ariaLabel = branchChip.title;

    // A4·S5: 채팅에서 세션 시작 전에는 컨텍스트 칩을 숨기되, 터미널 컴포저 병합 또는 세션 기록이 있을 때는
    // 컨텍스트 미조회 상태라도 세션 상세 진입점('—')을 유지한다.
    const hasSessionCtx = Boolean(ctx.session && Number.isFinite(ctx.session.contextTokens) && ctx.session.contextTokens >= 0);
    const showCtxChip = hasSessionCtx || Boolean(ctx.session) || (mode === 'terminal' && Boolean(onOpenSession));
    ctxChip.hidden = !showCtxChip;
    if (showCtxChip) {
      const ctxFmt = formatContextChip(hasSessionCtx ? ctx.session : null);
      ctxRingHost.replaceChildren(makeContextRingSvg(ctxFmt.pct));
      ctxText.textContent = ctxFmt.label;
      ctxChip.title = ctxFmt.title;
      if (ctxFmt.pct != null && ctxFmt.pct >= 80) ctxChip.dataset.level = 'warn';
      else delete ctxChip.dataset.level;
    }

    if (modelPopCtl.isOpen()) modelPopCtl.render();
  }

  function destroy() {
    modelPopCtl.destroy();
  }

  return {
    el,
    textarea,
    queueBar,
    attachBar,
    suggestPop,
    modelPopover,
    getValue: () => textarea.value,
    setValue: v => { textarea.value = String(v ?? ''); },
    clearInput: () => { textarea.value = ''; },
    getAttachments: () => [...attachments],
    clearAttachments: () => { attachments.length = 0; renderAttachBar(); },
    addAttachment,
    focus: () => textarea.focus(),
    sync,
    renderAttachBar,
    hideSuggest,
    openModelPopover,
    closeModelPopover,
    setSwitchStatus,
    destroy
  };
}

if (typeof window !== 'undefined') {
  window.hermitComposerBar = { create: createComposerBar, createModelPopoverController, capsCache, cliConfigCache };
}
