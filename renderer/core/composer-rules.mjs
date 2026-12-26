// U4-A: 공용 컴포저 바의 순수 규칙(모델 검증, 인수 미리보기, 권한 이름 매핑, 추론 옵션, 컨텍스트 칩 포맷).
// DOM 없이 node --test로 검증한다.
import efforts from './efforts.cjs';
import chatPermission from '../../main/chat-permission.cjs';

const { chatPermissionArgs } = chatPermission;

export const MODEL_ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;

export function isValidModelId(value) {
  return typeof value === 'string' && MODEL_ID_RE.test(value.trim());
}

export function shouldShowSelectorRow({ mode = 'chat', provider = '' } = {}) {
  if (mode === 'chat') return true;
  return provider === 'claude' || provider === 'codex' || provider === 'agy';
}

// A3: 지원 표의 추론 수준을 빠뜨리지 않고 그대로 노출하며, 맨 앞에 '기본'(null, 인수 없음) 칸을 둔다.
export function effortOptionsFor(provider, caps) {
  if (!caps?.effort || caps.effort.supported !== true) return [];
  const raw = Array.isArray(caps.effort.values) ? caps.effort.values : [];
  if (!raw.length) return [];
  const known = efforts.effortChoices(provider, raw);
  const rest = [...new Set(raw)].filter(v => typeof v === 'string' && v.trim() && !known.includes(v));
  return [{ value: null, label: '기본' }, ...[...known, ...rest].map(value => ({ value, label: efforts.effortLabel(value) }))];
}

// 권한 선택지: 지원 표의 값만 보이고, 이름은 실제 동작대로 붙인다.
export function permissionOptionsFor(provider, caps, mode = 'chat') {
  const note = mode === 'terminal' ? '다음 시작 때 적용' : '';
  const vals = Array.isArray(caps?.permissionModes?.values) ? caps.permissionModes.values : [];
  const known = caps?.permissionModes?.supported === true;

  if (provider === 'agy' && mode === 'chat') {
    return [
      { value: 'plan', shortLabel: '계획', label: '계획 · 분석과 계획 수립' },
      { value: 'acceptEdits', shortLabel: '편집 허용', label: '편집 허용 · 파일 변경 자동 승인' },
      { value: 'auto', shortLabel: '자동', label: '자동 · CLI가 도구 실행과 편집을 판단' }
    ];
  }

  if (provider === 'claude') {
    const opts = [];
    if (!known || vals.includes('plan')) {
      opts.push({ value: 'plan', shortLabel: '계획', label: '계획(읽기만)', note });
    }
    opts.push({ value: 'default', shortLabel: '기본', label: mode === 'terminal' ? '기본 · 필요할 때 물어봄' : '기본 · 승인이 필요한 도구는 실행하지 않음', note });
    if (!known || vals.includes('acceptEdits')) {
      opts.push({ value: 'acceptEdits', shortLabel: '편집 허용', label: '편집 허용', note });
    }
    if (known && vals.includes('auto')) {
      opts.push({ value: 'claude-auto', shortLabel: '자동', label: '자동', note });
    }
    return opts;
  }

  if (provider === 'codex') {
    const opts = [];
    if (!known || vals.includes('read-only')) {
      opts.push({ value: 'plan', shortLabel: '읽기 전용', label: '읽기 전용 샌드박스', note });
    }
    opts.push({ value: 'default', shortLabel: '기본', label: '기본(CLI 설정)', note });
    if (known && vals.includes('workspace-write')) {
      opts.push({ value: 'acceptEdits', shortLabel: '편집 허용', label: '편집 허용 · 작업 폴더 안에서', note });
    }
    if (caps?.permissionModes?.fullAuto === true) {
      opts.push({ value: 'auto', shortLabel: 'full-auto', label: 'full-auto', note });
    } else if (mode === 'chat' && caps?.permissionModes?.approveForMe === true) {
      opts.push({ value: 'auto', shortLabel: '자동', label: '자동 · 승인이 필요한 일은 CLI가 검토', note });
    }
    return opts;
  }

  return [{ value: 'default', shortLabel: '기본', label: '기본(CLI 설정)', note }];
}

export function permissionShortLabel(provider, value, caps, mode = 'chat') {
  const opts = permissionOptionsFor(provider, caps, mode);
  const found = opts.find(o => o.value === value) ?? opts.find(o => o.value === 'default') ?? opts[0];
  return found?.shortLabel ?? '기본';
}

// 이 채팅 권한으로 파일을 고칠 수 있는가: 'yes' · 'no' · 'unsure'(CLI 설정에 달렸고, 따로 정한 값을 찾지 못함).
// config.permission은 CLI 설정 파일의 기본값이다(main/cli-config-reader.cjs).
export function chatEditAccess(provider, permission, caps, config = null) {
  const args = chatPermissionArgs(provider, permission, caps);
  const mode = args.length ? args.at(-1) : config?.permission ?? null;
  if (['plan', 'read-only'].includes(mode)) return 'no';
  if (args.length || ['workspace-write', 'danger-full-access', 'acceptEdits', 'auto', 'bypassPermissions'].includes(mode)) return 'yes';
  return 'unsure';
}

