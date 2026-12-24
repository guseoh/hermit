// E2·E3: 에이전트 공통 동작 표 순수 판정 + 실행 줄/팔레트 공용 디스패처(window.hermitAgentActions).
// verified가 없는 slash·key 방법은 실행하지 않고 next-start 또는 비활성(none)으로 안전 대체한다.
import { canSendModelSwitch } from './model-switch.mjs';
import { queueOwnerForPane } from './composer-queue.mjs';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ACTION_DEFS = Object.freeze([
  Object.freeze({ id: 'model', label: '모델 바꾸기', paletteTitle: '에이전트: 모델 바꾸기', kind: 'config' }),
  Object.freeze({ id: 'effort', label: '추론 수준', paletteTitle: '에이전트: 추론 수준', kind: 'config' }),
  Object.freeze({ id: 'permission', label: '권한 모드', paletteTitle: '에이전트: 권한 모드', kind: 'config' }),
  Object.freeze({ id: 'compact', label: '대화 압축', paletteTitle: '에이전트: 대화 압축', kind: 'command' }),
  Object.freeze({ id: 'newSession', label: '새 대화', paletteTitle: '에이전트: 새 대화', kind: 'command' }),
  Object.freeze({ id: 'abort', label: '중단', paletteTitle: '에이전트: 중단', kind: 'interrupt' }),
  Object.freeze({ id: 'usage', label: '세션 사용량', paletteTitle: '에이전트: 세션 사용량', kind: 'ui' })
]);

export function isVerifiedEntry(entry) {
  return Boolean(entry?.verified && typeof entry.verified.date === 'string' && entry.verified.date.trim().length >= 8);
}

// E3: restart-resume 사전 조건 판정(동작 표가 restart-resume + 유효한 UUID 세션 + 대화 기록 존재 + 유휴 + 도구 미실행).
export function canRestartResume({
  provider = '',
  sessionId = null,
  hasTranscript = false,
  isIdle = false,
  hasRunningTool = false,
  actions = null
} = {}) {
  const p = String(provider ?? '').trim().toLowerCase();
  if (!p) return { ok: false, reason: '에이전트 없음' };
  const resumeSpec = actions?.resume ?? null;
  if (resumeSpec && resumeSpec.method === 'none') {
    return { ok: false, reason: resumeSpec.reason || '대화 재개를 지원하지 않습니다' };
  }
  if (!UUID_RE.test(String(sessionId ?? '').trim())) {
    return { ok: false, reason: '확인된 세션 ID가 없어 다음 시작 때 적용됩니다' };
  }
  if (!hasTranscript) {
    return { ok: false, reason: '대화 기록 파일이 아직 없어 다음 시작 때 적용됩니다' };
  }
  if (!isIdle) {
    return { ok: false, reason: '에이전트가 작업 중이라 다음 시작 때 적용됩니다' };
  }
  if (hasRunningTool) {
    return { ok: false, reason: '실행 중인 도구가 있어 다음 시작 때 적용됩니다' };
  }
  return { ok: true, reason: '' };
}

