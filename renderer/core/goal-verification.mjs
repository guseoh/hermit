// Phase 8C: Goal verification & required checks contract.
// Only allowlisted declarative goal kinds are accepted — arbitrary shell strings are rejected.
// Verification results are bound to the integrated commit/tree fingerprint and invalidated on any code change.

export const ALLOWED_GOAL_TYPES = Object.freeze([
  'profilePassed',
  'artifactExists',
  'withinWriteScope',
  'manualReview'
]);

const FORBIDDEN_FIELDS = ['shell', 'cmd', 'command', 'script', 'exec', 'eval'];

export function normalizeGoals(rawGoals) {
  if (!Array.isArray(rawGoals)) return { ok: true, goals: [], errors: [] };
  const goals = [];
  const errors = [];
  const seen = new Set();

  for (let i = 0; i < rawGoals.length; i++) {
    const g = rawGoals[i];
    if (!g || typeof g !== 'object') {
      errors.push(`목표 ${i + 1}번의 모양이 올바르지 않습니다.`);
      continue;
    }
    for (const bad of FORBIDDEN_FIELDS) {
      if (bad in g && g[bad] != null && g[bad] !== '') {
        errors.push(`목표 '${g.id || i + 1}'에 셸 명령(${bad})을 적을 수 없습니다.`);
      }
    }
    const id = String(g.id ?? '').trim().slice(0, 64);
    if (!id) { errors.push(`목표 ${i + 1}번에 id가 없습니다.`); continue; }
    if (seen.has(id)) { errors.push(`목표 id '${id}'가 겹칩니다.`); continue; }
    seen.add(id);

    const type = String(g.type ?? '').trim();
    if (!ALLOWED_GOAL_TYPES.includes(type)) {
      errors.push(`목표 '${id}'의 종류 '${type}'는 쓸 수 없습니다.`);
      continue;
    }
    const required = g.required !== false;
    const normalized = { id, type, required };
    if (type === 'profilePassed') {
      const profile = String(g.profile ?? '').trim().slice(0, 80);
      if (!profile) { errors.push(`목표 '${id}'에 실행 프로필 이름이 없습니다.`); continue; }
      normalized.profile = profile;
    } else if (type === 'artifactExists') {
      const artifactPath = String(g.path ?? g.artifact ?? '').trim().slice(0, 260);
      if (!artifactPath) { errors.push(`목표 '${id}'에 산출물 경로가 없습니다.`); continue; }
      normalized.path = artifactPath;
      if (g.digest) normalized.digest = String(g.digest).trim().slice(0, 128);
    } else if (type === 'manualReview') {
      normalized.prompt = String(g.prompt ?? g.description ?? '사용자 검토 필요').trim().slice(0, 200);
    }
    goals.push(Object.freeze(normalized));
  }

  return { ok: errors.length === 0, goals, errors };
}

export function isVerificationStale(verification, currentFingerprint = {}) {
  if (!verification) return false;
  if (verification.stale === true) return true;
  if (verification.treeHash && currentFingerprint.treeHash && verification.treeHash !== currentFingerprint.treeHash) return true;
  if (verification.headSha && currentFingerprint.headSha && verification.headSha !== currentFingerprint.headSha) return true;
  return false;
}

// 지난 통과를 지금 코드의 근거로 쓸 수 있는가. 무엇을 검사했는지, 지금 무엇이 있는지 가운데 하나라도 모르면 쓰지 않는다(부록 B).
export function isVerificationBound(verification, currentFingerprint = {}) {
  return ['headSha', 'treeHash'].some(key => Boolean(verification?.[key]) && verification[key] === currentFingerprint[key]);
}

/** 목표 하나를 사람 말로(계획 카드). */
export function goalText(goal) {
  const text = { profilePassed: `'${goal.profile}' 통과`, artifactExists: `${goal.path} 있음`, withinWriteScope: '쓰기 범위 지킴', manualReview: `직접 확인: ${goal.prompt ?? ''}` }[goal.type] ?? goal.type;
  return goal.required === false ? text + '(선택)' : text;
}

// 실행에 저장한 목표 근거(run.goalEvidence). 모르는 값은 버리고, 두 번 읽어도 같다.
const sha = value => (/^[0-9a-f]{40,64}$/i.test(value ?? '') ? value : null);
const entriesOf = value => (value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value).slice(0, 40) : []);
export function normalizeGoalEvidence(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    at: Number(raw.at) || 0,
    profileResults: Object.fromEntries(entriesOf(raw.profileResults).map(([name, item]) => [name, { verdict: String(item?.verdict ?? '').slice(0, 20), reason: String(item?.reason ?? '').slice(0, 40), headSha: sha(item?.headSha), treeHash: sha(item?.treeHash), at: Number(item?.at) || 0 }])),
    artifacts: Object.fromEntries(entriesOf(raw.artifacts).map(([name, item]) => [name, { exists: item?.exists === true, digest: String(item?.digest ?? '').slice(0, 128) }])),
    artifactsHead: sha(raw.artifactsHead),
    manualReviews: Object.fromEntries(entriesOf(raw.manualReviews).map(([id, item]) => [id, { approved: item?.approved === true, headSha: sha(item?.headSha), at: Number(item?.at) || 0 }]))
  };
}

