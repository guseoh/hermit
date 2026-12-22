// Git 1차 기능 IPC: 브랜치 조회·전환(G1), 원격 확인·가져오기(G2), 저장소당 1회 PR 목록(G3),
// 변경 버리기(자동 체크포인트 백업)·잠시 보관(G4), 턴 끝 변경 요약(A7).
const fs = require('node:fs/promises');
const path = require('node:path');
const changes = require('../../changes.cjs');
const checkpoints = require('../../checkpoints.cjs');
const files = require('../files.cjs');

const { git, gh, githubRepository } = changes;
const STASH_REF = /^stash@\{\d+\}$/;
const DISCARD_TASK_ID = '00000000-0000-0000-0000-000000000001';

async function repoRoot(cwd) {
  if (!cwd) return null;
  try {
    return (await git(cwd, ['rev-parse', '--show-toplevel'])).trim();
  } catch {
    return null;
  }
}

async function detectInProgress(root) {
  try {
    const gitDirRaw = (await git(root, ['rev-parse', '--git-dir'])).trim();
    const gitDir = path.isAbsolute(gitDirRaw) ? gitDirRaw : path.resolve(root, gitDirRaw);
    for (const [marker, kind] of [['rebase-merge', 'rebase'], ['rebase-apply', 'rebase'], ['MERGE_HEAD', 'merge']]) {
      try { await fs.access(path.join(gitDir, marker)); return kind; } catch {}
    }
  } catch {}
  return null;
}

function parsePorcelainV2Status(statusOut) {
  let current = '';
  let headSha = '';
  let ahead = 0;
  let behind = 0;
  let dirtyCount = 0;
  let conflictCount = 0;
  let hasUpstream = false;

  for (const line of String(statusOut ?? '').split(/\r?\n/)) {
    if (line.startsWith('# branch.oid ')) headSha = line.slice(13).trim();
    else if (line.startsWith('# branch.head ')) current = line.slice(14).trim();
    else if (line.startsWith('# branch.upstream ')) hasUpstream = true;
    else if (line.startsWith('# branch.ab ')) {
      const m = /\+(\d+)\s+-(\d+)/.exec(line);
      if (m) { ahead = Number(m[1]); behind = Number(m[2]); }
    } else if (line.startsWith('u ')) { conflictCount++; dirtyCount++; }
    else if (/^[12?] /.test(line)) dirtyCount++;
  }
  const detached = current === '(detached)';
  return {
    current: detached ? headSha.slice(0, 7) : current,
    detached,
    headSha,
    ahead,
    behind,
    dirtyCount,
    conflictCount,
    hasUpstream
  };
}

