// E5: 인계 문구 v2(설계 §4 E5). 수동, 자동 한도 전환, 채팅, DAG/파이프라인 인계가 이 모듈을 공용으로 쓴다.
// DOM 없이 node --test로 단위 시험한다. 브라우저에서는 window.hermitHandoffFormat으로 노출한다.
import { parseContract, hasContract, contractRequest } from './handoff-contract.mjs';
import { isAdminCommand, stripAdminScreens } from '../core/admin-screens.mjs';
import { checkKind } from './verify-result.mjs';

export const DEFAULT_MAX_CHARS = 6000;
export const MAX_CHANGED_FILES = 30;
export const MAX_PROGRESS_CHARS = 1200;

const PROVIDER_LABELS = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' };

const SHORT_REPLY_RE = /^(?:ㅇㅇ|응|네|예|진행|진행해|진행해\s*줘|진행하세요|계속|계속해|계속해\s*줘|해\s*줘|좋아|좋아요|알겠어|알겠어요|알겠습니다|고고|ㄱㄱ|ㅇㅋ|오케이|ㄴㄴ|아니|아니요|확인|고|바로\s*진행|그렇게\s*해(?:\s*줘)?|ok|okay|yes|y|no|n|go|continue|proceed|sure|thanks|thx|lgtm|yep|yup|do\s*it|go\s*ahead)[.!?~…\s]*$/i;

export function isShortReply(text) {
  const s = String(text ?? '').trim();
  if (!s) return true;
  if (s.length > 24) return false;
  return SHORT_REPLY_RE.test(s);
}

export function isNoiseGoalMessage(text) {
  const s = String(text ?? '').trim();
  if (!s) return true;
  return isAdminCommand(s) || isShortReply(s);
}

export function estimateTokens(text) {
  const s = String(text ?? '');
  if (!s) return 0;
  let cjk = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if ((code >= 0xac00 && code <= 0xd7af) || (code >= 0x3000 && code <= 0x9fff) || (code >= 0x1100 && code <= 0x11ff)) {
      cjk++;
    }
  }
  const other = s.length - cjk;
  return Math.max(1, Math.ceil(cjk * 0.7 + other * 0.25));
}

export function formatLengthBadge(text) {
  const s = String(text ?? '');
  const chars = s.length;
  const tokens = estimateTokens(s);
  return `예상 길이 ${chars.toLocaleString()}자 (≈ ${tokens.toLocaleString()} 토큰)`;
}

function formatAgentName(provider, modelLabel = '') {
  const base = PROVIDER_LABELS[provider] ?? (provider ? String(provider) : '에이전트');
  const model = String(modelLabel ?? '').trim();
  return model ? `${base} (${model})` : base;
}