// 실행 하나의 목표 판정. 통합 결과의 커밋에 묶인 근거만 쓴다: 다시 합쳤으면 지난 산출물 확인과 사람의 승인도 다시 받는다.
export function goalsOf(run) {
  const saved = normalizeGoalEvidence(run?.goalEvidence);
  const head = run?.integration?.headSha || null;
  return evaluateRunGoals(run, {
    profileResults: saved?.profileResults ?? {},
    artifacts: head && saved?.artifactsHead === head ? saved.artifacts : {},
    manualReviews: Object.fromEntries(Object.entries(saved?.manualReviews ?? {}).filter(([, item]) => head && item.headSha === head))
  });
}
/**
 * 목표 하나의 근거: 무엇을 봤고 어느 커밋이었나. 근거가 없으면 null이다. moved: 그 뒤 코드가 바뀌었다.
 * @returns {{ what: string, commit: string, at: number, moved: boolean } | null}
 */
export function goalEvidence(run, item) {
  const saved = normalizeGoalEvidence(run?.goalEvidence), node = item.nodeId ? run.nodes.find(entry => entry.id === item.nodeId) : null;
  const tell = (what, head, at, now = run?.integration?.headSha) => ({ what, commit: sha(head)?.slice(0, 7) ?? '', at: Number(at) || 0, moved: Boolean(sha(head) && now && head !== now) });
  const told = (profile, result) => (result?.verdict ? tell(`${profile} ${result.verdict}`, result.headSha, result.at, node ? node.headSha : undefined) : null);
  if (node) return told(item.profile, node.verifyResult);
  if (item.kind === 'profilePassed') return told(item.profile, saved?.profileResults[item.profile]);
  if (item.kind === 'artifactExists') { const found = saved?.artifacts[item.path]; return found ? tell(`${item.path} ${found.exists ? '있음' : '없음'}`, saved.artifactsHead, saved.at) : null; }
  const review = item.kind === 'manualReview' ? saved?.manualReviews[item.id] : null;
  return review?.approved ? tell('사람이 확인함', review.headSha, review.at) : null;
}
// 병합해도 되는가. 목표를 적지 않은 실행은 예전 기준을 따른다.
export const goalsAllowMerge = run => { const { goalsConfigured, verdict } = goalsOf(run); return !goalsConfigured || verdict === 'satisfied'; };

