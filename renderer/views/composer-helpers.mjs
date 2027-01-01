// 컴포저 바·패널 머리 공용 순수 헬퍼·캐시·권한 메뉴.
import { permissionOptionsFor } from '../core/composer-rules.mjs';
import efforts from '../core/efforts.cjs';

export const capsCache = new Map(); // provider -> caps object
const capsPending = new Map(); // provider -> Promise
export const cliConfigCache = new Map(); // provider -> { at, data }
const cliConfigPending = new Map(); // provider -> Promise
const CLI_CONFIG_TTL_MS = 30 * 1000;

export function ensureCapabilities(provider, onLoaded) {
  if (!provider || !['claude', 'codex', 'agy'].includes(provider)) return null;
  if (capsCache.has(provider)) return capsCache.get(provider);
  if (!capsPending.has(provider) && typeof window !== 'undefined' && window.workbench?.agentCapabilities) {
    const p = window.workbench.agentCapabilities(provider).then(res => {
      capsPending.delete(provider);
      // 묻는 사이 새 값이 정해졌으면 늦게 온 답으로 덮지 않는다.
      if (res && !capsCache.has(provider)) capsCache.set(provider, res);
      const now = capsCache.get(provider) ?? res;
      onLoaded?.(now);
      return now;
    }).catch(() => { capsPending.delete(provider); return null; });
    capsPending.set(provider, p);
  } else capsPending.get(provider)?.then(res => { if (res) onLoaded?.(res); }); // 먼저 부른 쪽의 결과를 함께 받는다.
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
  } else cliConfigPending.get(provider)?.then(res => { if (res) onLoaded?.(res); });
  return cached?.data ?? null;
}

export function setIcon(el, name) {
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

export function folderBaseName(cwd) {
  if (!cwd) return '폴더 없음';
  return String(cwd).split(/[\\/]/).filter(Boolean).at(-1) || cwd;
}

export function resolveDisplayWithAlias(provider, modelId, sessionModel = null) {
  const agents = typeof window !== 'undefined' ? window.hermitAgents : null;
  // 별칭의 버전은 이 대화에서 본 답으로만 채운다. 지난번 대화에서 본 버전은 따로 말한다(lastAliasNote).
  const resolved = sessionModel && agents?.isModelAlias?.(provider, modelId)
    && agents.inferAliasFromModel?.(provider, sessionModel) === String(modelId).toLowerCase() ? sessionModel : null;
  return agents?.displayModel?.(provider, modelId, { resolved }) || modelId;
}

/** 별칭이 지난번에 가리킨 버전. 확인된 값과 섞이지 않게 '지난번'을 붙인다. */
export function lastAliasNote(provider, modelId) {
  const last = window.hermitAgents?.isModelAlias?.(provider, modelId) ? window.hermitSessions?.resolveAlias?.(provider, modelId) : null;
  return last ? '지난번 ' + window.hermitAgents.displayModel(provider, last) : '';
}

/** 다음 요청에 쓸 모델의 이름. 고르지 않았으면 CLI 설정의 값, 그것도 모르면 'CLI 기본값'. */
export function nextModelLabel(provider, modelId, session = null, cliConfig = null) {
  const id = modelId || cliConfig?.model;
  return id ? resolveDisplayWithAlias(provider, id, modelId ? session?.model : null) : 'CLI 기본값';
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
  // 견줄 수 없으면(null) 다르다고 하지 않는다.
  return agents?.sameModel ? agents.sameModel(provider, sel, ses) === false : true;
}

export const effortShortLabel = efforts.effortLabel;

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
  host.replaceChildren(name, badge);
}

// E1: 컴포저 바·패널 머리 공용 권한 모드 메뉴.
export function openPermissionMenu({ anchorEl, mode = 'terminal', getContext, onConfigChange, onSync } = {}) {
  const ctx = getContext?.() ?? {};
  const provider = ctx.provider || 'claude';
  const caps = ensureCapabilities(provider, () => onSync?.());
  const opts = ctx.permissionOptions ?? permissionOptionsFor(provider, caps, mode);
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
    rect.top - entries.length * 30 - 16 >= 12 ? rect.top - entries.length * 30 - 16 : (rect.bottom ?? rect.top) + 6,
    mode === 'terminal' ? '권한 · 다음 시작 때 적용' : '권한 모드'
  );
}