function formatClock(at) {
  const d = at instanceof Date ? at : (Number.isFinite(at) ? new Date(at) : new Date());
  if (Number.isNaN(d.getTime())) return '';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function clipText(text, max) {
  const s = String(text ?? '').trim();
  if (!s || max <= 0) return '';
  if (s.length <= max) return s;
  return s.slice(0, Math.max(1, max - 1)).trimEnd() + '…';
}

export function summarizeGoal(rawGoal, recentUsers = []) {
  const cleanRaw = String(rawGoal ?? '').replace(/\r\n/g, '\n').trim();
  const primary = isNoiseGoalMessage(cleanRaw) ? '' : cleanRaw;
  const meaningfulUsers = (Array.isArray(recentUsers) ? recentUsers : [])
    .map(m => String(m ?? '').replace(/\r\n/g, '\n').trim())
    .filter(m => !isNoiseGoalMessage(m));

  const mainSource = primary || meaningfulUsers[0] || '';
  if (!mainSource) return { summary: '', fullOriginal: '', truncated: false };

  const rawLines = mainSource.split('\n').map(l => l.trim()).filter(Boolean);
  let summaryLines = rawLines.slice(0, 3);
  let summary = summaryLines.join('\n');
  let truncated = rawLines.length > 3;

  if (summary.length > 240) {
    summary = clipText(summary, 240);
    truncated = true;
  }

  // 주 목표와 다른 의미 있는 후속 지시가 있고 아직 3줄 미만이면 1~2줄 덧붙인다.
  const extras = meaningfulUsers.filter(m => m !== mainSource && !mainSource.includes(m));
  if (extras.length && summaryLines.length < 3) {
    const room = 3 - summaryLines.length;
    const added = extras.slice(-room).map(m => '- ' + clipText(m.replace(/\s+/g, ' '), 100));
    const combined = [summary, ...added].join('\n');
    if (combined.length <= 320) summary = combined;
  }

  return {
    summary,
    fullOriginal: truncated ? clipText(mainSource, 2000) : '',
    truncated
  };
}

function extractProgressPreamble(lastSummary, structured) {
  const raw = String(lastSummary ?? '').replace(/\r\n/g, '\n').trim();
  if (!raw) return '';
  if (!structured) return clipText(raw, MAX_PROGRESS_CHARS);
  // 인계 계약 머리줄('## 목표', '### 바꾼 파일', '남은 일:' 등) 앞부분을 진행 요약으로 뽑는다.
  const lines = raw.split('\n');
  const headPattern = /^\s{0,3}(?:#{1,4}\s*|\*\*)?\s*(목표|바꾼 파일|검증 결과|남은 일|주의)\s*(?:\*\*)?\s*:?/;
  const before = [];
  for (const line of lines) {
    if (headPattern.test(line)) break;
    before.push(line);
  }
  const pre = before.join('\n').trim();
  return clipText(pre, MAX_PROGRESS_CHARS);
}

function formatChecklist(text) {
  const raw = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (!raw || raw === '없음') return '';
  const items = [];
  for (const line of raw.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const stripped = t.replace(/^(?:[-*•]\s*(?:\[[ xX]\]\s*)?|\d+[.)]\s*)/, '').trim();
    if (!stripped || stripped === '없음') continue;
    items.push('- [ ] ' + stripped);
  }
  return items.join('\n');
}

function normalizeFileList(rawFiles) {
  const seen = new Set();
  const out = [];
  for (const entry of Array.isArray(rawFiles) ? rawFiles : []) {
    const name = typeof entry === 'string'
      ? entry.replace(/^[MADRCU?!\s]{1,3}\s+/, '').trim()
      : String(entry?.name ?? '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

function formatChangedSection({ baseline, gitSnapshot, context, contractChanged, includeChangedFiles }) {
  if (!includeChangedFiles) return '';
  const hasBaseline = Boolean(baseline && (baseline.sha || baseline.ref || Array.isArray(baseline.files)));
  if (hasBaseline) {
    const sha7 = String(baseline.sha || '').trim().slice(0, 7) || '세션 기준점';
    const files = normalizeFileList(baseline.files ?? []);
    const head = `## 바꾼 파일 (기준: ${sha7})`;
    if (!files.length) return `${head}\n(세션 기준점 이후 변경 없음)`;
    const shown = files.slice(0, MAX_CHANGED_FILES).map(f => '- ' + f);
    if (files.length > MAX_CHANGED_FILES) shown.push(`외 ${files.length - MAX_CHANGED_FILES}개`);
    return `${head}\n${shown.join('\n')}`;
  }

  const fromSnapshot = normalizeFileList(gitSnapshot?.files);
  const fromStatus = normalizeFileList(context?.git?.statusFiles);
  const fromEdited = normalizeFileList(context?.editedFiles);
  const files = fromSnapshot.length ? fromSnapshot : (fromStatus.length ? fromStatus : fromEdited);
  const head = '## 바꾼 파일 (기준: 폴더 전체)';
  if (files.length) {
    const shown = files.slice(0, MAX_CHANGED_FILES).map(f => '- ' + f);
    if (files.length > MAX_CHANGED_FILES) shown.push(`외 ${files.length - MAX_CHANGED_FILES}개`);
    return `${head}\n(다른 작업의 변경이 섞일 수 있음)\n${shown.join('\n')}`;
  }
  if (contractChanged && String(contractChanged).trim() && String(contractChanged).trim() !== '없음') {
    return `${head}\n(다른 작업의 변경이 섞일 수 있음)\n${clipText(contractChanged, 800)}`;
  }
  return '';
}

function formatVerificationSection({ verification, contractVerification, includeVerification }) {
  if (!includeVerification) return '';
  if (verification && typeof verification === 'object') {
    // D2: 완료 카드·보드와 같은 구분(실행 프로필 결과 '건너뜀'도 프로필 없음으로 본다).
    if (verification.skippedReason === 'no-profile' || checkKind(verification.result) === 'skipped') {
      return '## 검증\n건너뜀(프로필 없음)';
    }
    const label = verification.command || verification.profile || '';
    const parts = [label, verification.result || ''].filter(Boolean);
    if (Number.isFinite(verification.at)) parts.push(formatClock(verification.at));
    const line = parts.join(' · ').trim();
    return '## 검증\n' + (line || '실행 안 함');
  }
  if (typeof verification === 'string' && verification.trim()) {
    return '## 검증\n' + verification.trim();
  }
  if (contractVerification && String(contractVerification).trim() && String(contractVerification).trim() !== '없음') {
    return '## 검증\n' + clipText(contractVerification, 400);
  }
  return '## 검증\n실행 안 함';
}

function buildReferenceBlock(parts) {
  const valid = parts.filter(p => p && p.body && p.body.trim());
  if (!valid.length) return '';
  return '## 참고 (선택한 항목만)\n\n' + valid.map(p => `### ${p.title}\n${p.body.trim()}`).join('\n\n');
}

function joinParts(sections) {
  return sections.filter(Boolean).join('\n\n');
}

/**
 * E5 인계 문구 v2 조립기.
 * - 기본 6,000자 예산: 넘으면 '참고'부터, 다음으로 '지금까지 한 일'을 줄인다.
 * - '끝낼 때' 요청 문단은 includeContractRequest가 true(DAG·파이프라인)일 때만 붙인다(T-D12).
 */
export function protectHandoff(text) {
  return String(text ?? '')
    .replace(/-----BEGIN [^\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\r\n]*PRIVATE KEY-----|$)/gi, '[비공개]')
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1***@')
    .replace(/\b(?:sk-[\w-]{12,}|gh[pousr]_[\w]{12,}|github_pat_[\w]{12,})/g, '***')
    .replace(/(\b(?:bearer\s+|[\w-]*(?:token|password|secret|api[_-]?key|authorization|cookie)["']?\s*[:=]\s*))[^\r\n]+/gi,'$1***');
}

export function contextManifest(inputs, selected, items) {
  const git = inputs.context?.git, snapshot = inputs.gitSnapshot;
  const files = snapshot?.files ?? git?.statusFiles;
  return {
    schema: 1, selected: [...selected],
    omitted: items.filter(i => !selected.has(i.id)).map(i => i.id),
    baseSha: inputs.baseline?.headSha ?? inputs.baseline?.sha ?? git?.headSha ?? snapshot?.headSha ?? null,
    dirty: Array.isArray(files) ? files.length > 0 : null,
    worktree: !!inputs.isWorktree, verified: selected.has('verification') ? inputs.verification?.result ?? null : null,
    budget: DEFAULT_MAX_CHARS
  };
}

export function formatHandoffV2(options = {}) {
  return protectHandoff(renderHandoff(options));
}

function renderHandoff({
  taskName = '',
  fromProvider = '',
  fromModel = '',
  toProvider = '',
  toModel = '',
  at = null,
  cwd = '',
  branch = '',
  isWorktree = false,
  reason = 'manual',
  resetText = '',
  context = null,
  comparePrompt = '',
  baseline = null,
  gitSnapshot = null,
  verification = null,
  includeVerification = true,
  includeChangedFiles = true,
  planner = '',
  notes = [],
  queuedPrompts = [],
  recentTerminal = '',
  terminalTitle = '',
  chatExcerpt = '',
  cautions = '',
  includeContractRequest = (reason === 'dag' || reason === 'pipeline'),
  maxChars = DEFAULT_MAX_CHARS
} = {}) {
  const budget = Math.max(400, Number(maxChars) || DEFAULT_MAX_CHARS);
  const fromDisplay = formatAgentName(fromProvider || '이전 에이전트', fromModel);
  const toDisplay = toProvider ? formatAgentName(toProvider, toModel) : '다음 에이전트';
  const timeStr = formatClock(at);
  const title = String(taskName ?? '').trim() || '작업';

  const headerLines = [
    `[Hermit 인계] ${title} · ${fromDisplay} → ${toDisplay}${timeStr ? ` · ${timeStr}` : ''}`
  ];
  if (reason === 'quota') {
    const fromBase = PROVIDER_LABELS[fromProvider] ?? (fromProvider || '이전 에이전트');
    headerLines.push(`사유: ${fromBase} 사용량 한도 도달${resetText ? ` (초기화: ${resetText})` : ''}`);
  }
  const resolvedBranch = branch || context?.git?.branch || gitSnapshot?.branch || '';
  const locParts = [];
  if (cwd) locParts.push(`작업 폴더: ${cwd}`);
  if (resolvedBranch) locParts.push(`브랜치 ${resolvedBranch}${isWorktree ? ' (worktree)' : ''}`);
  if (locParts.length) headerLines.push(locParts.join(' · '));
  const headerBlock = headerLines.join('\n');

  const lastSummary = String(context?.lastAssistantSummary ?? '').trim();
  const parsed = parseContract(lastSummary);
  const structured = hasContract(parsed);

  const rawGoal = (comparePrompt || context?.initialGoal || '').trim();
  const goalInfo = summarizeGoal(rawGoal, context?.recentUserMessages ?? []);
  const goalBody = goalInfo.summary || (parsed.goal && parsed.goal !== '없음' ? clipText(parsed.goal, 320) : '');
  let goalSection = goalBody ? `## 목표\n${goalBody}` : '';

  let progressBody = extractProgressPreamble(lastSummary, structured);
  if (!progressBody && structured) {
    // 계약만 있는 경우 바꾼 파일/검증 요약 앞부분을 한 줄로 정리
    const bits = [parsed.changed && clipText(parsed.changed, 400), parsed.verification && clipText(parsed.verification, 200)].filter(Boolean);
    progressBody = clipText(bits.join('\n'), MAX_PROGRESS_CHARS);
  }
  let progressSection = progressBody ? `## 지금까지 한 일\n${progressBody}` : '';

  let changedSection = formatChangedSection({
    baseline,
    gitSnapshot,
    context,
    contractChanged: parsed.changed,
    includeChangedFiles
  });

  const verificationSection = formatVerificationSection({
    verification,
    contractVerification: parsed.verification,
    includeVerification
  });

  const remainingList = structured ? formatChecklist(parsed.remaining) : '';
  let remainingSection = remainingList ? `## 남은 일\n${remainingList}` : '';

  const rawCautions = String(cautions || (structured ? parsed.cautions : '') || '').trim();
  const cautionsSection = rawCautions && rawCautions !== '없음' ? `## 주의\n${clipText(rawCautions, 600)}` : '';

  // 참고 항목(뒤쪽 항목부터 먼저 예산 축소: 터미널 원문 → 대화 발췌 → 커밋 → 노트 → 메모 → 대기열 → 원래 요청 원문)
  const refParts = [];
  if (goalInfo.truncated && goalInfo.fullOriginal) {
    refParts.push({ id: 'originalGoal', title: '원래 요청 원문', body: goalInfo.fullOriginal });
  }
  const cleanQueue = (Array.isArray(queuedPrompts) ? queuedPrompts : []).map(q => String(q ?? '').trim()).filter(Boolean);
  if (cleanQueue.length) {
    refParts.push({ id: 'queue', title: '대기열', body: '후속 요청 ' + cleanQueue.length + '건은 별도 대기열에서 처리합니다. 이 인계문으로 실행하지 마세요.' });
  }
  const cleanPlanner = String(planner ?? '').trim();
  if (cleanPlanner) {
    refParts.push({ id: 'planner', title: '작업 메모', body: clipText(cleanPlanner, 1500) });
  }
  const cleanNotes = (Array.isArray(notes) ? notes : []).filter(n => n?.text?.trim()).slice(0, 5);
  for (const note of cleanNotes) {
    refParts.push({
      id: 'note',
      title: `노트 · ${note.name || '메모'}`,
      body: clipText(String(note.text).trim(), 1500)
    });
  }
  const commits = Array.isArray(context?.git?.commits) ? context.git.commits.slice(0, 10) : [];
  if (commits.length && includeChangedFiles) {
    refParts.push({ id: 'commits', title: '최근 커밋', body: commits.map(c => '- ' + c).join('\n') });
  }
  const cleanChat = String(chatExcerpt ?? '').trim();
  if (cleanChat) {
    refParts.push({ id: 'chat', title: '최근 대화 발췌', body: clipText(cleanChat, 2000) });
  }
  const cleanTerminal = stripAdminScreens(String(recentTerminal ?? '')).trim();
  if (cleanTerminal) {
    const tailText = cleanTerminal.length > 2200 ? '…\n' + cleanTerminal.slice(-2200).trimStart() : cleanTerminal;
    refParts.push({ id: 'terminal', title: terminalTitle || '터미널 원문', body: tailText });
  }

  const closingLine = "먼저 '남은 일'의 첫 항목부터 진행하세요. '검증'에 통과로 적힌 단계는 다시 하지 않아도 됩니다.";
  const contractSection = includeContractRequest ? contractRequest() : '';

  const assemble = refs => joinParts([
    headerBlock,
    goalSection,
    progressSection,
    changedSection,
    verificationSection,
    remainingSection,
    cautionsSection,
    buildReferenceBlock(refs),
    closingLine,
    contractSection
  ]);

  let result = assemble(refParts);
  if (result.length <= budget) return result;

  // 1단계: '참고'부터 뒤쪽 항목 순으로 줄이거나 제거한다.
  const trimmedRefs = refParts.map(p => ({ ...p }));
  while (trimmedRefs.length && result.length > budget) {
    const excess = result.length - budget;
    const last = trimmedRefs[trimmedRefs.length - 1];
    const targetLen = last.body.length - excess - 2;
    if (targetLen >= 100) {
      last.body = clipText(last.body, targetLen);
      result = assemble(trimmedRefs);
      if (result.length <= budget) return result;
    }
    trimmedRefs.pop();
    result = assemble(trimmedRefs);
  }
  if (result.length <= budget) return result;

  // 2단계: '지금까지 한 일'을 줄인다.
  if (progressSection && result.length > budget) {
    const excess = result.length - budget;
    const targetLen = progressBody.length - excess - 2;
    if (targetLen >= 40) {
      progressBody = clipText(progressBody, targetLen);
      progressSection = `## 지금까지 한 일\n${progressBody}`;
    } else {
      progressBody = '';
      progressSection = '';
    }
    result = assemble(trimmedRefs);
  }
  if (result.length <= budget) return result;

  // 3단계: 그래도 예산을 넘으면 바꾼 파일·남은 일·목표 순으로 안전하게 자른다.
  const shrink = (section, header, minBody) => {
    if (!section || result.length <= budget) return section;
    const body = section.slice(header.length + 1);
    const excess = result.length - budget;
    const nextLen = body.length - excess - 2;
    if (nextLen >= minBody) return `${header}\n${clipText(body, nextLen)}`;
    return `${header}\n${clipText(body, minBody)}`;
  };
  if (changedSection && result.length > budget) {
    const nl = changedSection.indexOf('\n');
    if (nl > 0) changedSection = shrink(changedSection, changedSection.slice(0, nl), 60);
    result = assemble(trimmedRefs);
  }
  if (remainingSection && result.length > budget) {
    remainingSection = shrink(remainingSection, '## 남은 일', 60);
    result = assemble(trimmedRefs);
  }
  if (goalSection && result.length > budget) {
    goalSection = shrink(goalSection, '## 목표', 60);
    result = assemble(trimmedRefs);
  }
  if (result.length > budget) {
    result = clipText(result, budget);
  }
  return result;
}

if (typeof window !== 'undefined') {
  window.hermitHandoffFormat = {
    protectHandoff, contextManifest,
    DEFAULT_MAX_CHARS,
    MAX_CHANGED_FILES,
    MAX_PROGRESS_CHARS,
    isShortReply,
    isNoiseGoalMessage,
    estimateTokens,
    formatLengthBadge,
    summarizeGoal,
    formatHandoffV2
  };
}