async function gitBranches(cwd) {
  const root = await repoRoot(cwd);
  if (!root) return { root: null };

  const [statusOut, refsOut, inProgress] = await Promise.all([
    git(root, ['status', '--porcelain=v2', '--branch']).catch(() => ''),
    git(root, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)\t%(refname:short)\t%(HEAD)\t%(committerdate:unix)\t%(worktreepath)', 'refs/heads', 'refs/remotes/origin']).catch(() => ''),
    detectInProgress(root)
  ]);

  const { current, detached, headSha, ahead, behind, dirtyCount, conflictCount, hasUpstream } = parsePorcelainV2Status(statusOut);
  const local = [];
  const remote = [];
  for (const line of refsOut.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [full, short, head, unix, wtPath] = line.split('\t');
    if (full.startsWith('refs/heads/')) {
      local.push({
        name: short,
        current: head === '*',
        committerDate: Number(unix) || 0,
        worktreePath: wtPath || ''
      });
    } else if (full.startsWith('refs/remotes/origin/') && short !== 'origin/HEAD' && short !== 'origin') {
      remote.push({ name: short, shortName: short.replace(/^origin\//, '') });
    }
  }

  const baseBranch = local.find(b => b.name === 'main')?.name ?? local.find(b => b.name === 'master')?.name ?? local[0]?.name ?? 'main';
  return {
    root,
    current,
    detached,
    headSha,
    hasUpstream,
    baseBranch,
    ahead,
    behind,
    dirtyCount,
    conflictCount,
    inProgress,
    local,
    remote
  };
}

async function validateBranchName(cwd, branch) {
  const name = String(branch ?? '').trim();
  if (!name || name.startsWith('-')) throw new Error('유효하지 않은 브랜치 이름입니다.');
  try {
    await git(cwd, ['check-ref-format', '--branch', name]);
  } catch {
    throw new Error('유효하지 않은 브랜치 이름입니다: ' + name);
  }
  return name;
}

async function gitCheckout(cwd, { branch = undefined, create = false, startPoint = undefined, trackRemote = undefined } = {}) {
  const root = await repoRoot(cwd);
  if (!root) throw new Error('Git 저장소가 아닙니다.');
  if (trackRemote) {
    const remote = String(trackRemote).trim();
    if (!/^origin\/[^\s~^:?*[\]\\]+$/.test(remote)) throw new Error('잘못된 원격 브랜치입니다.');
    await git(root, ['checkout', '--track', remote]);
    return { ok: true };
  }
  const name = await validateBranchName(root, branch);
  if (create) {
    const args = ['checkout', '-b', name];
    if (startPoint) args.push(String(startPoint).trim());
    await git(root, args);
  } else {
    await git(root, ['checkout', name]);
  }
  return { ok: true, branch: name };
}

async function gitFetch(cwd) {
  const root = await repoRoot(cwd);
  if (!root) throw new Error('Git 저장소가 아닙니다.');
  await git(root, ['fetch', '--prune'], 30000);
  return { ok: true, at: Date.now() };
}

async function gitPullFf(cwd) {
  const root = await repoRoot(cwd);
  if (!root) throw new Error('Git 저장소가 아닙니다.');
  try {
    const out = await git(root, ['pull', '--ff-only'], 30000);
    return { ok: true, diverged: false, output: out.trim() };
  } catch (error) {
    const msg = String(error.stderr || error.message || '');
    if (/Not possible to fast-forward|diverging|Need to specify how to reconcile/i.test(msg)) {
      return { ok: false, diverged: true, error: '원격 브랜치와 갈라져 fast-forward로 가져올 수 없습니다.' };
    }
    throw new Error(msg.trim() || '가져오기에 실패했습니다.');
  }
}

async function gitDiscard(cwd, file, kind) {
  const root = await repoRoot(cwd);
  if (!root) throw new Error('Git 저장소가 아닙니다.');
  const rel = String(file ?? '').replace(/\\/g, '/').trim();
  if (!rel || path.isAbsolute(rel) || rel.split('/').includes('..') || rel === '.git' || rel.startsWith('.git/')) {
    throw new Error('허용되지 않은 파일 경로입니다.');
  }
  const full = path.resolve(root, rel);
  const relCheck = path.relative(root, full);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) throw new Error('저장소 밖 파일입니다.');

  // 버리기 전 자동 백업(checkpoints.cjs)으로 10초 되돌리기 토스트를 지원한다.
  let backupRef = null;
  try {
    const snap = await checkpoints.createCheckpoint(root, DISCARD_TASK_ID, rel);
    backupRef = snap?.ref ?? null;
  } catch {}

  if (kind === 'new') {
    await fs.rm(full, { recursive: true, force: true });
  } else {
    await git(root, ['restore', '--worktree', '--', rel]);
  }
  return { ok: true, backupRef, backupTaskId: DISCARD_TASK_ID, root };
}

async function gitStashList(cwd) {
  const root = await repoRoot(cwd);
  if (!root) return [];
  const out = await git(root, ['stash', 'list', '--format=%gd\t%ct\t%s']).catch(() => '');
  return out.split(/\r?\n/).filter(Boolean).map(line => {
    const [ref, unix, ...rest] = line.split('\t');
    return { ref, at: (Number(unix) || 0) * 1000, message: rest.join('\t') };
  });
}

async function gitStashPush(cwd, { message = '', includeUntracked = true } = {}) {
  const root = await repoRoot(cwd);
  if (!root) throw new Error('Git 저장소가 아닙니다.');
  const args = ['stash', 'push'];
  if (includeUntracked) args.push('-u');
  const msg = String(message ?? '').trim().slice(0, 200);
  if (msg) args.push('-m', msg);
  const out = (await git(root, args)).trim();
  return { ok: true, output: out, empty: /No local changes to save/i.test(out) };
}

async function gitStashAction(cwd, action, ref) {
  const root = await repoRoot(cwd);
  if (!root) throw new Error('Git 저장소가 아닙니다.');
  if (!['pop', 'apply', 'drop'].includes(action)) throw new Error('알 수 없는 stash 동작입니다.');
  if (!STASH_REF.test(String(ref ?? ''))) throw new Error('잘못된 stash 참조입니다.');
  await git(root, ['stash', action, ref]);
  return { ok: true };
}

function summarizeRollup(rollup) {
  const items = Array.isArray(rollup) ? rollup : [];
  if (!items.length) return 'none';
  let pending = false;
  for (const item of items) {
    const state = String(item.conclusion ?? item.state ?? item.status ?? '').toUpperCase();
    if (['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(state)) return 'fail';
    if (['PENDING', 'IN_PROGRESS', 'QUEUED', 'EXPECTED', 'WAITING'].includes(state)) pending = true;
  }
  return pending ? 'pending' : 'pass';
}

async function gitRepoPrs(cwd) {
  const repository = await githubRepository(cwd);
  if (!repository) return { repository: null, pulls: [] };
  try {
    const raw = await gh(cwd, repository, [
      'pr', 'list', '--state', 'open', '--limit', '50', '--json',
      'number,title,headRefName,headRefOid,reviewDecision,statusCheckRollup,isDraft,url'
    ]);
    const list = JSON.parse(raw || '[]');
    return {
      repository,
      pulls: list.map(pr => ({
        number: pr.number,
        title: pr.title,
        headRefName: pr.headRefName,
        headRefOid: pr.headRefOid,
        reviewDecision: pr.reviewDecision || '',
        ciState: summarizeRollup(pr.statusCheckRollup),
        isDraft: !!pr.isDraft,
        url: pr.url
      }))
    };
  } catch (error) {
    return { repository, pulls: [], error: error.code === 'ENOENT' ? 'gh 없음' : 'PR 조회 실패' };
  }
}

function parseShortstat(text) {
  const files = Number(/(\d+)\s+files?\s+changed/.exec(text)?.[1] ?? 0);
  const insertions = Number(/(\d+)\s+insertions?\(\+\)/.exec(text)?.[1] ?? 0);
  const deletions = Number(/(\d+)\s+deletions?\(-\)/.exec(text)?.[1] ?? 0);
  if (!files) return { files: 0, insertions: 0, deletions: 0, summary: '' };
  const parts = [`파일 ${files}개`];
  if (insertions) parts.push(`+${insertions}`);
  if (deletions) parts.push(`−${deletions}`);
  return { files, insertions, deletions, summary: parts.join(' ') };
}

async function gitShortstat(cwd) {
  const root = await repoRoot(cwd);
  if (!root) return { files: 0, insertions: 0, deletions: 0, summary: '' };
  const out = await git(root, ['diff', 'HEAD', '--shortstat']).catch(() =>
    git(root, ['diff', '--shortstat']).catch(() => '')
  );
  return parseShortstat(out);
}

// U2-2: 왼쪽 패널 프로젝트 머리 2줄 요약(git 저장소가 아니면 null).
async function gitProjectSummary(cwd) {
  const root = await repoRoot(cwd);
  if (!root) return null;
  const [statusOut, statOut, wtOut] = await Promise.all([
    git(root, ['status', '--porcelain=v2', '--branch']).catch(() => ''),
    git(root, ['diff', 'HEAD', '--shortstat']).catch(() => git(root, ['diff', '--shortstat']).catch(() => '')),
    git(root, ['worktree', 'list', '--porcelain']).catch(() => '')
  ]);
  const st = parsePorcelainV2Status(statusOut);
  const diff = parseShortstat(statOut);
  const wtCount = String(wtOut).split(/\r?\n/).filter(line => line.startsWith('worktree ')).length;
  return {
    branch: st.current,
    dirty: st.dirtyCount,
    ahead: st.ahead,
    behind: st.behind,
    hasUpstream: st.hasUpstream,
    add: diff.insertions,
    del: diff.deletions,
    worktrees: wtCount || 1
  };
}

async function gitBranchCommits(cwd, base = 'main') {
  const root = await repoRoot(cwd);
  if (!root) return [];
  const range = `${base}..HEAD`;
  const out = await git(root, ['log', range, '-n', '20', '--format=%h\t%ct\t%s']).catch(() =>
    git(root, ['log', '-n', '10', '--format=%h\t%ct\t%s']).catch(() => '')
  );
  return out.split(/\r?\n/).filter(Boolean).map(line => {
    const [hash, unix, ...rest] = line.split('\t');
    return { hash, at: (Number(unix) || 0) * 1000, subject: rest.join('\t') };
  });
}

async function gitUndoLastCommit(cwd) {
  const root = await repoRoot(cwd);
  if (!root) throw new Error('Git 저장소가 아닙니다.');
  await git(root, ['reset', '--soft', 'HEAD~1']);
  return { ok: true };
}

// ── ref 허용 목록(§10.2, G4·F2 공통) ─────────────────────────────────────────
// HEAD, 7–40자 16진수 SHA, refs/workbench/checkpoints/ 아래 경로, `git check-ref-format --branch`를 통과한 브랜치 이름만 받는다.
// 옵션처럼 보이는 값, 범위·수식어(.., ~, ^, @{, :)는 거절한다.
async function allowedRef(cwd, ref) {
  const value = String(ref ?? '').trim();
  const reject = () => { throw new Error('허용되지 않은 Git 참조입니다.'); };
  if (!value || value.length > 250 || value.startsWith('-') || /[\s:~^?*[\\\0]|@\{|\.\./.test(value)) reject();
  if (value === 'HEAD') return value;
  if (/^[0-9a-f]{7,40}$/i.test(value)) return value.toLowerCase();
  if (value.startsWith('refs/')) {
    if (!/^refs\/workbench\/checkpoints\/[A-Za-z0-9._/-]+$/.test(value) || value.endsWith('/') || value.endsWith('.lock')) reject();
    try { await git(cwd, ['check-ref-format', value]); } catch { reject(); }
    return value;
  }
  try { await git(cwd, ['check-ref-format', '--branch', value]); } catch { reject(); }
  return value;
}

// 저장소 루트 기준 상대 경로만(diff 항목의 이름과 같다). 절대 경로, .., .git은 거절한다.
function blobPath(relative) {
  const rel = String(relative ?? '').replace(/\\/g, '/').replace(/^\.\//, '').trim();
  if (!rel || rel.includes('\0') || rel.startsWith('/') || path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) throw new Error('허용되지 않은 파일 경로입니다.');
  const parts = rel.split('/');
  if (parts.some(part => part === '..' || part === '.' || part === '') || parts.some(part => part.toLowerCase() === '.git')) throw new Error('허용되지 않은 파일 경로입니다.');
  return rel;
}

// `git cat-file blob <ref>:<path>`의 앞 cap 바이트(넘치면 멈춘다). 인자 배열로만 실행한다.
function gitBlobBytes(root, spec, cap) {
  return new Promise((resolve, reject) => {
    const { spawn } = require('node:child_process');
    const child = spawn('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', root, 'cat-file', 'blob', spec],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let length = 0;
    let stopped = false;
    let stderr = '';
    const timer = setTimeout(() => { stopped = true; child.kill(); reject(new Error('git 응답 시간이 초과되었습니다.')); }, 60000);
    child.stdout.on('data', chunk => {
      if (stopped) return;
      const room = cap - length;
      if (chunk.length >= room) {
        chunks.push(chunk.subarray(0, room));
        length += room;
        stopped = true;
        clearTimeout(timer);
        child.kill();
        resolve(Buffer.concat(chunks, length));
        return;
      }
      chunks.push(chunk);
      length += chunk.length;
    });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-1000); });
    child.on('error', error => { clearTimeout(timer); if (!stopped) reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (stopped) return;
      if (code === 0) resolve(Buffer.concat(chunks, length));
      else reject(new Error(stderr.trim().split('\n')[0] || 'Git에서 파일을 읽지 못했습니다.'));
    });
  });
}

// F2 git-blob: 그 ref의 파일 바이트. 결과 형식은 files-read-bytes와 같다({ bytes, mime, size, mtime, kind, path }).
async function gitBlob(cwd, ref, relative, options) {
  const root = await repoRoot(cwd);
  if (!root) throw new Error('Git 저장소가 아닙니다.');
  const name = blobPath(relative);
  const checked = await allowedRef(root, ref);
  const spec = checked + ':' + name;
  let type;
  try { type = (await git(root, ['cat-file', '-t', spec])).trim(); }
  catch { throw new Error('그 시점에는 이 파일이 없습니다.'); }
  if (type !== 'blob') throw new Error('파일이 아닙니다.');
  const size = Number((await git(root, ['cat-file', '-s', spec])).trim());
  const mtime = Number((await git(root, ['log', '-1', '--format=%ct', checked]).catch(() => '')).trim()) * 1000 || null;
  const head = await gitBlobBytes(root, spec, Math.min(size, 8192));
  const result = await files.byteResult(name, size, mtime, head, count => gitBlobBytes(root, spec, count), options);
  return { ...result, ref: checked };
}

// ── G4c 헝크·줄 단위 스테이징(git-apply-patch) ─────────────────────────────
// 렌더러가 만든 patch(파일 하나)를 받는다. 받는 선택은 cached(인덱스에)와 reverse(거꾸로) 두 가지뿐이다.
// patch 머리는 diff --git·index·---·+++만, 몸은 헝크 줄만 허용하고, 경로는 저장소 안 상대 경로인지 다시 본다.
// git apply --check를 통과해야 적용한다. 작업 트리를 바꾸는 적용(버리기)은 먼저 자동 백업을 만든다.
const PATCH_LIMIT = 4 * 1024 * 1024;

// git이 따옴표로 감싼 경로("a/\355\225\234.txt")를 푼다.
function unquotePatchPath(text) {
  if (!text.startsWith('"')) return text;
  if (!text.endsWith('"') || text.length < 2) throw new Error('patch 경로를 읽을 수 없습니다.');
  const bytes = [];
  const body = text.slice(1, -1);
  const escapes = { n: 10, t: 9, r: 13, '"': 34, '\\': 92, a: 7, b: 8, f: 12, v: 11 };
  for (let index = 0; index < body.length; index++) {
    const char = body[index];
    if (char !== '\\') { bytes.push(...Buffer.from(char, 'utf8')); continue; }
    const octal = /^[0-7]{3}/.exec(body.slice(index + 1));
    if (octal) { bytes.push(parseInt(octal[0], 8)); index += 3; continue; }
    const next = body[++index];
    if (!(next in escapes)) throw new Error('patch 경로를 읽을 수 없습니다.');
    bytes.push(escapes[next]);
  }
  return Buffer.from(bytes).toString('utf8');
}

function safeRelative(rel) {
  return typeof rel === 'string' && rel && !rel.includes('\\') && !rel.includes('\0') && !path.isAbsolute(rel) && !/^[a-zA-Z]:/.test(rel) &&
    !rel.split('/').some(part => part === '..' || part === '.' || part === '') && rel.split('/')[0].toLowerCase() !== '.git';
}

// patch를 검사하고 대상 파일의 상대 경로를 돌려준다.
function checkPatch(patch) {
  if (typeof patch !== 'string' || !patch || patch.length > PATCH_LIMIT) throw new Error('patch가 없거나 너무 큽니다.');
  const lines = patch.split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (!lines[0]?.startsWith('diff --git ')) throw new Error('patch 형식이 아닙니다.');
  let from;
  let to;
  let hunks = 0;
  let inBody = false;
  for (const [index, line] of lines.entries()) {
    if (!inBody) {
      if (line.startsWith('diff --git ')) { if (index !== 0) throw new Error('파일 하나의 patch만 적용합니다.'); continue; }
      if (/^index [0-9a-f]+\.\.[0-9a-f]+( [0-7]{6})?\r?$/.test(line)) continue;
      if (line.startsWith('--- ')) { from = line.slice(4).replace(/\r$/, ''); continue; }
      if (line.startsWith('+++ ')) { to = line.slice(4).replace(/\r$/, ''); continue; }
      if (line.startsWith('@@ ')) inBody = true;
      else throw new Error('허용하지 않는 patch 머리입니다: ' + line.slice(0, 40));
    }
    if (line.startsWith('diff --git ')) throw new Error('파일 하나의 patch만 적용합니다.');
    if (line.startsWith('@@ ')) {
      if (!/^@@ -\d+(,\d+)? \+\d+(,\d+)? @@/.test(line)) throw new Error('헝크 머리를 읽을 수 없습니다.');
      hunks++;
      continue;
    }
    if (!/^[ +\-\\]/.test(line)) throw new Error('헝크 줄이 아닙니다.');
  }
  if (!hunks || from === undefined || to === undefined) throw new Error('적용할 변경이 없습니다.');
  const fromPath = unquotePatchPath(from);
  const toPath = unquotePatchPath(to);
  if (!fromPath.startsWith('a/') || !toPath.startsWith('b/') || fromPath.slice(2) !== toPath.slice(2)) throw new Error('같은 파일의 수정 patch만 적용합니다.');
  const rel = toPath.slice(2);
  if (!safeRelative(rel)) throw new Error('허용되지 않은 파일 경로입니다.');
  return rel;
}

function gitWithInput(root, args, input, timeout = 20000) {
  const { spawn } = require('node:child_process');
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', root, ...args], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill(), timeout);
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(Object.assign(new Error(stderr.trim() || 'git apply가 실패했습니다.'), { stderr, code }));
    });
    child.stdin.end(input);
  });
}