// 에이전트마다 기억한 채팅 권한. 모르는 값은 버린다.
const CHAT_PERMISSIONS = { claude: ['plan', 'default', 'acceptEdits', 'claude-auto'], codex: ['plan', 'default', 'acceptEdits', 'auto'], agy: ['plan', 'default', 'acceptEdits', 'auto'] }; // agy의 default는 대화 연결에서만 고를 수 있다. 그 밖에서는 계획으로 돈다(main/chat-permission.cjs)
export function normalizeChatPermissions(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(CHAT_PERMISSIONS).filter(([id, values]) => values.includes(raw[id])).map(([id]) => [id, raw[id]]));
}

// 팝오버 맨 아래에 고정폭 11px로 표시할 실제 CLI 인수 미리보기 문자열. Codex는 터미널과 채팅(exec)의 추론 인자가 다르다.
export function formatArgsPreview({ provider = 'claude', model = null, effort = null, permission = 'default', capabilities = null, mode = 'chat' } = {}) {
  const parts = [];
  const caps = capabilities;
  const cleanModel = typeof model === 'string' && isValidModelId(model) ? model.trim() : null;
  const cleanEffort = typeof effort === 'string' ? effort.trim() : null;

  if (cleanModel) {
    if (!caps?.model || caps.model.supported === true || caps.model.supported === 'unknown') {
      const flag = caps?.model?.flag || (provider === 'codex' ? '-m' : '--model');
      parts.push(flag, cleanModel);
    }
  }

  if (cleanEffort && caps?.effort?.supported === true) {
    const allowed = Array.isArray(caps.effort.values) ? caps.effort.values : [];
    if (!allowed.length || allowed.includes(cleanEffort)) {
      const spec = (mode === 'terminal' && caps.effort.terminal) || caps.effort;
      if (spec.key) parts.push(spec.flag, `${spec.key}=${cleanEffort}`);
      else parts.push(spec.flag || '--effort', cleanEffort);
    }
  }

  // 채팅은 실행하는 쪽과 같은 함수로 인자를 적는다. 터미널은 샌드박스 값만 다르다(main/terminal-launch.cjs).
  if (permission && permission !== 'default') {
    const args = chatPermissionArgs(provider, permission, caps);
    parts.push(...(mode === 'terminal' && provider === 'codex' && /^--(full-auto|approve-for-me)$/.test(args[0]) ? ['--sandbox', 'workspace-write'] : args));
  }

  return parts.length ? parts.join(' ') : '추가 인수 없음';
}

export function formatShortTokens(n) {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1000) {
    const k = n / 1000;
    return (k >= 100 ? Math.round(k) : Number(k.toFixed(1))) + 'k';
  }
  return String(Math.round(n));
}

export function formatEstimatedUsd(usd, { prefix = '≈' } = {}) {
  if (!Number.isFinite(usd) || usd < 0) return '—';
  if (usd === 0) return `${prefix}$0.00`;
  if (usd < 0.01) return `${prefix}<$0.01`;
  return `${prefix}$${usd.toFixed(2)}`;
}

export function formatSessionPopoverStats(session) {
  const hasTranscript = Boolean(session && session.modelSource !== 'screen');
  if (!hasTranscript) {
    return {
      hasTranscript: false,
      turns: '기록 없음',
      io: '—',
      cache: null,
      cost: '—'
    };
  }
  const hasTurns = Number.isFinite(session.turns) && session.turns >= 0;
  const hasIn = Number.isFinite(session.input) && session.input >= 0;
  const hasOut = Number.isFinite(session.output) && session.output >= 0;
  const hasCacheRead = Number.isFinite(session.cacheRead) && session.cacheRead > 0;
  const hasCacheWrite = Number.isFinite(session.cacheWrite) && session.cacheWrite > 0;
  return {
    hasTranscript: true,
    turns: hasTurns ? `${Math.round(session.turns)}턴` : '—',
    io: hasIn || hasOut ? `${formatShortTokens(session.input)} / ${formatShortTokens(session.output)}` : '—',
    cache: hasCacheRead || hasCacheWrite ? `${formatShortTokens(session.cacheRead)} / ${formatShortTokens(session.cacheWrite)}` : null,
    cost: formatEstimatedUsd(session.estimatedCostUsd)
  };
}

export function formatContextChip(session) {
  if (!session || !Number.isFinite(session.contextTokens) || session.contextTokens < 0) {
    return { pct: null, label: '—', title: '세션 컨텍스트 미조회 · 클릭해 세션 정보 보기' };
  }
  if (Number.isFinite(session.contextWindow) && session.contextWindow > 0) {
    const rawPct = (session.contextTokens / session.contextWindow) * 100;
    const pct = Math.max(0, Math.min(100, Math.round(rawPct)));
    return {
      pct,
      label: pct + '%',
      title: `컨텍스트 ${formatShortTokens(session.contextTokens)} / ${formatShortTokens(session.contextWindow)} (${pct}%)`
    };
  }
  const short = formatShortTokens(session.contextTokens);
  return {
    pct: null,
    label: short,
    title: `컨텍스트 ${short} 토큰 (창 크기 미확인)`
  };
}