// Evaluates required checks + declarative goals against current fingerprint and evidence.
// Never allows bypassing required checks, never auto-merges or auto-releases.
export function evaluateRunGoals(run, evidence = {}) {
  const nodes = Array.isArray(run?.nodes) ? run.nodes : [];
  const rawGoals = Array.isArray(run?.goals) ? run.goals : [];
  const currentFp = {
    headSha: evidence.headSha ?? run?.integration?.headSha ?? null,
    treeHash: evidence.treeHash ?? run?.integration?.treeHash ?? null
  };
  const registeredProfiles = Array.isArray(evidence.registeredProfiles) ? new Set(evidence.registeredProfiles) : null;
  const profileResults = evidence.profileResults ?? {}; // profileName -> { verdict, headSha, treeHash, stale }
  const artifacts = evidence.artifacts ?? {};           // path -> { exists, digest }
  const manualReviews = evidence.manualReviews ?? {};   // goalId -> { approved: boolean }
  const scopeViolations = Array.isArray(evidence.scopeViolations)
    ? evidence.scopeViolations
    : nodes.flatMap(n => (n.scopeViolations || []).map(f => ({ nodeId: n.id, file: f })));

  const items = [];

  // 1. Always enforce node-level verify.required (cannot be bypassed by UI/CLI/resume)
  for (const n of nodes) {
    if (!n?.verify?.required) continue;
    const profile = n.verify.profile;
    const vr = n.verifyResult;
    const profileDeleted = registeredProfiles && !registeredProfiles.has(profile);
    const nodeFp = { headSha: n.headSha || currentFp.headSha, treeHash: n.treeHash || currentFp.treeHash };
    const stale = isVerificationStale(vr, nodeFp);
    let status = 'missing';
    let reason = '필수 검사 근거 없음';
    if (profileDeleted) {
      status = 'blocked';
      reason = `필수 프로필 '${profile}' 없음(삭제됨)`;
    } else if (!vr) {
      status = 'missing';
      reason = `필수 검사 '${profile}' 미실행`;
    } else if (vr.simulated) {
      status = 'unknown';
      reason = `모의 실행 결과라 '${profile}' 근거로 쓸 수 없음`;
    } else if (stale) {
      status = 'stale';
      reason = `코드 변경으로 '${profile}' 검증 무효화됨`;
    } else if ((vr.verdict === '통과' || vr.verdict === 'passed') && !isVerificationBound(vr, nodeFp)) {
      status = 'unknown';
      reason = `'${profile}' 통과가 지금 코드의 결과인지 확인할 수 없음`;
    } else if (vr.verdict === '통과' || vr.verdict === 'passed') {
      status = 'passed';
      reason = '필수 검사 통과';
    } else if (vr.verdict === '실패' || vr.verdict === 'failed') {
      status = 'failed';
      reason = `필수 검사 '${profile}' 실패`;
    } else {
      status = 'unknown';
      reason = `필수 검사 '${profile}' 판정 불가`;
    }
    items.push({ id: `node:${n.id}:verify`, kind: 'node-verify', nodeId: n.id, profile, required: true, status, reason, autoFixForbidden: false });
  }

  // 2. Evaluate declarative goals
  for (const g of rawGoals) {
    const required = g.required !== false;
    if (g.type === 'profilePassed') {
      const profileDeleted = registeredProfiles && !registeredProfiles.has(g.profile);
      const res = profileResults[g.profile] ?? null;
      const stale = isVerificationStale(res, currentFp);
      let status = 'missing', reason = `프로필 '${g.profile}' 결과 없음`;
      if (profileDeleted) { status = 'blocked'; reason = `필수 프로필 '${g.profile}' 삭제됨`; }
      else if (!res) { status = 'missing'; reason = `프로필 '${g.profile}' 미실행`; }
      else if (res.simulated) { status = 'unknown'; reason = `모의 실행 결과라 '${g.profile}' 근거로 쓸 수 없음`; }
      else if (stale) { status = 'stale'; reason = `통합 SHA/트리 변경으로 '${g.profile}' 결과 만료`; }
      else if ((res.verdict === '통과' || res.verdict === 'passed') && !isVerificationBound(res, currentFp)) { status = 'unknown'; reason = `'${g.profile}' 통과가 지금 코드의 결과인지 확인할 수 없음`; }
      else if (res.verdict === '통과' || res.verdict === 'passed') { status = 'passed'; reason = '프로필 통과'; }
      else if (res.verdict === '실패' || res.verdict === 'failed') { status = 'failed'; reason = `프로필 '${g.profile}' 실패`; }
      else { status = 'unknown'; reason = `프로필 '${g.profile}' 판정 불가`; }
      items.push({ id: g.id, kind: g.type, profile: g.profile, required, status, reason, autoFixForbidden: false });
    } else if (g.type === 'withinWriteScope') {
      const violated = scopeViolations.length > 0;
      items.push({
        id: g.id,
        kind: g.type,
        required,
        status: violated ? 'failed' : 'passed',
        reason: violated ? `쓰기 범위 위반 ${scopeViolations.length}건(자동 수정 금지)` : '쓰기 범위 준수',
        violations: scopeViolations,
        autoFixForbidden: violated
      });
    } else if (g.type === 'artifactExists') {
      const art = artifacts[g.path];
      const ok = Boolean(art?.exists && (!g.digest || art.digest === g.digest));
      items.push({
        id: g.id,
        kind: g.type,
        path: g.path,
        required,
        status: ok ? 'passed' : 'missing',
        reason: ok ? '필수 산출물 확인됨' : `필수 산출물 누락 또는 지문 불일치: ${g.path}`,
        autoFixForbidden: false
      });
    } else if (g.type === 'manualReview') {
      const rev = manualReviews[g.id];
      const approved = rev?.approved === true;
      items.push({
        id: g.id,
        kind: g.type,
        required,
        status: approved ? 'passed' : 'awaiting-review',
        reason: approved ? '사용자 검토 승인됨' : (g.prompt || '사용자 검토 대기'),
        autoFixForbidden: false
      });
    }
  }

  const goalsConfigured = items.length > 0;
  if (!goalsConfigured) {
    return {
      verdict: 'legacy-complete',
      goalsConfigured: false,
      label: '목표 미설정(기존 완료 기준)',
      items: [],
      optionalWarnings: [],
      autoFixForbidden: false,
      autoMerge: false,
      autoRelease: false
    };
  }

  const requiredItems = items.filter(i => i.required);
  const optionalWarnings = items.filter(i => !i.required && i.status !== 'passed');
  const failedRequired = requiredItems.filter(i => i.status === 'failed');
  const blockedRequired = requiredItems.filter(i => ['blocked', 'missing', 'stale', 'unknown'].includes(i.status));
  const reviewPending = requiredItems.filter(i => i.status === 'awaiting-review');
  const autoFixForbidden = failedRequired.some(i => i.autoFixForbidden);

  let verdict = 'satisfied';
  let label = '목표 충족';
  if (failedRequired.length) {
    verdict = 'failed';
    label = autoFixForbidden ? '목표 실패(범위 위반 · 자동 수정 금지)' : '목표 실패';
  } else if (blockedRequired.length) {
    verdict = 'blocked';
    label = '목표 미확인/차단';
  } else if (reviewPending.length) {
    verdict = 'awaiting-review';
    label = '사용자 검토 대기';
  }

  return {
    verdict,
    goalsConfigured: true,
    label,
    items,
    failedRequired,
    blockedRequired,
    reviewPending,
    optionalWarnings,
    autoFixForbidden,
    autoMerge: false,
    autoRelease: false
  };
}
