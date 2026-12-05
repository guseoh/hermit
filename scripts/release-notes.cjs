#!/usr/bin/env node
// 공개 릴리스(guseoh/hermit-releases) 본문 생성 스크립트.
// 이전 릴리스 기준점 이후 main에 병합된 PR 제목 목록(PR이 1개면 본문 첫 요약 포함)을 만들고,
// 비공개 저장소 링크·PR URL·이메일·계정 멘션 등 민감 정보를 제거한다.
// API 호출이 실패해도 릴리스를 막지 않고 마지막 커밋 제목으로 대체한다.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const FOOTER_NOTE = '설치한 앱은 자동으로 받아 둔 뒤, 에이전트 작업·실행 중인 명령·진행 중인 파이프라인이 없고 Hermit을 10분간 쓰지 않으면 설치하고 다시 시작합니다.';
const SINCE_MARKER_RE = /<!--\s*hermit-since:\s*([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.+-]+Z?)\s*-->/i;
const SUMMARY_STOP_HEADING_RE = /^#{1,6}\s*(?:test(?:\s+plan)?|testing|verification|checklist|screenshots?|how to test|테스트|검증|확인|체크리스트|스크린샷)\b/i;
const SUMMARY_WRAPPER_HEADING_RE = /^#{1,6}\s*(?:summary|overview|changes?|what'?s changed|요약|개요|변경\s*내용|변경\s*사항)\s*$/i;

function truncate(text, maxLength) {
  if (typeof text !== 'string') return '';
  if (text.length <= maxLength) return text;
  return text.slice(0, Math.max(0, maxLength - 1)).trimEnd() + '…';
}