async function gitApplyPatch(cwd, patch, options) {
  const root = await repoRoot(cwd);
  if (!root) throw new Error('Git 저장소가 아닙니다.');
  const rel = checkPatch(patch);
  const full = path.resolve(root, rel);
  const relCheck = path.relative(root, full);
  if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) throw new Error('저장소 밖 파일입니다.');
  // 실제 경로가 저장소 밖(링크)으로 나가면 거절한다. 지운 파일은 없을 수 있다.
  try {
    const [realRoot, realFile] = await Promise.all([fs.realpath(root), fs.realpath(full)]);
    const realRel = path.relative(realRoot, realFile);
    if (realRel.startsWith('..') || path.isAbsolute(realRel)) throw new Error('저장소 밖 파일입니다.');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const cached = options?.cached === true;
  const reverse = options?.reverse === true;
  const flags = [...(cached ? ['--cached'] : []), ...(reverse ? ['--reverse'] : [])];
  try { await gitWithInput(root, ['apply', '--check', ...flags, '-'], patch); }
  catch (error) { throw new Error('patch를 적용할 수 없습니다(파일이 그사이 바뀌었을 수 있습니다): ' + String(error.message).split('\n')[0]); }
  let backupRef = null;
  if (!cached) {
    try { backupRef = (await checkpoints.createCheckpoint(root, DISCARD_TASK_ID, rel))?.ref ?? null; } catch {}
  }
  await gitWithInput(root, ['apply', ...flags, '-'], patch);
  return { ok: true, file: rel, cached, reverse, backupRef, backupTaskId: DISCARD_TASK_ID, root };
}