// E2: 제공자·동작별 실행 방법 판정. verified가 없는 slash/key는 절대 실행하지 않는다.
export function resolveAgentAction(provider, actionId, {
  actions = null,
  sessionId = null,
  hasTranscript = false,
  isIdle = true,
  hasRunningTool = false
} = {}) {
  const def = ACTION_DEFS.find(a => a.id === actionId);
  const spec = actions?.[actionId] ?? null;
  if (!spec) {
    return {
      actionId,
      method: 'none',
      declaredMethod: 'none',
      verified: false,
      executable: false,
      canRestartNow: false,
      reason: '지원하지 않는 동작입니다',
      spec: null
    };
  }

  const verified = isVerifiedEntry(spec);
  const declared = spec.method || 'none';

  // 핵심 안전 규칙: verified가 없는 slash/key는 실행하지 않는다.
  if ((declared === 'slash' || declared === 'key') && !verified) {
    const fallbackMethod = def?.kind === 'config' ? 'next-start' : 'none';
    return {
      actionId,
      method: fallbackMethod,
      declaredMethod: declared,
      verified: false,
      executable: fallbackMethod === 'next-start',
      canRestartNow: false,
      reason: spec.reason || '실측 확인 전이라 실행하지 않습니다',
      spec
    };
  }

  if (declared === 'restart-resume') {
    const check = canRestartResume({ provider, sessionId, hasTranscript, isIdle, hasRunningTool, actions });
    return {
      actionId,
      method: check.ok ? 'restart-resume' : 'next-start',
      declaredMethod: declared,
      verified,
      executable: true,
      canRestartNow: check.ok,
      reason: check.ok ? '' : check.reason,
      spec
    };
  }

  if (declared === 'next-start') {
    return {
      actionId,
      method: 'next-start',
      declaredMethod: declared,
      verified,
      executable: true,
      canRestartNow: false,
      reason: spec.reason || '다음 시작 때 적용됩니다',
      spec
    };
  }

  if (declared === 'none') {
    return {
      actionId,
      method: 'none',
      declaredMethod: declared,
      verified,
      executable: false,
      canRestartNow: false,
      reason: spec.reason || '지원하지 않습니다',
      spec
    };
  }

  return {
    actionId,
    method: declared,
    declaredMethod: declared,
    verified,
    executable: true,
    canRestartNow: false,
    reason: spec.note || '',
    spec
  };
}

// E3: T-D11 재시작 확인 대화상자 문구 및 명령 미리보기 생성.
export function buildResumeCommandPreview({ provider, sessionId, model = null, effort = null, permission = null } = {}) {
  const p = String(provider ?? '').trim().toLowerCase();
  const sid = String(sessionId ?? '').trim();
  const shortId = sid.length > 12 ? sid.slice(0, 8) + '…' : sid;
  if (p === 'codex') {
    const args = ['codex', 'resume', shortId];
    if (model) args.push('-m', model);
    if (effort) args.push('-c', `model_reasoning_effort=${effort}`);
    if (permission && permission !== 'default') args.push('--sandbox', permission==='plan'?'read-only':'workspace-write');
    return args.join(' ');
  }
  if (p === 'claude') {
    const args = ['claude', '--resume', shortId];
    if (model) args.push('--model', model);
    if (effort) args.push('--effort', effort);
    if (permission && permission !== 'default') args.push('--permission-mode', permission);
    return args.join(' ');
  }
  if (p === 'agy') {
    const args = ['agy', '--conversation', shortId];
    if (model) args.push('--model', model);
    if (effort) args.push('--effort', effort);
    return args.join(' ');
  }
  return '';
}

export function formatRestartConfirm({ provider, providerName, sessionId, model = null, effort = null, permission = null, queueCount = 0 } = {}) {
  const cliName = providerName || (provider === 'codex' ? 'Codex' : provider === 'claude' ? 'Claude Code' : provider);
  const cmd = buildResumeCommandPreview({ provider, sessionId, model, effort, permission });
  const queueNote = queueCount > 0 ? `, 대기열 ${queueCount}건은 옮겨집니다.` : '.';
  return {
    title: `${cliName} 지금 적용 (대화 이어서 재시작)`,
    cmd,
    message: `현재 ${cliName}를 종료하고 \`${cmd}\`로 다시 시작합니다. 대화는 이어지고${queueNote}`
  };
}

