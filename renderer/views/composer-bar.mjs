// U4-A: 채팅·터미널 공통 컴포저 바(createComposerBar).
// 둥근 입력 상자(+ 첨부 / 입력 / ↑ 전송·■ 중단) + 아래 선택 줄(폴더·브랜치·worktree | 모델·추론·권한·컨텍스트 원형 게이지)
// + 위로 열리는 모델·추론 팝오버(폭 280px) + @멘션·/프리셋·이미지 붙여넣기.
import { canRestartResume } from '../core/agent-actions.mjs';
import { defaultSlashPresets, detectTrigger } from '../core/composer-queue.mjs';
import {
  isValidModelId,
  shouldShowSelectorRow,
  effortOptionsFor,
  permissionOptionsFor,
  permissionShortLabel,
  formatArgsPreview,
  formatContextChip
} from '../core/composer-rules.mjs';

const capsCache = new Map(); // provider -> caps object
const capsPending = new Map(); // provider -> Promise
const cliConfigCache = new Map(); // provider -> { at, data }
const cliConfigPending = new Map(); // provider -> Promise
const CLI_CONFIG_TTL_MS = 30 * 1000;
const fileCache = new Map(); // cwd -> { at, files }
const branchCache = new Map(); // cwd -> { at, branch }

export function ensureCapabilities(provider, onLoaded) {
  if (!provider || !['claude', 'codex', 'agy'].includes(provider)) return null;
  if (capsCache.has(provider)) return capsCache.get(provider);
  if (!capsPending.has(provider) && typeof window !== 'undefined' && window.workbench?.agentCapabilities) {
    const p = window.workbench.agentCapabilities(provider).then(res => {
      capsPending.delete(provider);
      if (res) capsCache.set(provider, res);
      onLoaded?.(res);
      return res;
    }).catch(() => { capsPending.delete(provider); return null; });
    capsPending.set(provider, p);
  }
  return null;
}

export function ensureCliConfig(provider, onLoaded) {
  if (!provider || !['claude', 'codex', 'agy'].includes(provider)) return null;
  const cached = cliConfigCache.get(provider);
  if (cached && Date.now() - cached.at < CLI_CONFIG_TTL_MS) return cached.data;
  if (!cliConfigPending.has(provider) && typeof window !== 'undefined' && window.workbench?.agentCliConfig) {
    const p = window.workbench.agentCliConfig(provider).then(res => {
      cliConfigPending.delete(provider);
      if (res) cliConfigCache.set(provider, { at: Date.now(), data: res });
      onLoaded?.(res);
      return res;
    }).catch(() => { cliConfigPending.delete(provider); return null; });
    cliConfigPending.set(provider, p);
  }
  return cached?.data ?? null;
}

function setIcon(el, name) {
  if (typeof window !== 'undefined' && typeof window.setPanelIconSvg === 'function') {
    window.setPanelIconSvg(el, name);
  }
}

export function makeContextRingSvg(pct) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('composer-ctx-ring');
  const r = 5.5;
  const c = 2 * Math.PI * r;
  const track = document.createElementNS(ns, 'circle');
  track.setAttribute('cx', '8');
  track.setAttribute('cy', '8');
  track.setAttribute('r', String(r));
  track.setAttribute('fill', 'none');
  track.setAttribute('stroke', 'currentColor');
  track.setAttribute('stroke-opacity', '0.24');
  track.setAttribute('stroke-width', '2');
  svg.append(track);
  if (Number.isFinite(pct)) {
    const fill = document.createElementNS(ns, 'circle');
    fill.setAttribute('cx', '8');
    fill.setAttribute('cy', '8');
    fill.setAttribute('r', String(r));
    fill.setAttribute('fill', 'none');
    fill.setAttribute('stroke', 'currentColor');
    fill.setAttribute('stroke-width', '2');
    fill.setAttribute('stroke-linecap', 'round');
    const dash = Number(((c * Math.max(0, Math.min(100, pct))) / 100).toFixed(2));
    fill.setAttribute('stroke-dasharray', `${dash} ${c.toFixed(2)}`);
    fill.setAttribute('transform', 'rotate(-90 8 8)');
    svg.append(fill);
  }
  return svg;
}

function folderBaseName(cwd) {
  if (!cwd) return '폴더 없음';
  return String(cwd).split(/[\\/]/).filter(Boolean).at(-1) || cwd;
}

function resolveDisplayWithAlias(provider, modelId, sessionModel = null) {
  const agents = typeof window !== 'undefined' ? window.hermitAgents : null;
  const sessions = typeof window !== 'undefined' ? window.hermitSessions : null;
  let resolved = null;
  if (agents?.isModelAlias?.(provider, modelId)) {
    if (sessionModel && agents.inferAliasFromModel?.(provider, sessionModel) === String(modelId).toLowerCase()) {
      resolved = sessionModel;
    } else {
      resolved = sessions?.resolveAlias?.(provider, modelId) ?? null;
    }
  }
  return agents?.displayModel?.(provider, modelId, { resolved }) || modelId;
}