module.exports = context => {
  const { handle } = context;
  handle('git-apply-patch', (cwd, patch, options) => gitApplyPatch(cwd, patch, options));
  handle('git-blob', (cwd, ref, relative, options) => gitBlob(cwd, ref, relative, options));
  handle('git-branches', cwd => gitBranches(cwd));
  handle('git-checkout', (cwd, options) => gitCheckout(cwd, options));
  handle('git-fetch', cwd => gitFetch(cwd));
  handle('git-pull-ff', cwd => gitPullFf(cwd));
  handle('git-discard', (cwd, file, kind) => gitDiscard(cwd, file, kind));
  handle('git-stash-list', cwd => gitStashList(cwd));
  handle('git-stash-push', (cwd, options) => gitStashPush(cwd, options));
  handle('git-stash-pop', (cwd, ref) => gitStashAction(cwd, 'pop', ref));
  handle('git-stash-apply', (cwd, ref) => gitStashAction(cwd, 'apply', ref));
  handle('git-stash-drop', (cwd, ref) => gitStashAction(cwd, 'drop', ref));
  handle('git-repo-prs', cwd => gitRepoPrs(cwd));
  handle('git-shortstat', cwd => gitShortstat(cwd));
  handle('git-project-summary', cwd => gitProjectSummary(cwd));
  handle('git-branch-commits', (cwd, base) => gitBranchCommits(cwd, base));
  handle('git-undo-last-commit', cwd => gitUndoLastCommit(cwd));
};

module.exports.allowedRef = allowedRef;
module.exports.blobPath = blobPath;
module.exports.gitBlob = gitBlob;
module.exports.gitBranches = gitBranches;
module.exports.gitCheckout = gitCheckout;
module.exports.gitDiscard = gitDiscard;
module.exports.gitStashList = gitStashList;
module.exports.gitStashPush = gitStashPush;
module.exports.gitStashAction = gitStashAction;
module.exports.gitShortstat = gitShortstat;
module.exports.gitProjectSummary = gitProjectSummary;
module.exports.parsePorcelainV2Status = parsePorcelainV2Status;
module.exports.parseShortstat = parseShortstat;
module.exports.summarizeRollup = summarizeRollup;
module.exports.gitApplyPatch = gitApplyPatch;
module.exports.checkPatch = checkPatch;