// 진단 화면용: 설치된 CLI 버전이 동작 표의 verified 주 버전과 다르면 "동작 표 확인 필요"를 표시한다.
export function evaluateActionTableStatus(actions, detectedVersion = '') {
  if (!actions || typeof actions !== 'object') {
    return { needsVerify: false, unverified: [], versionMismatch: false, note: '' };
  }
  const major = /^v?(\d+)/.exec(String(detectedVersion ?? '').trim())?.[1] ?? '';
  const unverified = [];
  let versionMismatch = false;
  for (const [id, spec] of Object.entries(actions)) {
    if (!spec || spec.method === 'none' || spec.method === 'ui') continue;
    if (!isVerifiedEntry(spec)) {
      unverified.push(id);
    } else if (major && spec.verified.cliVersion && String(spec.verified.cliVersion) !== major) {
      versionMismatch = true;
    }
  }
  const needsVerify = versionMismatch || unverified.length > 0;
  const note = versionMismatch
    ? '동작 표 확인 필요 (CLI 버전 변경)'
    : unverified.length > 0
      ? `동작 표 확인 필요 (미확인: ${unverified.join(', ')})`
      : '확인됨';
  return { needsVerify, unverified, versionMismatch, note };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  function resolvePaneInfo(pane) {
    const item = pane && typeof window.paneItem === 'function' ? window.paneItem(pane) : null;
    const task = pane?.tab?.task ?? null;
    const provider = (item?.agent && item.agent !== 'shell')
      ? item.agent
      : (window.hermitTerminalConfig?.runningAgent?.(pane) || task?.provider || (window.hermitAgents?.isAgent?.(pane?.launcher) ? pane.launcher : ''));
    const session = pane ? (window.hermitSessions?.get?.(pane.id) ?? item?.session ?? null) : null;
    const sessionId = session?.sessionId || pane?.session?.id || task?.sessionId || task?.threadId || null;
    const hasTranscript = Boolean(session && session.modelSource !== 'screen' && (session.turns > 0 || session.model || session.sessionId));
    const st = item?.state ?? 'idle';
    const isIdle = st === 'idle' || st === 'done' || st === 'running';
    const hasRunningTool = Boolean(pane?.commandRunning || st === 'working');
    const actions = window.hermitAgents?.actions?.(provider) ?? null;
    return { pane, item, task, provider, session, sessionId, hasTranscript, isIdle, hasRunningTool, actions };
  }

  async function runAction(pane, actionId, callbacks = {}) {
    const info = resolvePaneInfo(pane);
    if (!info.provider) {
      window.toast?.('활성 에이전트 터미널을 먼저 선택하세요.', { kind: 'info', timeout: 2200 });
      return { ok: false, reason: 'no-agent' };
    }
    const resolved = resolveAgentAction(info.provider, actionId, info);

    if (actionId === 'model') {
      if (callbacks.openModel) callbacks.openModel();
      else if (!window.hermitPaneHead?.runAction(pane, actionId)) window.hermitAgentStrip?.getController?.(pane.id)?.openModelPopover?.();
      return { ok: true, method: resolved.method };
    }
    if (actionId === 'effort') {
      if (callbacks.openModel) callbacks.openModel();
      else if (!window.hermitPaneHead?.runAction(pane, actionId)) window.hermitAgentStrip?.getController?.(pane.id)?.openModelPopover?.();
      return { ok: true, method: resolved.method };
    }
    if (actionId === 'permission') {
      if (callbacks.openPermission) callbacks.openPermission();
      else if (!window.hermitPaneHead?.runAction(pane, actionId)) {
        const stripBtn = pane.section?.querySelector?.('.agent-strip-perm') || pane.section?.querySelector?.('.agent-strip-more');
        stripBtn?.click?.();
      }
      return { ok: true, method: resolved.method };
    }
    if (actionId === 'usage') {
      if (resolved.spec?.target === 'statusbar-quota') {
        document.getElementById('usage-button')?.click?.();
      } else if (callbacks.openSession) {
        callbacks.openSession();
      } else if (!window.hermitPaneHead?.runAction(pane, actionId)) {
        const anchor = pane.section?.querySelector?.('.agent-strip-ctx:not([hidden]), .agent-strip-usage:not([hidden]), .agent-strip-more') || pane.section;
        window.hermitSessionPopover?.open?.({
          anchor,
          mode: 'terminal',
          provider: info.provider,
          session: info.session,
          sessionId: info.sessionId
        });
      }
      return { ok: true, method: 'ui' };
    }

    if (!resolved.executable || resolved.method === 'none') {
      window.toast?.(resolved.reason || '이 CLI에서는 지원하지 않습니다.', { kind: 'info', timeout: 2600 });
      return { ok: false, reason: resolved.reason };
    }

    if (resolved.method === 'key' && actionId === 'abort') {
      if (!pane?.running || pane.exited) {
        window.toast?.('실행 중인 에이전트가 없습니다.', { kind: 'info', timeout: 2000 });
        return { ok: false, reason: 'not-running' };
      }
      await window.workbench?.input?.(pane.id, resolved.spec.key || '\x1b');
      window.toast?.('에이전트에 중단 신호(Esc)를 보냈습니다.', { kind: 'info', timeout: 1800 });
      return { ok: true, method: 'key' };
    }

    if (resolved.method === 'slash') {
      const cmd = String(resolved.spec?.command ?? '').trim();
      if (!cmd) return { ok: false, reason: 'empty-command' };
      const dock = window.hermitComposerDock;
      const run = pane.runId && typeof liveRuns !== 'undefined' ? liveRuns.get(pane.runId) : null;
      const guard = {
        runStatus: run?.status ?? (info.item?.state === 'working' ? 'working' : info.item?.state === 'waiting' ? 'waiting' : 'done'),
        waitKind: info.item?.state === 'waiting' ? (info.item?.waitKind || 'approval') : null,
        inputDirty: window.hermitModelSwitch?.isInputDirty?.(pane.id) ?? false
      };
      if (canSendModelSwitch(guard) && dock?.sendToPane) {
        await dock.sendToPane(pane, cmd);
        window.toast?.(`${cmd} 명령을 보냈습니다.`, { kind: 'info', timeout: 1800 });
        return { ok: true, method: 'slash', sent: true };
      }
      if (queueOwnerForPane(pane) === 'turns-queue' && window.hermitAgentTurns?.enqueueFront && info.task?.id) {
        window.hermitAgentTurns.enqueueFront(info.task.id, cmd);
      } else if (dock?.queue?.enqueueFront) {
        dock.queue.enqueueFront(pane.id, { text: cmd, attachments: [], meta: { kind: 'agent-action', actionId } });
      }
      dock?.sync?.();
      window.toast?.(`현재 작업이 끝나면 ${cmd}을(를) 실행하도록 대기열 맨 앞에 넣었습니다.`, { kind: 'info', timeout: 2600 });
      return { ok: true, method: 'slash', queued: true };
    }

    window.toast?.(resolved.reason || '다음 시작 때 적용됩니다.', { kind: 'info', timeout: 2400 });
    return { ok: true, method: resolved.method };
  }

  function menuItemsForPane(pane, callbacks = {}) {
    const info = resolvePaneInfo(pane);
    if (!info.provider) return [];
    const items = [];
    for (const def of ACTION_DEFS) {
      const resolved = resolveAgentAction(info.provider, def.id, info);
      const disabled = !resolved.executable || resolved.method === 'none';
      const label = disabled && resolved.reason
        ? `${def.label} — ${resolved.reason}`
        : (resolved.method === 'next-start' && def.kind === 'config'
          ? `${def.label} (다음 시작 때 적용)`
          : def.label);
      items.push([
        label,
        () => { if (!disabled) runAction(pane, def.id, callbacks); },
        { disabled }
      ]);
    }
    if (info.provider === 'agy') {
      items.push(null, ['새로 시작 + 인계…', () => window.openHandoff?.(pane)]);
    }
    // O6: 이 터미널에 대한 흐름 4개(이어받기·대기열·교차 검토·턴 기록).
    const flows = window.hermitFlows?.items?.({ task: pane?.tab?.task ?? null, pane }) ?? [];
    if (flows.length) items.push(null, ...flows);
    items.push(null, [
      window.hermitComposerDock?.isOpen?.() ? '스마트 컴포저 닫기' : '스마트 컴포저 열기',
      () => window.hermitComposerDock?.toggle?.()
    ]);
    return items;
  }

  window.hermitAgentActions = {
    ACTION_DEFS,
    UUID_RE,
    isVerifiedEntry,
    canRestartResume,
    resolveAgentAction,
    buildResumeCommandPreview,
    formatRestartConfirm,
    evaluateActionTableStatus,
    runAction,
    menuItemsForPane
  };
}