export function modelDisplayLabel(provider, modelId, session = null, cliConfig = null) {
  const agents = typeof window !== 'undefined' ? window.hermitAgents : null;
  const sessionModel = session?.model || null;
  // A4: 실행 중에는 세션 기록(session.model)을 우선한다.
  if (sessionModel) {
    return resolveDisplayWithAlias(provider, sessionModel, sessionModel);
  }
  if (!modelId) {
    if (cliConfig?.model) {
      return '기본 · ' + resolveDisplayWithAlias(provider, cliConfig.model);
    }
    return provider === 'agy' ? 'agy' : 'CLI 기본값';
  }
  if (agents?.displayModel) {
    return resolveDisplayWithAlias(provider, modelId, sessionModel);
  }
  const list = agents?.models?.(provider) ?? [];
  const found = list.find(m => m.id === modelId);
  return found ? found.label : modelId;
}

export function isModelMismatch(provider, selectedModel, sessionModel) {
  if (!selectedModel || !sessionModel) return false;
  const sel = String(selectedModel).trim().toLowerCase();
  const ses = String(sessionModel).trim().toLowerCase();
  if (sel === ses) return false;
  const agents = typeof window !== 'undefined' ? window.hermitAgents : null;
  if (agents?.isModelAlias?.(provider, sel)) {
    return agents.inferAliasFromModel?.(provider, ses) !== sel;
  }
  return true;
}

export function effortShortLabel(effort) {
  const map = { none: '없음', low: '낮음', medium: '중간', high: '높음', xhigh: '매우 높음', max: '최대' };
  return effort ? (map[effort] || effort) : '';
}

export function renderModelLabel(host, label, effort) {
  const level = effort || '추론 기본';
  if (host.dataset.model === label && host.dataset.level === level) return;
  host.dataset.model = label;
  host.dataset.level = level;
  const name = document.createElement('span');
  name.className = 'cmp-model-name';
  name.textContent = label;
  const badge = document.createElement('span');
  badge.className = 'cmp-model-level';
  badge.textContent = level;
  host.replaceChildren(name,badge);
}

// E1: 컴포저 바·에이전트 실행 줄 공용 권한 모드 메뉴.
export function openPermissionMenu({ anchorEl, mode = 'terminal', getContext, onConfigChange, onSync } = {}) {
  const ctx = getContext?.() ?? {};
  const provider = ctx.provider || 'claude';
  const caps = ensureCapabilities(provider, () => onSync?.());
  const opts = permissionOptionsFor(provider, caps, mode);
  const rect = anchorEl?.getBoundingClientRect?.() ?? { left: 120, top: 200 };
  const entries = opts.map(o => [
    (ctx.permission === o.value ? '✓ ' : '   ') + o.label + (o.note ? ` (${o.note})` : ''),
    () => {
      onConfigChange?.({ permission: o.value, source: 'user' });
      onSync?.();
    }
  ]);
  window.showContextMenu?.(
    entries,
    Math.max(8, rect.left - 80),
    Math.max(12, rect.top - entries.length * 30 - 16),
    mode === 'terminal' ? '권한 · 다음 시작 때 적용' : '권한 모드'
  );
}