// 공개 릴리스에 비공개 저장소 링크·PR 번호·이메일·사용자 멘션이 노출되지 않도록 정리한다.
function sanitizePublicText(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  let text = raw.replace(/\r\n?/g, '\n');
  // HTML 주석·태그 제거
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  text = text.replace(/<[^>]+>/g, '');
  // 마크다운 이미지 제거, 링크는 표시 글자만 유지
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  text = text.replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:)[^)]*\)/gi, '$1');
  // Co-authored-by / Signed-off-by 같은 트레일러 줄 제거
  text = text.replace(/^\s*(?:co-authored-by|signed-off-by|reviewed-by|authored-by)\s*:.*$/gim, '');
  // URL(GitHub 비공개 저장소 링크 포함) 제거
  text = text.replace(/https?:\/\/\S+/gi, '');
  // 이메일 주소 제거
  text = text.replace(/\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi, '');
  // @username 멘션 제거 (경로/코드 외 일반 멘션)
  text = text.replace(/(^|[\s(])@[a-z0-9](?:[a-z0-9-]{0,38})/gi, '$1');
  // 저장소#번호, (#123), Fixes #123 같은 이슈·PR 번호 참조 제거
  text = text.replace(/\b[a-z0-9_.-]+\/[a-z0-9_.-]+#\d+\b/gi, '');
  text = text.replace(/\(\s*#\d+\s*\)/g, '');
  text = text.replace(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#\d+\b/gi, '');
  text = text.replace(/(^|\s)#\d+\b/g, '$1');
  // 줄 공백 정리
  const lines = text.split('\n').map(line => line.replace(/[ \t]{2,}/g, ' ').trim());
  const out = [];
  let blanks = 0;
  for (const line of lines) {
    if (!line) {
      if (out.length && blanks === 0) out.push('');
      blanks++;
    } else {
      blanks = 0;
      out.push(line);
    }
  }
  while (out.length && !out[out.length - 1]) out.pop();
  return out.join('\n');
}

function sanitizeTitle(title) {
  const cleaned = sanitizePublicText(String(title ?? '')).replace(/\n+/g, ' ').trim();
  return truncate(cleaned, 160);
}

// 병합된 PR이 하나뿐일 때 본문에서 첫 요약 부분만 추린다(테스트 계획·체크리스트 이후는 제외).
function extractPrSummary(body, { maxLength = 600 } = {}) {
  if (typeof body !== 'string' || !body.trim()) return '';
  const rawLines = body.replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '').split('\n');
  const picked = [];
  let inCodeFence = false;
  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (/^```/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    if (/^---+$/.test(trimmed) || SUMMARY_STOP_HEADING_RE.test(trimmed)) {
      if (picked.length) break;
      continue;
    }
    if (SUMMARY_WRAPPER_HEADING_RE.test(trimmed)) continue;
    // 다른 섹션 제목(# ...)이 이미 요약 뒤에 나오면 첫 요약만 남기고 멈춘다.
    if (/^#{1,6}\s+/.test(trimmed)) {
      if (picked.length) break;
      continue;
    }
    // 체크박스 항목(- [x] ...)은 요약 본문에서 제외한다.
    if (/^[-*]\s+\[[ xX]\]\s+/.test(trimmed)) continue;
    const cleanedLine = sanitizePublicText(trimmed);
    if (!cleanedLine) {
      if (picked.length && picked[picked.length - 1] !== '') picked.push('');
      continue;
    }
    picked.push(cleanedLine);
  }
  while (picked.length && !picked[picked.length - 1]) picked.pop();
  const joined = picked.join('\n').trim();
  return truncate(joined, maxLength);
}

function parseSinceMarker(releaseBody) {
  if (typeof releaseBody !== 'string') return null;
  const match = SINCE_MARKER_RE.exec(releaseBody);
  if (!match) return null;
  const parsed = Date.parse(match[1]);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function selectPreviousAnchor(latestRelease) {
  if (!latestRelease || typeof latestRelease !== 'object') return null;
  const marker = parseSinceMarker(latestRelease.body);
  if (marker) return { since: marker, source: 'marker' };
  const published = latestRelease.published_at || latestRelease.created_at;
  if (published && Number.isFinite(Date.parse(published))) {
    return { since: new Date(Date.parse(published)).toISOString(), source: 'published_at' };
  }
  return null;
}

function buildReleaseNotes({ version = '', prs = [], fallbackSubject = '', headCommitTime = '' } = {}) {
  const header = version ? `Hermit ${version}` : 'Hermit 업데이트';
  const validPrs = Array.isArray(prs)
    ? prs
      .map(pr => ({ title: sanitizeTitle(pr?.title), body: typeof pr?.body === 'string' ? pr.body : '' }))
      .filter(pr => pr.title)
    : [];

  let bodySection = '';
  if (validPrs.length === 1) {
    const summary = extractPrSummary(validPrs[0].body);
    bodySection = summary
      ? `변경: ${validPrs[0].title}\n\n${summary}`
      : `변경: ${validPrs[0].title}`;
  } else if (validPrs.length > 1) {
    bodySection = '주요 변경 사항:\n' + validPrs.map(pr => `- ${pr.title}`).join('\n');
  } else {
    const subject = sanitizeTitle(fallbackSubject) || '안정성 및 사용성 개선';
    bodySection = `변경: ${subject}`;
  }

  const parts = [header, bodySection, FOOTER_NOTE];
  if (headCommitTime && Number.isFinite(Date.parse(headCommitTime))) {
    parts.push(`<!-- hermit-since: ${new Date(Date.parse(headCommitTime)).toISOString()} -->`);
  }
  return parts.join('\n\n');
}

async function generateReleaseNotes({
  version = '',
  fetchPreviousAnchor,
  fetchMergedPrs,
  getFallbackSubject,
  getHeadCommitTime
} = {}) {
  let prs = [];
  let anchor = null;
  let usedFallback = false;
  try {
    anchor = typeof fetchPreviousAnchor === 'function' ? await fetchPreviousAnchor() : null;
    if (typeof fetchMergedPrs === 'function') {
      const fetched = await fetchMergedPrs(anchor?.since ?? null);
      if (Array.isArray(fetched)) prs = fetched;
    }
  } catch {
    prs = [];
    usedFallback = true;
  }

  let fallbackSubject = '';
  if (!prs.length) {
    usedFallback = true;
    try {
      fallbackSubject = typeof getFallbackSubject === 'function' ? await getFallbackSubject() : '';
    } catch {
      fallbackSubject = '';
    }
  }

  let headCommitTime = '';
  try {
    headCommitTime = typeof getHeadCommitTime === 'function' ? await getHeadCommitTime() : '';
  } catch {
    headCommitTime = '';
  }

  const notes = buildReleaseNotes({ version, prs, fallbackSubject, headCommitTime });
  return { notes, prsCount: prs.length, anchor, usedFallback };
}

// ── Git / GitHub CLI 어댑터 (실행 환경에서 호출) ─────────────────────────────
function runCmd(cmd, args, { env = process.env, cwd = process.cwd() } = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', env, cwd, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function gitHeadSubject(cwd) {
  return runCmd('git', ['log', '-1', '--format=%s'], { cwd });
}

function gitHeadCommitTime(cwd) {
  const iso = runCmd('git', ['log', '-1', '--format=%cI'], { cwd });
  return Number.isFinite(Date.parse(iso)) ? new Date(Date.parse(iso)).toISOString() : '';
}

function fetchLatestPublicRelease(releasesRepo, token) {
  if (!releasesRepo) return null;
  const env = token ? { ...process.env, GH_TOKEN: token } : process.env;
  const raw = runCmd('gh', ['api', `repos/${releasesRepo}/releases/latest`], { env });
  return JSON.parse(raw);
}

// main에 병합된 PR 중 기준 시각(since) 이후에 병합된 PR을 오래된 순으로 돌려준다.
function fetchMergedPrsViaGh(sourceRepo, sinceIso, token) {
  if (!sourceRepo) return [];
  const env = token ? { ...process.env, GH_TOKEN: token } : process.env;
  const raw = runCmd('gh', [
    'api',
    `repos/${sourceRepo}/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=50`
  ], { env });
  const list = JSON.parse(raw);
  if (!Array.isArray(list)) return [];
  const sinceMs = sinceIso && Number.isFinite(Date.parse(sinceIso)) ? Date.parse(sinceIso) : 0;
  return list
    .filter(pr => {
      if (!pr?.merged_at) return false;
      const mergedMs = Date.parse(pr.merged_at);
      if (!Number.isFinite(mergedMs)) return false;
      return sinceMs ? mergedMs > sinceMs : true;
    })
    .sort((a, b) => Date.parse(a.merged_at) - Date.parse(b.merged_at))
    .map(pr => ({ title: pr.title || '', body: pr.body || '', mergedAt: pr.merged_at }));
}

function parseCliArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--version') opts.version = argv[++i];
    else if (arg === '--source-repo') opts.sourceRepo = argv[++i];
    else if (arg === '--releases-repo') opts.releasesRepo = argv[++i];
    else if (arg === '--since') opts.since = argv[++i];
    else if (arg === '--out') opts.out = argv[++i];
    else if (arg === '--cwd') opts.cwd = argv[++i];
  }
  return opts;
}

async function runCli(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv);
  const cwd = opts.cwd || process.cwd();
  const version = opts.version || process.env.VERSION || '';
  const sourceRepo = opts.sourceRepo || process.env.GITHUB_REPOSITORY || '';
  const releasesRepo = opts.releasesRepo || process.env.RELEASES_REPO || 'guseoh/hermit-releases';
  const sourceToken = process.env.SOURCE_GH_TOKEN || process.env.GITHUB_TOKEN || '';
  const releasesToken = process.env.RELEASES_TOKEN || process.env.GH_TOKEN || '';

  const result = await generateReleaseNotes({
    version,
    fetchPreviousAnchor: async () => {
      if (opts.since) return { since: new Date(Date.parse(opts.since)).toISOString(), source: 'cli' };
      const latest = fetchLatestPublicRelease(releasesRepo, releasesToken);
      return selectPreviousAnchor(latest);
    },
    fetchMergedPrs: async sinceIso => {
      if (!sourceRepo) return [];
      return fetchMergedPrsViaGh(sourceRepo, sinceIso, sourceToken);
    },
    getFallbackSubject: () => gitHeadSubject(cwd),
    getHeadCommitTime: () => gitHeadCommitTime(cwd)
  });

  if (opts.out) {
    fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
    fs.writeFileSync(opts.out, result.notes, 'utf8');
  } else {
    process.stdout.write(result.notes + '\n');
  }
  return result;
}

if (require.main === module) {
  runCli().catch(error => {
    // 릴리스 본문 생성 실패가 릴리스 자체를 막지 않도록 마지막 커밋 제목으로 대체한다.
    const version = process.env.VERSION || '';
    let subject = '';
    try { subject = gitHeadSubject(process.cwd()); } catch {}
    const notes = buildReleaseNotes({ version, prs: [], fallbackSubject: subject });
    const opts = parseCliArgs(process.argv.slice(2));
    if (opts.out) {
      fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
      fs.writeFileSync(opts.out, notes, 'utf8');
    } else {
      process.stdout.write(notes + '\n');
    }
    console.error('[release-notes fallback]', error?.message || error);
  });
}

module.exports = {
  FOOTER_NOTE,
  sanitizePublicText,
  sanitizeTitle,
  extractPrSummary,
  parseSinceMarker,
  selectPreviousAnchor,
  buildReleaseNotes,
  generateReleaseNotes
};
