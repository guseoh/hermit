// U7-A: GitHub Issue 목록·본문 읽기 IPC(main/ipc/git-issues.cjs).
// - gh 호출 함수와 githubRepository를 주입할 수 있게 createIssueReader 팩토리로 분리해 단위 시험에서 네트워크 없이 검증한다.
// - 실패해도 예외를 던지지 않고 결과 객체({ repository, issues, stale, error })로 돌려주며, 저장소별 이전 목록을 메모리에 유지한다.
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const MAX_TITLE = 300;
const MAX_LABELS = 10;
const MAX_BODY_BYTES = 20 * 1024;
const MAX_COMMENT_BYTES = 4 * 1024;
const MAX_COMMENTS = 5;
const TRUNCATE_SUFFIX = '…[잘림]';

function isValidRepo(repository) {
  return typeof repository === 'string' && REPO_RE.test(repository) &&
    !repository.split('/').some(part => part === '.' || part === '..');
}

function isValidIssueUrl(url, repository, number) {
  if (typeof url !== 'string' || !isValidRepo(repository) || !Number.isSafeInteger(number) || number < 1) return false;
  return url.toLowerCase() === `https://github.com/${repository.toLowerCase()}/issues/${number}`;
}

// UTF-8 바이트 상한에 맞춰 문자열을 자른다(서로게이트 쌍이 깨지지 않게 코드포인트 경계에서 자른다).
function truncateUtf8(value, maxBytes, suffix = TRUNCATE_SUFFIX) {
  const text = String(value ?? '');
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  const suffixBytes = Buffer.byteLength(suffix, 'utf8');
  const budget = Math.max(0, maxBytes - suffixBytes);
  let bytes = 0;
  let end = 0;
  for (const ch of text) {
    const len = Buffer.byteLength(ch, 'utf8');
    if (bytes + len > budget) break;
    bytes += len;
    end += ch.length;
  }
  return text.slice(0, end) + suffix;
}

function classifyGhError(error) {
  if (error?.code === 'ENOENT') return 'no-gh';
  const text = `${error?.stderr ?? ''}\n${error?.message ?? ''}`;
  if (/auth login|not logged|401|bad credentials/i.test(text)) return 'auth';
  return 'network';
}

function sanitizeLabels(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    const name = typeof item === 'string' ? item : item?.name;
    const clean = String(name ?? '').trim().slice(0, 60);
    if (clean) out.push(clean);
    if (out.length >= MAX_LABELS) break;
  }
  return out;
}

function sanitizeIssueRow(raw, repository) {
  if (!raw || typeof raw !== 'object') return null;
  const number = Number(raw.number);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  if (!isValidIssueUrl(raw.url, repository, number)) return null;
  return {
    number,
    title: String(raw.title ?? '').trim().slice(0, MAX_TITLE),
    labels: sanitizeLabels(raw.labels),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt.slice(0, 40) : '',
    url: raw.url,
    author: String(raw.author?.login ?? (typeof raw.author === 'string' ? raw.author : '')).trim().slice(0, 80)
  };
}

function createIssueReader({ gh, githubRepository, now = Date.now }) {
  const cache = new Map(); // repository 소문자 -> { issues, at }

  async function resolveRepo(cwd) {
    if (!cwd || typeof cwd !== 'string') return null;
    try {
      const repo = await githubRepository(cwd);
      return isValidRepo(repo) ? repo : null;
    } catch {
      return null;
    }
  }

  async function listIssues(cwd) {
    const repository = await resolveRepo(cwd);
    if (!repository) return { repository: null, issues: [], stale: false, error: 'not-github' };
    const cacheKey = repository.toLowerCase();
    try {
      const raw = await gh(cwd, repository, [
        'issue', 'list', '--state', 'open', '--limit', '50', '--json',
        'number,title,labels,updatedAt,url,author'
      ]);
      const parsed = JSON.parse(raw || '[]');
      const issues = Array.isArray(parsed)
        ? parsed.map(item => sanitizeIssueRow(item, repository)).filter(Boolean)
        : [];
      const at = now();
      cache.set(cacheKey, { issues, at });
      return { repository, issues, stale: false, error: null, fetchedAt: at };
    } catch (error) {
      const previous = cache.get(cacheKey);
      return {
        repository,
        issues: previous ? previous.issues.slice() : [],
        stale: true,
        error: classifyGhError(error),
        fetchedAt: previous?.at ?? null
      };
    }
  }

  async function viewIssue(cwd, number) {
    if (!Number.isSafeInteger(number) || number < 1) {
      return { ok: false, repository: null, error: 'invalid-number' };
    }
    const repository = await resolveRepo(cwd);
    if (!repository) return { ok: false, repository: null, error: 'not-github' };
    try {
      const raw = await gh(cwd, repository, [
        'issue', 'view', String(number), '--json',
        'number,title,body,url,labels,comments'
      ]);
      const data = JSON.parse(raw || '{}');
      const resolvedNumber = Number(data.number ?? number);
      if (!Number.isSafeInteger(resolvedNumber) || resolvedNumber !== number || !isValidIssueUrl(data.url, repository, number)) {
        return { ok: false, repository, error: 'invalid-issue' };
      }
      const rawComments = Array.isArray(data.comments) ? data.comments.slice(-MAX_COMMENTS) : [];
      const comments = rawComments.map(item => ({
        author: String(item?.author?.login ?? (typeof item?.author === 'string' ? item.author : '')).trim().slice(0, 80),
        createdAt: typeof item?.createdAt === 'string' ? item.createdAt.slice(0, 40) : '',
        body: truncateUtf8(item?.body ?? '', MAX_COMMENT_BYTES)
      }));
      return {
        ok: true,
        repository,
        number,
        title: String(data.title ?? '').trim().slice(0, MAX_TITLE),
        body: truncateUtf8(data.body ?? '', MAX_BODY_BYTES),
        url: data.url,
        labels: sanitizeLabels(data.labels),
        comments,
        fetchedAt: now()
      };
    } catch (error) {
      return { ok: false, repository, error: classifyGhError(error) };
    }
  }

  return { listIssues, viewIssue, cache };
}

function register(context) {
  let reader = null;
  const get = () => {
    if (!reader) {
      const source = context.changes ?? require('../../changes.cjs');
      reader = createIssueReader({ gh: source.gh, githubRepository: source.githubRepository });
    }
    return reader;
  };
  context.handle('git-issues', cwd => get().listIssues(cwd));
  context.handle('git-issue-view', (cwd, number) => get().viewIssue(cwd, number));
}

register.createIssueReader = createIssueReader;
register.classifyGhError = classifyGhError;
register.truncateUtf8 = truncateUtf8;
register.isValidIssueUrl = isValidIssueUrl;
module.exports = register;