// E1: 컴포저 바·에이전트 실행 줄 공용 모델·추론 팝오버 컨트롤러.
export function createModelPopoverController({
  popoverEl,
  triggerEl,
  mode = 'terminal',
  getContext,
  onConfigChange,
  onSync
} = {}) {
  let open = false;
  let customModelMode = false;
  let customModelError = '';

  let draft, original, renderedKey, committed = false;
  const staging = mode === 'terminal';
  // T10: 마우스 클릭·Enter·Space는 모두 버튼의 click 한 경로로 들어온다. 이미 고른 값을 다시 고르면(더블클릭·연타)
  // 아무것도 실행하지 않아 같은 설정 변경이 두 번 나가지 않는다.
  function choose(patch) {
    const now = staging ? draft : (getContext?.() ?? {});
    const same = Object.entries(patch).every(([key, value]) => (now?.[key] ?? null) === (value ?? null));
    if (same && !customModelMode) { if (!staging && 'model' in patch) { close(); triggerEl?.focus?.(); } return; }
    if (!staging) {
      onConfigChange?.({...patch,source:'user'});
      if ('model' in patch) { close(); triggerEl?.focus?.(); }   // 키보드로 골라도 마우스로 골라도 초점은 원래 단추로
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
    if (!window.workbench?.modelCatalog || !window.hermitAgents.isAgent(provider)) return;
    if (force) capsCache.delete(provider);
    window.workbench.modelCatalog(provider,force).catch(()=>null).then(result => {
      if (!open || ticket !== request || getContext?.()?.provider !== provider) return;
      metadata = result;
      catalog = result?.models ?? [];
      render();
    });
  }
  let target;
  function place() {
    if (!open || !triggerEl || !popoverEl) return;
    const r = triggerEl.getBoundingClientRect();
    if (!r.width || !triggerEl.isConnected) return close();
    // T08: 아래 끝은 상태 표시줄 위(공용 사용 가능 영역).
    const floor = window.hermitPopoverPlacement?.bounds().bottom ?? innerHeight - 4;
    const up = r.top - 14, down = floor - r.bottom - 10;
    const chat = triggerEl.closest('.agent-chat-tab');
    const bounds = (chat ?? triggerEl.closest('.terminal-pane'))?.getBoundingClientRect();
    const left = Math.max(8, bounds?.left ?? 8);
    const right = Math.min(innerWidth - 8, bounds?.right ?? innerWidth - 8);
    const width = Math.min(328, !chat && right-left < 280 ? innerWidth-16 : right-left);
    Object.assign(popoverEl.style, { position:'fixed', margin:'0', inset:'auto', width:width+'px',
      maxWidth:'none', left:Math.max(8, Math.min(innerWidth-width-8, Math.max(left, Math.min(r.left, right-width))))+'px',
      maxHeight:Math.min(440, Math.max(up, down))+'px',
      ...(up >= down ? {bottom:innerHeight-r.top+6+'px'} : {top:r.bottom+6+'px'}) });
  }
  const selection = e => { if (open && target && e.detail.paneId !== target) close(); };
  function close() {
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

  function render() {
    if (!popoverEl || !open) return;
    const current = getContext?.() ?? {};
    if (current.provider !== original.provider || current.pane !== original.pane || current.pane?.runId !== original.runId) return close();
    const owner = current.pane?.tab?.task ?? current.pane;
    const reservation = owner?.modelReservation?.provider === current.provider && (owner !== current.pane || owner.modelReservation.runId === current.pane.runId) ? owner.modelReservation : null;
    const ctx = staging ? {...current,...draft} : current;
    const provider = ctx.provider || 'claude';
    const caps = ensureCapabilities(provider, () => { if (open) render(); onSync?.(); });
    const cliConfig = ensureCliConfig(provider, () => { if (open) render(); onSync?.(); });
    const models = window.hermitAgents?.visibleModels?.(provider, catalog) ?? window.hermitAgents?.models?.(provider) ?? [];
    const modelUnsupported = caps?.model?.supported === false || (provider === 'agy' && caps?.model?.supported !== true);

    const recents = window.hermitAgents?.visibleRecentModels?.(provider,catalog) ?? [];
    const key = JSON.stringify([provider,metadata?.source,metadata?.fetchedAt,models,recents,caps,cliConfig,ctx.model,ctx.effort,ctx.permission,
      ctx.session?.model,ctx.session?.effort,ctx.session?.modelSource,current.model,current.effort,
      reservation?.model,reservation?.effort,!!reservation,customModelMode,customModelError,!!catalog,
      current.pane?.hookState,!!current.session?.sessionId,!!current.pane?.session?.id,
      !!current.pane?.tab?.task?.sessionId,!!current.pane?.tab?.task?.threadId,
      window.hermitModelSwitch?.isInputDirty(current.pane?.id),
      models.map(m=>window.hermitSessions?.resolveAlias?.(provider,m.id))]);
    if (renderedKey === key) return;
    const frag = document.createDocumentFragment();

    const listSec = document.createElement('div');
    listSec.className = 'cmp-pop-section cmp-model-list';
    if (staging) {
      const summary = document.createElement('div');
      summary.className = 'cmp-model-summary';
      const title = document.createElement('strong');
      title.textContent = (window.hermitAgents?.name?.(provider) || provider) + ' · 모델 및 추론';
      summary.append(title);
      for (const [label,model,effort] of [
        [ctx.session?.modelSource === 'screen' ? '현재 화면' : '현재 실행',ctx.session?.model,ctx.session?.effort],
        ['실행 인수',current.pane?.launchConfig?.model,current.pane?.launchConfig?.effort],
        ['다음 시작',reservation ? reservation.model : current.model,reservation ? reservation.effort : current.effort]
      ]) {
        const row = document.createElement('div');
        const key = document.createElement('span');
        key.textContent = label;
        const fallback = label === '다음 시작' || label === '실행 인수' ? '기본' : '미확인';
        row.append(key, (model ? resolveDisplayWithAlias(provider,model) : fallback) + ' · ' + (effortShortLabel(effort) || fallback));
        summary.append(row);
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
      frag.append(summary);
    }
    const head = document.createElement('div');
    head.className = 'cmp-pop-title';
    head.textContent = '모델';
    listSec.append(head);
    if (window.hermitAgents?.isAgent?.(provider)) {
      const source = metadata?.source === 'cli' ? 'CLI 목록' : metadata?.source === 'config' ? '별칭·설정'
        : metadata?.fetchedAt ? '조회 실패 · 이전 목록' : catalog ? '조회 실패 · 기본 목록' : '조회 중';
      head.textContent = '모델 · '+source+(metadata?.fetchedAt ? ' · '+new Date(metadata.fetchedAt).toLocaleTimeString() : '');
      if (metadata?.expiresAt) head.title = '만료 '+new Date(metadata.expiresAt).toLocaleString();
      const refresh = document.createElement('button');
      refresh.type = 'button';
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
    } else {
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
        const name = document.createElement('strong');
        name.textContent = m.label+(m.removed?' · 제거됨':'');
        row.disabled = !!m.removed;
        const desc = document.createElement('small');
        const cachedAliasId = window.hermitAgents?.isModelAlias?.(provider, m.id)
          ? window.hermitSessions?.resolveAlias?.(provider, m.id)
          : null;
        const cachedLabel = cachedAliasId ? window.hermitAgents?.displayModel?.(provider, cachedAliasId) : null;
        desc.textContent = cachedLabel
          ? [m.desc, `지난 실행 기준 ${cachedLabel}`].filter(Boolean).join(' · ')
          : (m.desc || '');
        row.title = cachedAliasId || m.id;
        textWrap.append(name, desc);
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
        defName.textContent = `CLI 기본값: 지금 ${resolvedLabel}`;
        defDesc.textContent = `${cliConfig.source || 'CLI 설정'}의 ${cliConfig.model}`;
        defRow.title = `CLI 기본값: 지금 ${resolvedLabel} (${cliConfig.source || 'CLI 설정'}의 ${cliConfig.model})`;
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
      listSec.append(defRow);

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
        form.onsubmit = e => {
          e.preventDefault();
          const val = input.value.trim();
          if (!isValidModelId(val)) {
            customModelError = '영문·숫자·._:- 만 1~64자로 입력하세요.';
            input.setCustomValidity(customModelError);
            input.reportValidity();
            input.oninput = () => input.setCustomValidity('');
            return;
          }
          window.hermitAgents?.rememberCustomModel?.(provider, val);
          choose({model: val});
        };
        listSec.append(form);
        if (customModelError) {
          const err = document.createElement('p');
          err.className = 'cmp-pop-error';
          err.textContent = customModelError;
          listSec.append(err);
        }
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
    frag.append(listSec);

    const allowed = models.find(m => m.id === (ctx.model || ctx.session?.model))?.efforts;
    const effectiveCaps = allowed?.length && caps?.effort?.supported
      ? {...caps,effort:{...caps.effort,values:(caps.effort.values ?? []).filter(v=>allowed.includes(v))}}
      : caps;
    const efforts = effortOptionsFor(provider, effectiveCaps).filter(e => !e.value || !allowed?.length || allowed.includes(e.value));
    if (!efforts.length) {
      const hint = document.createElement('p');
      hint.className = 'cmp-pop-note';
      hint.textContent = caps?.effort?.supported === false ? '추론 수준 · 이 CLI에서는 지원을 확인하지 못했습니다.' : '추론 수준 · 진단 정보 없음';
      frag.append(hint);
    }
    if (!staging && ctx.session?.effort && ctx.effort && ctx.session.effort !== ctx.effort) {
      const hint = document.createElement('p');
      hint.className = 'cmp-pop-note';
      hint.textContent = '현재 추론 ' + effortShortLabel(ctx.session.effort) + ' · 설정 ' + effortShortLabel(ctx.effort);
      frag.append(hint);
    }
    if (efforts.length) {
      const effSec = document.createElement('div');
      effSec.className = 'cmp-pop-section';
      const effHead = document.createElement('div');
      effHead.className = 'cmp-pop-title';
      effHead.textContent = '추론 수준';
      const seg = document.createElement('div');
      seg.className = 'cmp-effort-seg';
      for (const opt of efforts) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cmp-effort-btn';
        b.dataset.effort = opt.value ?? 'default';
        const isOn = (ctx.effort ?? null) === opt.value;
        b.setAttribute('aria-pressed', String(isOn));
        b.textContent = opt.label;
        if (opt.value === null) {
          b.title = cliConfig?.effort
            ? `CLI 기본값: ${effortShortLabel(cliConfig.effort)} (${cliConfig.source || 'CLI 설정'}의 ${cliConfig.effort})`
            : 'CLI 기본값 (추가 인수 없음)';
        } else {
          b.title = opt.value;
        }
        b.onclick = () => {
          choose({effort:opt.value});
        };
        seg.append(b);
      }
      effSec.append(effHead, seg);
      frag.insertBefore(effSec,listSec);
    }

    const preview = document.createElement('div');
    preview.className = 'cmp-pop-preview';
    const previewText = formatArgsPreview({
      provider,
      model: ctx.model,
      effort: ctx.effort,
      permission: ctx.permission,
      capabilities: effectiveCaps
    });
    preview.textContent = previewText;
    if (previewText === '추가 인수 없음') preview.dataset.empty = 'true';
    preview.title = previewText;
    frag.append(preview);
    if (staging) {
      const controls = document.createElement('div');
      controls.className = 'cmp-model-actions';
      const patch = {};
      for (const key of ['model','effort']) if (draft[key] !== (current[key] ?? null)) patch[key] = draft[key];
      const removed = models.some(m=>m.id===ctx.model && m.removed);
      const invalid = removed || (ctx.effort && !efforts.some(e=>e.value===ctx.effort));
      if (Object.keys(patch).length) {
        const selected=document.createElement('div');
        selected.className='cmp-pop-note';
        selected.textContent='선택 중  '+(ctx.model ? resolveDisplayWithAlias(provider,ctx.model) : '기본')+' · '+(effortShortLabel(ctx.effort)||'기본');
        frag.insertBefore(selected,preview);
      }
      if (invalid) preview.textContent = removed ? '제거된 모델입니다. 다른 모델을 선택하세요.' : '이 모델에 맞는 추론 수준을 선택하세요.';
      const action = (text,fn,disabled=false) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = text;
        button.disabled = disabled;
        button.onclick = fn;
        controls.append(button);
      };
      const commit = nextOnly => {
        if (committed) return;   // T10: 같은 열림에서 적용은 한 번만(Enter 반복·연타)
        committed = true;
        const now = getContext?.();
        close();
        triggerEl?.focus?.();
        if (now?.pane !== original.pane || now?.provider !== provider || now?.pane?.runId !== original.runId || now?.pane?.exited) return;
        onConfigChange?.({...patch,nextOnly,source:'user'});
        onSync?.();
      };
      const disabled = !!invalid || !Object.keys(patch).length || customModelMode;
      action('취소',close);
      action('다음 시작에 적용',()=>commit(true),disabled);
      const pane = current.pane;
      const session = current.session;
      const busy = ['working','waiting'].includes(pane?.hookState) || pane?.commandRunning || window.hermitModelSwitch?.isInputDirty(pane?.id);
      const resume = canRestartResume({provider,actions:window.hermitAgents.actions(provider),
        sessionId:session?.sessionId || pane?.session?.id || pane?.tab?.task?.sessionId || pane?.tab?.task?.threadId,
        hasTranscript:!!(session && session.modelSource!=='screen' && (session.turns || session.model || session.sessionId)),
        isIdle:!busy,hasRunningTool:!!pane?.commandRunning});
      const slash = provider === 'claude' && patch.model && !('effort' in patch);
      const known = (!ctx.model || caps?.model?.supported===true) && (!ctx.effort || caps?.effort?.supported===true);
      if (!disabled && (!known || busy || (!slash && !resume.ok))) {
        const reason = document.createElement('p');
        reason.className = 'cmp-pop-note';
        reason.textContent = !known ? '지원 미확인 · CLI 진단 필요' : busy ? '작업·입력 대기 중 · 예약만 가능' : resume.reason;
        frag.insertBefore(reason,preview);
      }
      if (known && (resume.ok || slash) && !busy) {
        action(slash ? '지금 적용' : '재시작 후 적용',()=>commit(false),disabled);
      }
      frag.append(controls);
    }

    const focused = popoverEl.contains(document.activeElement) ? document.activeElement : null;
    const index = [...popoverEl.querySelectorAll('button,input')].indexOf(focused);
    if (focused?.tagName === 'INPUT' && customModelMode) return;
    renderedKey = key;
    if (popoverEl.childNodes.length === frag.childNodes.length &&
        [...frag.childNodes].every((node,i) => node.isEqualNode(popoverEl.childNodes[i]))) return;
    const y = popoverEl.scrollTop;
    const listY = popoverEl.querySelector('.cmp-model-list')?.scrollTop ?? 0;
    const rowKey = node => node.hasAttribute('data-model-id') ? 'model/'+node.dataset.modelId : 'effort/'+node.dataset.effort;
    const keyed = '[data-model-id],.cmp-effort-btn[data-effort]';
    const old = new Map([...popoverEl.querySelectorAll(keyed)].map(el=>[rowKey(el),el]));
    for (const node of frag.querySelectorAll(keyed)) {
      const row = old.get(rowKey(node));
      if (!row || !row.isEqualNode(node)) continue;
      row.onclick = node.onclick;
      node.replaceWith(row);
    }
    popoverEl.replaceChildren(frag);
    if (index >= 0) {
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
    original = {pane:ctx.pane,provider:ctx.provider,runId:ctx.pane?.runId};
    draft = {model:ctx.model ?? null,effort:ctx.effort ?? null};
    committed = false;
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
    // T10: 마우스로 열든 Enter로 열든 지금 고른 항목에 초점을 둔다(메뉴가 단추보다 DOM 앞에 있어 Tab으로는 들어갈 수 없다).
    if (open && popoverEl?.matches?.(':popover-open'))
      (popoverEl.querySelector('[data-model-id][data-active=true]') ?? popoverEl.querySelector('button:not(:disabled)'))?.focus({preventScroll:true});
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
    // T10: 누르고 있는 Enter·Space의 반복 입력은 버튼을 다시 누르지 않는다(마우스 한 번 = 키 한 번).
    if (e.repeat && (e.key === 'Enter' || e.key === ' ') && (popoverEl?.contains(e.target) || triggerEl?.contains?.(e.target))) { e.preventDefault(); return; }
    if (open && popoverEl.contains(e.target) && e.target.tagName==='BUTTON' && ['ArrowDown','ArrowRight','ArrowUp','ArrowLeft'].includes(e.key)) {
      e.preventDefault();
      const buttons=[...popoverEl.querySelectorAll('button:not(:disabled)')];
      const i=buttons.indexOf(e.target),delta=['ArrowDown','ArrowRight'].includes(e.key)?1:-1;
      buttons[(i+buttons.length+delta)%buttons.length]?.focus();
    }
    if (open && e.key === 'Escape') {
      e.preventDefault();
      close();
      triggerEl?.focus();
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
  let suggestItems = [];
  let suggestIndex = 0;
  let activeTrigger = null;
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

  const attachBtn = document.createElement('button');
  attachBtn.type = 'button';
  attachBtn.className = 'composer-icon-btn composer-attach-btn';
  attachBtn.title = '첨부(@diff, @error, 파일, 이미지)';
  attachBtn.setAttribute('aria-label', '첨부 추가');
  attachBtn.textContent = '+';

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
  helpBtn.textContent = '?';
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
  sendBtn.textContent = '↑';
  sendBtn.title = '전송 (Enter)';
  sendBtn.setAttribute('aria-label', '전송');

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'composer-icon-btn composer-close-btn';
  closeBtn.textContent = '×';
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
  folderCaret.textContent = '▾';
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
  branchCaret.textContent = '▾';
  branchChip.append(branchIcon, branchText, branchCaret);

  const wtChip = document.createElement('button');
  wtChip.type = 'button';
  wtChip.className = 'composer-sel-chip loc-chip loc-worktree';
  const wtCheck = document.createElement('span');
  wtCheck.className = 'composer-wt-check';
  wtCheck.textContent = '☐';
  const wtText = document.createElement('span');
  wtText.className = 'composer-chip-text';
  wtText.textContent = 'worktree';
  wtChip.append(wtCheck, wtText);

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
  modelCaret.textContent = '▾';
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
  permCaret.textContent = '▾';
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
  selectors.append(locGroup, runGroup);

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
      chip.textContent = (att.kind === 'image' ? '🖼 ' : '📎 ') + att.name;
      chip.title = att.path || att.name;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'composer-chip-rm';
      rm.textContent = '×';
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
  function hideSuggest() {
    suggestPop.hidden = true;
    suggestItems = [];
    activeTrigger = null;
  }

  async function loadProjectFiles(cwd) {
    if (!cwd || !window.workbench?.gitListFiles) return [];
    const cached = fileCache.get(cwd);
    if (cached && Date.now() - cached.at < 15000) return cached.files;
    try {
      const res = await window.workbench.gitListFiles(cwd);
      const files = Array.isArray(res) ? res : (Array.isArray(res?.files) ? res.files : []);
      fileCache.set(cwd, { at: Date.now(), files });
      return files;
    } catch { return []; }
  }

  async function resolveDynamicMention(kind, meta) {
    const ctx = getContext?.() ?? {};
    const pane = ctx.pane;
    if (kind === 'diff') {
      const cwd = ctx.cwd || pane?.promptDirectory || pane?.cwd;
      if (!cwd || !window.workbench?.gitDiff) return '';
      try {
        const res = await window.workbench.gitDiff(cwd);
        const diffText = String(typeof res === 'string' ? res : (res?.diff ?? res?.text ?? '')).trim();
        if (!diffText) { window.toast?.('현재 Git 변경사항이 없습니다.', { kind: 'info', timeout: 1800 }); return ''; }
        return '\n```diff\n' + diffText.slice(0, 4000) + (diffText.length > 4000 ? '\n... (truncated)' : '') + '\n```\n';
      } catch { return ''; }
    }
    if (kind === 'error') {
      const failed = (pane?.records ?? []).slice().reverse().find(r => r.ok === false && r.output);
      if (!failed) { window.toast?.('최근 실패한 명령 기록이 없습니다.', { kind: 'info', timeout: 1800 }); return ''; }
      const summary = window.hermitResultUtils?.extractErrorSummary?.(failed.output) || failed.output.slice(-2000);
      return `\n\`\`\`text\n# ${failed.label}\n${summary.slice(0, 2500)}\n\`\`\`\n`;
    }
    if (kind === 'pane' && meta?.pane) {
      const buf = meta.pane.terminal?.buffer?.active;
      if (!buf) return '';
      const end = buf.baseY + buf.cursorY;
      const start = Math.max(0, end - 29);
      const lines = [];
      for (let i = start; i <= end; i++) {
        const l = buf.getLine(i);
        if (l) lines.push(l.translateToString(true));
      }
      return `\n\`\`\`text\n# pane: ${meta.label}\n${lines.join('\n').trim()}\n\`\`\`\n`;
    }
    return '';
  }

  async function applySuggestion(item) {
    if (!activeTrigger) return;
    const before = textarea.value.slice(0, activeTrigger.start);
    const after = textarea.value.slice(activeTrigger.end);
    let insert = item.insert ?? '';
    if (item.dynamic) insert = await resolveDynamicMention(item.dynamic, item);
    if (activeTrigger.kind === 'slash') {
      textarea.value = insert + (after ? ' ' + after : '');
      textarea.selectionStart = textarea.selectionEnd = textarea.value.length;
    } else {
      textarea.value = before + insert + (insert && !insert.endsWith('\n') ? ' ' : '') + after;
      const nextPos = (before + insert).length + (insert && !insert.endsWith('\n') ? 1 : 0);
      textarea.selectionStart = textarea.selectionEnd = nextPos;
    }
    hideSuggest();
    textarea.focus();
  }

  function renderSuggest() {
    if (!suggestItems.length) { suggestPop.hidden = true; return; }
    suggestPop.hidden = false;
    suggestPop.replaceChildren(...suggestItems.map((item, idx) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'composer-suggest-item';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(idx === suggestIndex));
      const k = document.createElement('strong');
      k.textContent = item.title;
      const d = document.createElement('span');
      d.textContent = item.desc || '';
      row.append(k, d);
      row.onmousedown = e => { e.preventDefault(); applySuggestion(item); };
      return row;
    }));
  }

  async function updateSuggest() {
    const trig = detectTrigger(textarea.value, textarea.selectionStart);
    if (!trig) { hideSuggest(); return; }
    activeTrigger = trig;
    const q = trig.query.toLowerCase();
    if (trig.kind === 'slash') {
      suggestItems = defaultSlashPresets
        .filter(p => !q || p.command.toLowerCase().includes(q) || p.label.toLowerCase().includes(q))
        .map(p => ({ title: p.command, desc: p.label + ' — ' + p.desc, insert: p.prompt }));
    } else {
      const ctx = getContext?.() ?? {};
      const specials = [
        { title: '@diff', desc: '현재 Git 변경사항 첨부', dynamic: 'diff' },
        { title: '@error', desc: '최근 실패한 명령 에러 요약 첨부', dynamic: 'error' }
      ];
      const cur = ctx.pane;
      const otherPanes = typeof panes !== 'undefined'
        ? [...panes.values()].filter(p => p !== cur && p.running).slice(0, 4).map(p => {
          const label = p.tab?.task?.name ?? p.tab?.name ?? '터미널';
          return { title: '@pane:' + label, desc: '다른 패인의 최근 30줄 출력 첨부', dynamic: 'pane', pane: p, label };
        })
        : [];
      const cwd = ctx.cwd || cur?.promptDirectory || cur?.cwd;
      const files = (await loadProjectFiles(cwd))
        .filter(f => !q || f.toLowerCase().includes(q))
        .slice(0, 8)
        .map(f => ({ title: '@' + f, desc: '프로젝트 파일 경로', insert: '@' + f }));
      suggestItems = [...specials, ...otherPanes].filter(s => !q || s.title.toLowerCase().includes(q)).concat(files).slice(0, 10);
    }
    suggestIndex = 0;
    renderSuggest();
  }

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
    if (mode !== 'chat') return;
    const ctx = getContext?.() ?? {};
    if (!ctx.cwd || !window.workbench?.gitBranches) {
      window.toast?.('Git 브랜치를 조회할 폴더가 없습니다.', { kind: 'info', timeout: 1800 });
      return;
    }
    const rect = branchChip.getBoundingClientRect();
    const res = await window.workbench.gitBranches(ctx.cwd).catch(() => null);
    const list = Array.isArray(res) ? res : (Array.isArray(res?.branches) ? res.branches : []);
    if (!list.length) {
      window.toast?.('이 폴더에 Git 브랜치가 없습니다.', { kind: 'info', timeout: 1800 });
      return;
    }
    const entries = list.slice(0, 16).map(b => {
      const name = typeof b === 'string' ? b : (b.name || b.branch || '');
      return [
        (name === ctx.branch ? '✓ ' : '   ') + name,
        () => { onConfigChange?.({ branch: name, source: 'user' }); sync(); }
      ];
    });
    window.showContextMenu?.(entries, rect.left, Math.max(12, rect.top - Math.min(entries.length, 12) * 28 - 20), '브랜치');
  };

  wtChip.onclick = () => {
    if (mode !== 'chat') return;
    const ctx = getContext?.() ?? {};
    onConfigChange?.({ worktree: !ctx.worktree, source: 'user' });
    sync();
  };

  ctxChip.onclick = () => onOpenSession?.(ctxChip);

  // ── 제출 / 입력 이벤트 ───────────────────────────────────────────────
  function doSubmit(forceQueue = false) {
    const raw = textarea.value.trim();
    if (!raw && !attachments.length) return;
    const payload = { text: raw, attachments: [...attachments], forceQueue };
    const handler = forceQueue && onQueue ? onQueue : onSubmit;
    const ok = handler?.(payload);
    if (ok !== false) {
      textarea.value = '';
      attachments.length = 0;
      renderAttachBar();
      hideSuggest();
    }
  }

  sendBtn.onclick = () => doSubmit(false);
  queueBtn.onclick = () => doSubmit(true);

  textarea.addEventListener('input', () => { updateSuggest(); });
  textarea.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (!suggestPop.hidden && suggestItems.length) {
      if (event.key === 'ArrowDown') { event.preventDefault(); suggestIndex = (suggestIndex + 1) % suggestItems.length; renderSuggest(); return; }
      if (event.key === 'ArrowUp') { event.preventDefault(); suggestIndex = (suggestIndex - 1 + suggestItems.length) % suggestItems.length; renderSuggest(); return; }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) { event.preventDefault(); applySuggestion(suggestItems[suggestIndex]); return; }
      if (event.key === 'Escape') { event.preventDefault(); hideSuggest(); return; }
    }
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
    const disabled = Boolean(ctx.disabled);
    stopBtn.hidden = !streaming;
    sendBtn.hidden = mode === 'chat' && streaming;
    sendBtn.disabled = disabled;
    queueBtn.disabled = disabled;
    if (ctx.busy) {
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
    branchText.textContent = branch || '—';
    branchChip.title = branch ? `브랜치: ${branch}` : 'Git 브랜치 없음';
    branchChip.dataset.readonly = String(readOnlyLoc);
    branchCaret.hidden = readOnlyLoc;

    wtCheck.textContent = ctx.worktree ? '☑' : '☐';
    wtChip.dataset.active = String(Boolean(ctx.worktree));
    wtChip.dataset.readonly = String(readOnlyLoc);
    wtChip.title = mode === 'chat'
      ? (ctx.worktree ? '다음 턴 전에 새 worktree에서 이어갑니다' : '켜면 다음 턴 전에 새 worktree를 만듭니다')
      : (ctx.worktree ? 'worktree 작업 폴더' : '기본 작업 폴더');

    // 오른쪽 실행 설정 칩
    const mismatchNextStart = mode === 'terminal' && isModelMismatch(provider, ctx.model, ctx.session?.model)
      ? { text: '다음 시작 때 적용', kind: 'info' }
      : null;
    const st = ctx.switchStatus ?? localSwitchStatus ?? mismatchNextStart;
    if (st?.text) {
      switchStatusEl.textContent = st.text;
      switchStatusEl.dataset.kind = st.kind || 'info';
      switchStatusEl.hidden = false;
    } else {
      switchStatusEl.textContent = '';
      switchStatusEl.hidden = true;
    }

    const modelUnsupported = caps?.model?.supported === false;
    const effectiveEffort = ctx.session?.effort || ctx.effort;
    const effPart = effortShortLabel(effectiveEffort);
    if (modelUnsupported) {
      const agyLabel = modelDisplayLabel(provider, null, ctx.session, cliConfig);
      renderModelLabel(modelText, agyLabel, effPart);
      modelChip.disabled = false;
      const rawTip = ctx.session?.model
        ? `${ctx.session.model}${ctx.session.modelSource === 'screen' ? ' · 화면 기준' : ''}\n${provider || '이 CLI'}는 모델 선택 인수를 지원하지 않습니다`
        : `${provider || '이 CLI'}는 모델 선택 인수를 지원하지 않습니다`;
      modelChip.title = rawTip;
    } else {
      modelChip.disabled = false;
      const mLabel = modelDisplayLabel(provider, ctx.model, ctx.session, cliConfig);
      renderModelLabel(modelText, mLabel, effPart);
      const rawModelId = ctx.session?.model || ctx.model || cliConfig?.model || '';
      const previewStr = formatArgsPreview({
        provider,
        model: ctx.model,
        effort: ctx.effort,
        permission: ctx.permission,
        capabilities: caps
      });
      const tipParts = [];
      if (rawModelId) tipParts.push(rawModelId + (ctx.session?.modelSource === 'screen' ? ' · 화면 기준' : ''));
      if (previewStr) tipParts.push(previewStr);
      modelChip.title = tipParts.join('\n');
    }

    permText.textContent = permissionShortLabel(provider, ctx.permission || 'default', caps, mode);
    permChip.title = mode === 'terminal' ? '권한 모드 (다음 시작 때 적용)' : '권한 모드';

    // A4: 세션이 시작되기 전("○ —")에는 컨텍스트 칩을 숨긴다.
    const hasSessionCtx = Boolean(ctx.session && Number.isFinite(ctx.session.contextTokens));
    ctxChip.hidden = !hasSessionCtx;
    if (hasSessionCtx) {
      const ctxFmt = formatContextChip(ctx.session);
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
  window.hermitComposerBar = { create: createComposerBar, capsCache, cliConfigCache };
}
