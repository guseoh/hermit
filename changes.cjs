const { execFile, spawn } = require('node:child_process');
const { StringDecoder } = require('node:string_decoder');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const path = require('node:path');
const worktreeSetup = require('./main/worktree-setup.cjs');
const { runGit } = require('./main/git-read.cjs');
const { changeTotals, countNewFiles, parseNumstat } = require('./main/change-totals.cjs');
const { createRepoPaths } = require('./main/repo-paths.cjs');
const exec = promisify(execFile);
const limit = 2 * 1024 * 1024;

async function git(cwd, args, timeout = 10000, env = {}) {
  return runGit(args, async () => (await exec('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', cwd, ...args], {
    env: { ...process.env, GIT_LITERAL_PATHSPECS: '1', ...env },
    windowsHide: true, timeout, maxBuffer: limit
  })).stdout);
}

/** 작업 트리 최상위와 git 폴더. 저장소가 아니면 git의 오류를 던진다. */
const { locate } = createRepoPaths(git);

async function githubRepository(cwd) {
  if (!cwd) return null;
  let origin;
  try { origin = (await git(cwd, ['remote', 'get-url', 'origin'])).trim(); }
  catch (error) {
    if (/not a git repository|no such remote/i.test(error.stderr ?? '')) return null;
    throw error;
  }
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(origin);
  if (!match) return null;
  return match[1] + '/' + match[2];
}

async function gh(cwd, repository, args) {
  return (await exec('gh', [...args, '--repo', 'github.com/' + repository], {
    cwd, windowsHide: true, timeout: 15000, maxBuffer: limit,
    env: { ...process.env, GH_PROMPT_DISABLED: '1' }
  })).stdout;
}

async function pullRequests(cwd, state = 'open', scope = 'all') {
  if (!['open', 'closed', 'merged', 'all'].includes(state) ||
      !['all', 'mine', 'branch', 'review'].includes(scope)) throw new Error('잘못된 PR 필터입니다.');
  const repository = await githubRepository(cwd);
  if (!repository) return null;
  try {
    const args = ['pr', 'list', '--state', state, '--limit', '30', '--json',
      'number,title,headRefName,headRefOid,isDraft,state,author,reviewDecision,updatedAt,url'];
    if (scope === 'mine') args.push('--author', '@me');
    if (scope === 'review') args.push('--search', 'review-requested:@me');
    if (scope === 'branch') {
      const branch = (await git(cwd, ['branch', '--show-current'])).trim();
      if (!branch) return { repository, pulls: [], error: '현재 작업 폴더에서 브랜치를 확인할 수 없습니다.' };
      args.push('--head=' + branch);
    }
    return { repository, pulls: JSON.parse(await gh(cwd, repository, args)) };
  } catch (error) {
    if (error.code === 'ENOENT') return { repository, error: 'GitHub CLI(gh)를 설치하면 PR을 조회할 수 있습니다.' };
    if (/gh auth login|not logged|401|bad credentials/i.test(error.stderr ?? '')) {
      return { repository, error: '터미널에서 gh auth login으로 로그인한 뒤 새로고침하세요.' };
    }
    return { repository, error: 'PR을 가져오지 못했습니다. 저장소 접근 권한과 네트워크를 확인하세요.' };
  }
}

// patch: false = 상세 JSON, true = 커밋별 패치(mbox), 'combined' = 파일마다 한 번씩 나오는 통합 diff(PR 탭이 파일 위치로 이동할 때 쓴다).
// expected: 부른 쪽이 아는 저장소(owner/name). cwd의 origin과 다르면 다른 저장소의 같은 번호 PR을 보여 주지 않도록 거절한다.
/**
 * @param {string} cwd
 * @param {number} number
 * @param {boolean | 'combined'} [patch]
 * @param {string | null} [expected]
 */
async function pullDetails(cwd, number, patch = false, expected) {
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('잘못된 PR 번호입니다.');
  if (![false, true, 'combined'].includes(patch)) throw new Error('잘못된 PR 보기 형식입니다.');
  const repository = await githubRepository(cwd);
  if (!repository) throw new Error('GitHub origin을 확인할 수 없습니다.');
  if (expected !== undefined && expected !== null &&
      (typeof expected !== 'string' || expected.toLowerCase() !== repository.toLowerCase())) {
    throw new Error('작업 폴더의 저장소(' + repository + ')가 PR 저장소와 다릅니다.');
  }
  const args = patch === 'combined' ? ['pr', 'diff', String(number), '--color', 'never'] :
    patch ? ['pr', 'diff', String(number), '--patch', '--color', 'never'] :
    ['pr', 'view', String(number), '--json',
      'number,url,isDraft,title,body,author,baseRefName,headRefName,state,reviewDecision,additions,deletions,updatedAt,files,reviews,statusCheckRollup'];
  try {
    const output = await gh(cwd, repository, args);
    return patch ? output : JSON.parse(output);
  } catch (error) {
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error('PR이 표시할 수 있는 크기를 초과했습니다.');
    throw new Error('PR 상세 정보를 가져오지 못했습니다. GitHub 로그인과 저장소 접근 권한을 확인하세요.');
  }
}

async function commitDetails(cwd, hash) {
  if (typeof hash !== 'string' || !/^[a-f\d]{7,64}$/i.test(hash)) throw new Error('잘못된 커밋 해시입니다.');
  return git(cwd, ['show', '--format=fuller', '--stat', '--no-ext-diff', '--no-textconv', hash, '--']);
}

async function worktrees(cwd) {
  const output = await git(cwd, ['worktree', 'list', '--porcelain', '-z']);
  return output.split('\0\0').filter(Boolean).map(block => {
    const fields = block.split('\0');
    const read = key => fields.find(field => field.startsWith(key + ' '))?.slice(key.length + 1);
    return { path: read('worktree'), branch: read('branch')?.replace(/^refs\/heads\//, ''),
      head: read('HEAD'), bare: fields.includes('bare'), prunable: fields.some(field => /^prunable(?: |$)/.test(field)) };
  });
}

async function createWorktree(cwd, directory, branch) {
  if (typeof directory !== 'string' || !/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i.test(directory) ||
      typeof branch !== 'string' || !branch || branch.startsWith('-') || branch.includes('@{')) {
    throw new Error('절대 경로와 새 브랜치 이름을 입력하세요.');
  }
  await git(cwd, ['check-ref-format', '--branch', branch]);
  const destination = path.resolve(directory);
  await git(cwd, ['worktree', 'add', '-b', branch, '--', destination, 'HEAD']);
  return destination;
}

const samePath = (first, second) => path.resolve(first).toLowerCase() === path.resolve(second).toLowerCase();
const gitMessage = error => (error.stderr || error.message || '').trim().split(/\r?\n/).at(-1);

function taskSlug(name) {
  const slug = String(name).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');
  return slug || 'task';
}

// 작업 하나에 브랜치 하나와 worktree 하나를 만든다. 경로와 브랜치 이름은 렌더러가 아니라 여기서 정한다.
// 위치: <저장소 부모>/<저장소 이름>.worktrees/<slug>-<id 앞 8자>, 브랜치: agent/<slug>-<id 앞 8자>
// start: 시작할 커밋이나 로컬 브랜치의 이름(없으면 지금 커밋). folder: cwd가 저장소의 하위 폴더였으면 새 worktree의 같은 하위 폴더.
async function createTaskWorktree(cwd, name, id, start) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new Error('작업 폴더가 올바르지 않습니다.');
  if (typeof name !== 'string' || !name.trim() || name.length > 80) throw new Error('작업 이름을 확인하세요.');
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id)) throw new Error('잘못된 작업 ID입니다.');
  let list;
  try { list = await worktrees(cwd); }
  catch (error) {
    if (/not a git repository/i.test(error.stderr ?? '')) throw new Error('Git 저장소가 아닌 폴더에서는 worktree를 만들 수 없습니다.');
    if (error.code === 'ENOENT') throw new Error('Git을 찾지 못했습니다.');
    throw error;
  }
  const main = list[0];
  if (!main?.path || main.bare) throw new Error('기본 worktree를 확인할 수 없습니다.');
  const root = path.resolve(main.path);
  const from = start && !/^[a-f0-9]{40,64}$/.test(start) ? String(start) : '';
  if (from) await git(cwd, ['check-ref-format', 'refs/heads/' + from]).catch(() => { throw new Error('시작할 브랜치 이름이 올바르지 않습니다.'); });
  const head = (await git(cwd, ['rev-parse', '--verify', '--quiet', (from ? 'refs/heads/' + from : start || 'HEAD') + '^{commit}']).catch(() => '')).trim();
  if (!head && from) throw new Error('시작할 브랜치를 찾지 못했습니다: ' + from);
  if (!head) throw new Error('커밋이 하나 이상 있어야 worktree를 만들 수 있습니다.');
  const base = from || (await git(cwd, ['branch', '--show-current'])).trim() || head.slice(0, 8);
  const suffix = taskSlug(name) + '-' + id.slice(0, 8).toLowerCase();
  const branch = 'agent/' + suffix;
  const directory = path.join(path.dirname(root), path.basename(root) + '.worktrees', suffix);
  await git(cwd, ['check-ref-format', '--branch', branch]);
  if (list.some(entry => entry.branch === branch || (entry.path && samePath(entry.path, directory)))) {
    throw new Error('같은 이름의 worktree가 이미 있습니다.');
  }
  try { await fs.access(directory); throw new Error('worktree 폴더가 이미 있습니다: ' + directory); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  await fs.mkdir(path.dirname(directory), { recursive: true });
  try { await git(cwd, ['worktree', 'add', '-b', branch, '--', directory, head], 120000); }
  catch (error) { throw new Error('worktree를 만들지 못했습니다: ' + gitMessage(error)); }
  // 커밋된 파일이 없는 하위 폴더는 새 worktree에 없다.
  const inner = path.join(directory, (await git(cwd, ['rev-parse', '--show-prefix'])).trim());
  const folder = await fs.access(inner).then(() => path.resolve(inner), () => directory);
  return { root, path: directory, folder, branch, base, head };
}

// createTaskWorktree가 만든 worktree만 지운다. 변경이 남아 있으면 force 없이는 지우지 않는다.
// 브랜치는 기준 브랜치(base, 없으면 원래 저장소의 현재 브랜치)에 들어간 경우에만 지우고, 아니면 남겨 둔다.
async function removeWorktree(directory, branch, force = false, base) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory) || typeof branch !== 'string' ||
      !/^agent\/[a-z0-9-]+-[0-9a-f]{8}$/.test(branch) || typeof force !== 'boolean' ||
      (base !== undefined && base !== null && (typeof base !== 'string' || base.length > 250))) {
    throw new Error('정리할 worktree 정보가 올바르지 않습니다.');
  }
  const target = path.resolve(directory);
  const container = path.dirname(target);
  if (!container.toLowerCase().endsWith('.worktrees') || path.basename(target) !== branch.slice('agent/'.length)) {
    throw new Error('Hermit이 만든 worktree만 정리할 수 있습니다.');
  }
  const root = path.join(path.dirname(container), path.basename(container).slice(0, -'.worktrees'.length));
  const list = await worktrees(root);
  if (!list[0]?.path || !samePath(list[0].path, root)) throw new Error('원래 저장소를 찾지 못했습니다.');
  const entry = list.slice(1).find(item => item.path && samePath(item.path, target));
  let removed = false;
  let backup = null;
  const inUse = 'worktree 폴더를 사용 중입니다. 그 폴더의 터미널·편집기를 닫고 다시 시도하세요.';
  // 방금 닫은 터미널·에이전트 프로세스가 끝날 때까지 잠깐 잠길 수 있어 몇 번 다시 시도한다.
  const removeLeftover = async () => {
    // 남은 폴더에 정션이 있으면 링크만 먼저 뗀다. 따라 들어가 원본(node_modules 등)을 지우지 않게.
    await worktreeSetup.detachOuterLinks(target);
    try { await fs.rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
    catch (error) {
      throw new Error(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(error.code) ? inUse : 'worktree 폴더를 지우지 못했습니다: ' + error.message);
    }
    removed = true;
  };
  if (!entry) {
    // git 목록에서는 빠졌지만 폴더가 남은 경우: 이전 정리가 잠긴 파일 때문에 중간에 멈춘 것이다.
    await git(root, ['worktree', 'prune']);
    const left = await fs.readdir(target).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (left?.length && !force) return { dirty: left.length };
    if (left) await removeLeftover();
  } else {
    if (entry.branch !== branch) throw new Error('worktree의 브랜치가 작업 정보와 다릅니다.');
    if (!entry.prunable) {
      // 공유 정션(예: node_modules)은 변경으로 세지 않는다.
      const { links } = await worktreeSetup.findOuterLinks(target);
      const dirty = worktreeSetup.withoutLinks((await git(target, ['status', '--porcelain', '-z', '--untracked-files=normal']))
        .split('\0').filter(Boolean), links).length;
      if (dirty && !force) return { dirty };
      // 변경을 버리고 정리: 지우기 전에 작업 폴더 전체를 백업 ref로 남긴다(실패하면 지우지 않는다).
      if (dirty) backup = (await require('./checkpoints.cjs').backupWorktree(target, branch.slice('agent/'.length))).ref;
    }
    // git worktree remove는 정션을 따라 들어가 원본 내용까지 지운다. 링크만 먼저 떼고, 실패하면 되돌린다.
    const { detached } = await worktreeSetup.detachOuterLinks(target);
    try {
      await git(root, ['worktree', 'remove', ...(force ? ['--force'] : []), '--', target], 60000);
      removed = true;
    } catch (error) {
      const message = gitMessage(error);
      const listed = (await worktrees(root)).some(item => item.path && samePath(item.path, target));
      if (listed) {
        await worktreeSetup.restoreLinks(detached);
        throw new Error(/permission denied|being used|busy|resource|invalid argument/i.test(message)
          ? inUse : 'worktree를 지우지 못했습니다: ' + message);
      }
      // git은 등록을 지웠지만 잠긴 파일 때문에 폴더만 남았다. 변경 확인은 위에서 끝났으니 남은 폴더를 지운다.
      await git(root, ['worktree', 'prune']);
      await removeLeftover();
    }
  }
  let branchDeleted = false;
  let mergedPullRequest = null;
  const hasBranch = name => git(root, ['show-ref', '--verify', '--quiet', 'refs/heads/' + name]).then(() => true, () => false);
  const exists = await hasBranch(branch);
  if (exists) {
    // git branch -d는 upstream이 있으면 "upstream에 병합됨"(=푸시만 됨)도 병합으로 보고 지운다.
    // 그래서 기준 브랜치에 실제로 들어갔는지(조상인지) 직접 확인한 뒤에만 지운다.
    const candidates = [base, list[0].branch].filter(name => typeof name === 'string' && name && name !== branch);
    let target = null;
    for (const name of candidates) {
      const valid = await git(root, ['check-ref-format', '--branch', name]).then(() => true, () => false);
      if (valid && await hasBranch(name)) { target = name; break; }
    }
    let merged = !!target && await git(root, ['merge-base', '--is-ancestor', 'refs/heads/' + branch, 'refs/heads/' + target])
      .then(() => true, () => false);
    // squash·rebase 병합은 조상 관계가 남지 않는다. GitHub에서 병합된 PR의 head가 로컬 브랜치 끝과 같으면 병합된 것으로 본다.
    if (!merged) {
      mergedPullRequest = await mergedPullRequestFor(root, branch);
      merged = !!mergedPullRequest;
    }
    if (merged) branchDeleted = await git(root, ['branch', '-D', '--', branch]).then(() => true, () => false);
  }
  return { removed, branchDeleted, branchKept: exists && !branchDeleted, branch, mergedPullRequest, backup };
}

// 이 브랜치로 병합된 GitHub PR 중 head 커밋이 로컬 브랜치 끝과 같은 것. gh가 없거나 로그인 전이면 null.
async function mergedPullRequestFor(root, branch, run = gh) {
  try {
    const repository = await githubRepository(root);
    if (!repository) return null;
    const head = (await git(root, ['rev-parse', 'refs/heads/' + branch])).trim();
    const output = await run(root, repository, ['pr', 'list', '--head', branch, '--state', 'merged', '--limit', '10', '--json', 'number,headRefOid,mergedAt,url']);
    const pulls = JSON.parse(output || '[]');
    const match = pulls.find(pull => pull.headRefOid === head);
    return match ? { number: match.number, url: match.url, mergedAt: match.mergedAt } : null;
  } catch { return null; }
}

async function fileHistory(cwd, name) {
  const { root } = await locate(cwd);
  const output = await git(root, ['log', '--follow', '--max-count=20', '--format=%h%x00%an%x00%as%x00%s', '--', name]);
  return output.trimEnd().split('\n').filter(Boolean).map(line => {
    const [hash, author, date, subject] = line.split('\0');
    return { hash, author, date, subject };
  });
}

async function lineBlame(cwd, name, line) {
  if (!Number.isSafeInteger(line) || line < 1 || line > 10000000) throw new Error('잘못된 줄 번호입니다.');
  const { root } = await locate(cwd);
  const output = (await git(root, ['blame', '--line-porcelain', '-L', line + ',' + line, '--', name])).split(/\r?\n/);
  const hash = output[0].split(' ')[0];
  if (/^0+$/.test(hash)) return null;
  const find = key => output.find(value => value.startsWith(key + ' '))?.slice(key.length + 1);
  return { hash: hash.slice(0, 8), author: find('author'), time: Number(find('author-time')), subject: find('summary') };
}

async function status(cwd, selected) {
  let root;
  try { ({ root } = await locate(cwd)); }
  catch (error) {
    if (/not a git repository/i.test(error.stderr ?? '')) return { root: null, files: [] };
    throw error;
  }
  const records = (await git(root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'])).split('\0');
  let branch = '';
  let head = '';
  let upstream = null;
  let ahead = 0;
  let behind = 0;
  const files = [];
  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    if (record.startsWith('# branch.oid ')) head = record.slice(13);
    if (record.startsWith('# branch.head ')) branch = record.slice(14);
    if (record.startsWith('# branch.upstream ')) upstream = record.slice(18);
    if (record.startsWith('# branch.ab ')) [ahead, behind] = record.slice(12).split(' ').map(value => Math.abs(Number(value)));
    if (record.startsWith('? ')) files.push({ name: record.slice(2), kind: 'new' });
    const type = record[0];
    if (!['1', '2', 'u'].includes(type)) continue;
    const columns = type === '1' ? 8 : type === '2' ? 9 : 10;
    const parts = record.split(' ', columns);
    const name = record.slice(parts.join(' ').length + 1);
    const from = type === '2' ? records[++index] : undefined;
    const [staged, unstaged] = parts[1];
    if (type === 'u') files.push({ name, kind: 'conflict' });
    else {
      if (staged !== '.') files.push({ name, from, kind: 'staged', code: staged });
      if (unstaged !== '.') files.push({ name, from, kind: 'unstaged', code: unstaged });
    }
  }
  // Added/removed line counts per file, as shown next to each entry in the changes list.
  // 바뀐 것이 없는 쪽은 셀 것도 없으므로 git을 띄우지 않는다.
  const has = kind => files.some(file => file.kind === kind);
  if (has('staged') || has('unstaged')) {
    const count = (kind, args) => (has(kind) ? git(root, ['diff', ...args, '--numstat', '-z', '--no-ext-diff', '--no-textconv']).then(parseNumstat, () => new Map()) : new Map());
    const [staged, unstaged] = await Promise.all([count('staged', ['--cached']), count('unstaged', [])]);
    for (const file of files) {
      const stat = (file.kind === 'staged' ? staged : file.kind === 'unstaged' ? unstaged : null)?.get(file.name);
      if (stat) Object.assign(file, stat);
    }
  }
  await countNewFiles(root, files);
  const totals = await changeTotals(git, root, files);
  const snapshot = { root, branch, head, upstream, ahead, behind, files, totals };
  if (selected) {
    const entry = files.find(file => file.name === selected.name && file.kind === selected.kind);
    snapshot.patch = entry ? await diffEntry(root, entry) : '';
  }
  return snapshot;
}

// ── 스테이지·커밋·푸시·PR ─────────────────────────────────────────────
// 렌더러가 보낸 파일 이름은 지금 git status에 있는 항목과 맞을 때만 쓴다(임의 경로를 git에 넘기지 않는다).
// withRenameSource: 이름 바꾸기의 옛 경로도 넘길지. 스테이지 취소는 두 경로가 모두 필요하지만,
// 스테이지할 때는 옛 경로가 인덱스와 작업 트리 어디에도 없어서 git add가 실패한다.
async function chooseEntries(cwd, names, kinds, withRenameSource) {
  if (!Array.isArray(names) || !names.length || names.length > 5000 || names.some(name => typeof name !== 'string')) {
    throw new Error('파일을 선택하세요.');
  }
  const snapshot = await status(cwd);
  if (!snapshot.root) throw new Error('Git 저장소가 아닙니다.');
  const chosen = new Set();
  for (const name of names) {
    const entries = snapshot.files.filter(file => file.name === name && kinds.includes(file.kind));
    if (!entries.length) throw new Error('변경 목록이 바뀌었습니다. 목록을 새로고침하세요.');
    for (const entry of entries) { chosen.add(entry.name); if (withRenameSource && entry.from) chosen.add(entry.from); }
  }
  return { root: snapshot.root, paths: [...chosen] };
}

async function stage(cwd, names) {
  const { root, paths } = await chooseEntries(cwd, names, ['unstaged', 'new', 'conflict'], false);
  await git(root, ['add', '-A', '--', ...paths], 60000);
}

async function unstage(cwd, names) {
  const { root, paths } = await chooseEntries(cwd, names, ['staged'], true);
  const hasHead = await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(() => true, () => false);
  await git(root, hasHead ? ['restore', '--staged', '--', ...paths] : ['rm', '--cached', '-r', '-q', '--', ...paths], 60000);
}

async function stageAll(cwd) {
  const snapshot = await status(cwd);
  if (!snapshot.root) throw new Error('Git 저장소가 아닙니다.');
  await git(snapshot.root, ['add', '-A'], 60000);
}

const promptless = { ...process.env, GIT_LITERAL_PATHSPECS: '1', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
async function gitLong(cwd, args, timeout = 120000) {
  return (await exec('git', ['-c', 'core.fsmonitor=false', '-C', cwd, ...args], {
    env: promptless, windowsHide: true, timeout, maxBuffer: limit
  }));
}
const lastLines = (error, count = 6) => ((error.stderr || '') + (error.stdout || '')).trim().split(/\r?\n/).slice(-count).join('\n');

async function commit(cwd, message) {
  if (typeof message !== 'string' || !message.trim() || message.length > 20000) throw new Error('커밋 메시지를 입력하세요.');
  const snapshot = await status(cwd);
  if (!snapshot.root) throw new Error('Git 저장소가 아닙니다.');
  if (!snapshot.files.some(file => file.kind === 'staged')) throw new Error('스테이지한 변경이 없습니다.');
  if (snapshot.files.some(file => file.kind === 'conflict')) throw new Error('충돌을 먼저 해결하세요.');
  try { await gitLong(snapshot.root, ['commit', '--cleanup=strip', '-m', message.replace(/\r\n/g, '\n')]); }
  catch (error) { throw new Error('커밋하지 못했습니다.\n' + lastLines(error)); }
  const [hash, subject] = (await git(snapshot.root, ['log', '-1', '--format=%h%x00%s'])).trimEnd().split('\0');
  return { hash, subject };
}

async function push(cwd) {
  const snapshot = await status(cwd);
  if (!snapshot.root) throw new Error('Git 저장소가 아닙니다.');
  const branch = snapshot.branch;
  if (!branch || branch === '(detached)') throw new Error('브랜치에서만 푸시할 수 있습니다.');
  await git(snapshot.root, ['check-ref-format', '--branch', branch]);
  const remotes = (await git(snapshot.root, ['remote'])).split(/\r?\n/);
  if (!remotes.includes('origin')) throw new Error('origin 원격 저장소가 없습니다.');
  const args = snapshot.upstream ? ['push'] : ['push', '--set-upstream', 'origin', '--', branch];
  try { await gitLong(snapshot.root, args, 180000); }
  catch (error) {
    if (/rejected|non-fast-forward|fetch first/i.test(lastLines(error))) {
      throw new Error('원격 브랜치에 새 커밋이 있어 푸시가 거부되었습니다. 먼저 pull 하세요.');
    }
    if (/authentication|could not read username|permission denied|403/i.test(lastLines(error))) {
      throw new Error('원격 저장소 인증에 실패했습니다. 터미널에서 git push로 한 번 로그인하세요.');
    }
    throw new Error('푸시하지 못했습니다.\n' + lastLines(error));
  }
  return { branch, upstream: snapshot.upstream ?? 'origin/' + branch };
}

// PR 만들기 전에 보여 줄 정보: 기본 브랜치, 이미 열린 PR, 제목·본문 초안(브랜치의 커밋 목록).
async function pullRequestDraft(cwd) {
  const snapshot = await status(cwd);
  if (!snapshot.root) throw new Error('Git 저장소가 아닙니다.');
  const repository = await githubRepository(snapshot.root);
  if (!repository) throw new Error('GitHub origin이 있는 저장소에서만 PR을 만들 수 있습니다.');
  let base = 'main';
  // gh repo view는 --repo를 받지 않으므로(gh() 래퍼가 붙인다) 저장소를 위치 인자로 넘긴다.
  try {
    const { stdout } = await exec('gh', ['repo', 'view', repository, '--json', 'defaultBranchRef'], {
      cwd: snapshot.root, windowsHide: true, timeout: 15000, maxBuffer: limit, env: { ...process.env, GH_PROMPT_DISABLED: '1' }
    });
    base = JSON.parse(stdout).defaultBranchRef?.name || base;
  }
  catch (error) { if (error.code === 'ENOENT') throw new Error('GitHub CLI(gh)를 설치하면 PR을 만들 수 있습니다.'); }
  let existing = null;
  try {
    const found = JSON.parse(await gh(snapshot.root, repository, ['pr', 'list', '--head', snapshot.branch, '--state', 'open', '--json', 'number,url,title']));
    existing = found[0] ?? null;
  } catch { /* 조회 실패는 만들 때 다시 확인된다. */ }
  const range = 'origin/' + base + '..HEAD';
  const log = await git(snapshot.root, ['log', '--format=%s%x00%b%x01', '--max-count=50', range]).catch(() => '');
  const commits = log.split('\x01').map(entry => entry.trim()).filter(Boolean).map(entry => {
    const [subject, body] = entry.split('\0');
    return { subject: subject.trim(), body: (body ?? '').trim() };
  });
  const title = commits.length === 1 ? commits[0].subject : commits.at(-1)?.subject ?? snapshot.branch;
  const body = commits.length === 1 ? commits[0].body : commits.map(entry => '- ' + entry.subject).reverse().join('\n');
  return { repository, branch: snapshot.branch, base, existing, title, body, pushed: !!snapshot.upstream && !snapshot.ahead, ahead: snapshot.ahead };
}

async function createPullRequest(cwd, request) {
  const { title, body = '', base, draft = false } = request ?? {};
  if (typeof title !== 'string' || !title.trim() || title.length > 256) throw new Error('PR 제목을 입력하세요.');
  if (typeof body !== 'string' || body.length > 60000) throw new Error('PR 본문이 너무 깁니다.');
  if (typeof base !== 'string' || !base || base.startsWith('-') || typeof draft !== 'boolean') throw new Error('기준 브랜치를 확인하세요.');
  const snapshot = await status(cwd);
  if (!snapshot.root) throw new Error('Git 저장소가 아닙니다.');
  await git(snapshot.root, ['check-ref-format', '--branch', base]);
  if (snapshot.branch === base) throw new Error('기준 브랜치와 다른 브랜치에서 PR을 만드세요.');
  if (!snapshot.upstream || snapshot.ahead) throw new Error('먼저 브랜치를 푸시하세요.');
  const repository = await githubRepository(snapshot.root);
  if (!repository) throw new Error('GitHub origin을 확인할 수 없습니다.');
  const args = ['pr', 'create', '--title', title.trim(), '--body', body, '--base', base, '--head', snapshot.branch];
  if (draft) args.push('--draft');
  try {
    const output = await gh(snapshot.root, repository, args);
    const url = output.trim().split(/\r?\n/).findLast(line => /^https:\/\/github\.com\//.test(line));
    return { url: url ?? null, repository, number: Number(/\/pull\/(\d+)/.exec(url ?? '')?.[1]) || null };
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('GitHub CLI(gh)를 설치하면 PR을 만들 수 있습니다.');
    const message = lastLines(error);
    if (/already exists/i.test(message)) throw new Error('이 브랜치의 PR이 이미 있습니다.');
    if (/gh auth login|not logged|401|bad credentials/i.test(message)) throw new Error('터미널에서 gh auth login으로 로그인하세요.');
    throw new Error('PR을 만들지 못했습니다.\n' + message);
  }
}

// 이 저장소가 허용하는 병합 방식. 읽지 못하면 셋 다 돌려주고 GitHub가 판단하게 한다.
const mergeMethods = ['squash', 'merge', 'rebase'];
async function pullRequestMergeMethods(cwd) {
  const root = (await status(cwd)).root;
  const repository = root && await githubRepository(root);
  if (!repository) throw new Error('GitHub origin을 확인할 수 없습니다.');
  try {
    const { stdout } = await exec('gh', ['api', 'repos/' + repository, '--jq', '[.allow_squash_merge,.allow_merge_commit,.allow_rebase_merge]'], {
      cwd: root, windowsHide: true, timeout: 15000, maxBuffer: limit, env: { ...process.env, GH_PROMPT_DISABLED: '1' }
    });
    const allowed = JSON.parse(stdout);
    const list = mergeMethods.filter((_, index) => allowed[index] === true);
    return list.length ? list : mergeMethods;
  } catch { return mergeMethods; }
}

const pullModel = () => import('./renderer/core/pull-model.mjs');
const mergeFields = 'number,state,headRefOid,baseRefName,isDraft,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup';
// 병합 직전의 PR을 GitHub에서 새로 읽는다. 충돌 여부는 물어본 뒤에야 셈하기 시작하므로 몇 번 더 묻는다.
async function freshPull(root, repository, number, { run, wait }) {
  const { normalizeCheck, pullFromFeedback, mergeUnsettled } = await pullModel();
  for (let left = 3; ; left--) {
    const view = JSON.parse(await run(root, repository, ['pr', 'view', String(number), '--json', mergeFields]));
    const pull = pullFromFeedback({ number: view.number, state: view.state, head: view.headRefOid, base: view.baseRefName, isDraft: view.isDraft, mergeable: view.mergeable, mergeState: view.mergeStateStatus, reviewDecision: view.reviewDecision, checks: (view.statusCheckRollup ?? []).map(normalizeCheck), checksUnknown: !Array.isArray(view.statusCheckRollup) });
    if (left <= 1 || pull.state !== 'OPEN' || !mergeUnsettled(pull)) return pull;
    await wait(1500);
  }
}

// PR 병합. 보호 규칙과 권한은 GitHub가 막는다(--admin·자동 병합은 쓰지 않는다). 화면에서 확인한 커밋과 다르면 병합하지 않고, 브랜치도 지우지 않는다.
// 화면의 판단은 오래됐을 수 있으므로 여기서 새로 읽어 같은 규칙(pull-model)으로 한 번 더 본다.
async function mergePullRequest(cwd, request, { run = gh, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const { number, method, head } = request ?? {};
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('PR 번호를 확인하세요.');
  if (!mergeMethods.includes(method)) throw new Error('병합 방식을 확인하세요.');
  if (!/^[0-9a-f]{40}$/.test(String(head ?? ''))) throw new Error('PR의 최신 커밋을 확인하지 못했습니다. 잠시 뒤 다시 하세요.');
  const root = (await status(cwd)).root;
  if (!root) throw new Error('Git 저장소가 아닙니다.');
  const repository = await githubRepository(root);
  if (!repository) throw new Error('GitHub origin을 확인할 수 없습니다.');
  let blocker = '';
  try {
    blocker = (await pullModel()).mergeBlocker(await freshPull(root, repository, number, { run, wait }), head);
    if (!blocker) await run(root, repository, ['pr', 'merge', String(number), '--' + method, '--match-head-commit', head]);
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('GitHub CLI(gh)를 설치하면 PR을 병합할 수 있습니다.');
    const message = lastLines(error);
    if (/gh auth login|not logged|401|bad credentials/i.test(message)) throw new Error('터미널에서 gh auth login으로 로그인하세요.');
    if (/head (?:branch|commit|sha)|match/i.test(message) && /modified|mismatch|expected/i.test(message)) throw new Error('확인한 뒤에 새 커밋이 올라왔습니다. 검사를 다시 확인하세요.');
    throw new Error('PR을 병합하지 못했습니다.\n' + message);
  }
  if (blocker) throw new Error('병합하지 않았습니다. ' + blocker);
  return { repository, number };
}

// AI 커밋 메시지에 넘길 자료: staged diff(최대 60KB)와 최근 커밋 제목(형식·언어를 맞추기 위해).
// PR 초안용: 기준 브랜치 이후 커밋 제목·본문, 변경 요약, diff(앞 40KB).
async function pullRequestContext(cwd, base) {
  const { root } = await locate(cwd);
  const branch = (await git(root, ['branch', '--show-current'])).trim();
  const valid = await git(root, ['check-ref-format', '--branch', String(base ?? '')]).then(() => true, () => false);
  if (!branch || !valid) throw new Error('브랜치나 기준 브랜치를 확인할 수 없습니다.');
  const range = base + '...' + branch;
  const resolved = await git(root, ['rev-parse', '--verify', '--quiet', base]).then(() => range, () => 'origin/' + base + '...' + branch);
  const log = (await git(root, ['log', '--max-count=40', '--format=- %s%n%b', resolved.replace('...', '..')]).catch(() => '')).trim();
  const stat = await git(root, ['diff', '--stat', '--no-color', resolved]).catch(() => '');
  const { text: diff, truncated } = await gitHead(root, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-U2', resolved], 40000)
    .catch(() => ({ text: '', truncated: false }));
  return { root, branch, base, log, stat, diff, truncated };
}

async function commitContext(cwd) {
  const snapshot = await status(cwd);
  if (!snapshot.root) throw new Error('Git 저장소가 아닙니다.');
  if (!snapshot.files.some(file => file.kind === 'staged')) throw new Error('스테이지한 변경이 없습니다.');
  // diff 전체를 버퍼에 담으면 큰 변경에서 maxBuffer(2MB)를 넘어 실패하므로, 필요한 만큼만 읽고 git을 멈춘다.
  const stat = (await gitHead(snapshot.root, ['diff', '--cached', '--stat', '--no-color'], 20000)).text;
  const { text: diff, truncated } = await gitHead(snapshot.root, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '-U2'], 60000);
  const recent = await git(snapshot.root, ['log', '-10', '--format=%s']).catch(() => '');
  return { root: snapshot.root, branch: snapshot.branch, stat, diff, truncated, recent: recent.trim() };
}

// git 출력의 앞부분(최대 maxChars 글자)만 읽는다. 넘치면 git을 멈추고 truncated를 돌려준다.
function gitHead(cwd, args, maxChars) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', cwd, ...args], {
      env: { ...process.env, GIT_LITERAL_PATHSPECS: '1' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
    });
    const decoder = new StringDecoder('utf8');
    let text = '';
    let truncated = false;
    let stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('git 응답 시간이 초과되었습니다.')); }, 30000);
    child.stdout.on('data', chunk => {
      if (truncated) return;
      text += decoder.write(chunk);
      if (text.length > maxChars) {
        text = text.slice(0, maxChars);
        truncated = true;
        child.stdout.destroy();
        child.kill();
      }
    });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (truncated || code === 0) resolve({ text: truncated ? text : text + decoder.end(), truncated });
      else reject(Object.assign(new Error('git 실행 실패 (' + code + ')'), { stderr }));
    });
  });
}

// options.ignoreWhitespace(G4a): git diff -w. 이름 변경은 늘 감지한다(-M).
// options.binary(F9): true면 바이너리 파일은 문구 대신 binaryInfo 객체를, 'always'면 텍스트 파일(SVG 등)도 그 객체를 돌려준다.
// 바이너리 보기를 그리는 diff 탭만 이 값을 넘긴다(다른 호출은 예전처럼 문자열을 받는다).
async function diff(cwd, name, kind, options) {
  const { root, files } = await status(cwd);
  const entry = files.find(item => item.name === name && item.kind === kind);
  if (!entry) throw new Error('변경 목록이 바뀌었습니다. 목록을 새로고침하세요.');
  return diffEntry(root, entry, options);
}

// F9 바이너리 diff 정보: 처음에는 작업 트리 ↔ HEAD를 비교한다. 이전은 HEAD의 blob(이름이 바뀌었으면 옛 이름), 현재는 작업 트리 파일.
// status: added(HEAD에 없음) · deleted(작업 트리에 없음) · modified. 해시는 git blob id(앞 12자를 보인다).
async function binaryInfo(root, entry) {
  const oldPath = entry.from ?? entry.name;
  const oldHash = (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD:' + oldPath]).catch(() => '')).trim() || null;
  const oldSize = oldHash ? Number((await git(root, ['cat-file', '-s', oldHash])).trim()) : null;
  let newSize = null;
  let newHash = null;
  try {
    const file = path.resolve(root, entry.name);
    const [actual, realRoot] = await Promise.all([fs.realpath(file), fs.realpath(root)]);
    const relative = path.relative(realRoot, actual);
    if (!relative.startsWith('..') && !path.isAbsolute(relative) && (await fs.stat(actual)).isFile()) {
      newSize = (await fs.stat(actual)).size;
      newHash = (await git(root, ['hash-object', '--', entry.name])).trim() || null;
    }
  } catch { /* 지운 파일 */ }
  const status = !oldHash ? 'added' : newHash === null ? 'deleted' : 'modified';
  return { binary: true, kind: entry.kind, name: entry.name, oldPath, root, status, oldRef: oldHash ? 'HEAD' : null, oldSize, newSize, oldHash, newHash };
}

async function diffEntry(root, entry, options) {
  const { name, kind } = entry;
  if (options?.binary === 'always' && kind !== 'conflict') return binaryInfo(root, entry);
  if (kind === 'new') {
    const file = path.resolve(root, name);
    const [actual, realRoot] = await Promise.all([fs.realpath(file), fs.realpath(root)]);
    const relative = path.relative(realRoot, actual);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) ||
        path.relative(file, actual) || !(await fs.lstat(file)).isFile()) return '이 파일의 텍스트 미리보기를 제공할 수 없습니다.';
    if (options?.binary === true) {
      const handle = await fs.open(actual, 'r');
      const head = Buffer.alloc(8000);
      // 읽은 만큼만 본다. 버퍼의 남은 칸은 0이라, 8000바이트보다 작은 텍스트 파일을 바이너리로 잘못 판정하게 된다.
      let bytesRead = 0;
      try { ({ bytesRead } = await handle.read(head, 0, head.length, 0)); } finally { await handle.close(); }
      if (head.subarray(0, bytesRead).includes(0)) return binaryInfo(root, entry);
    }
    if ((await fs.stat(actual)).size > limit) return '파일이 미리보기 한도를 초과했습니다.';
    const buffer = await fs.readFile(actual);
    if (buffer.includes(0)) return '바이너리 파일';
    const lines = buffer.toString('utf8').split(/\r?\n/);
    if (lines.at(-1) === '') lines.pop();
    return ['@@ -0,0 +1,' + lines.length + ' @@', ...lines.map(line => '+' + line)].join('\n');
  }
  const args = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '-M'];
  if (options?.ignoreWhitespace === true) args.push('-w');
  if (kind === 'staged') args.push('--cached');
  args.push('--', ...new Set(entry.from ? [entry.from, name] : [name]));
  // F9: git diff --numstat이 '-\t-'(더한·뺀 줄 수 대신 -)이면 바이너리다.
  if (options?.binary === true && kind !== 'conflict') {
    const numstat = await git(root, ['diff', '--numstat', '--no-ext-diff', '--no-textconv', '-M', ...(kind === 'staged' ? ['--cached'] : []), '--', ...new Set(entry.from ? [entry.from, name] : [name])]).catch(() => '');
    if (/^-\t-\t/m.test(numstat)) return binaryInfo(root, entry);
  }
  return await git(root, args);
}

// ── PR 피드백: 실패한 체크, 리뷰, 코멘트 ─────────────────────────────────
// gh api는 --repo를 받지 않으므로 저장소 경로를 직접 넣는다(githubRepository가 검사한 owner/name만 쓴다).
// 현재 브랜치의 열린 PR(리뷰 노트를 올릴 곳).
async function reviewTarget(cwd) {
  const repository = await githubRepository(cwd);
  if (!repository) throw new Error('GitHub 원격 저장소가 아닙니다.');
  const branch = (await git(cwd, ['branch', '--show-current'])).trim();
  if (!branch) throw new Error('현재 브랜치를 확인할 수 없습니다.');
  let pulls;
  try { pulls = JSON.parse(await gh(cwd, repository, ['pr', 'list', '--head', branch, '--state', 'open', '--limit', '1', '--json', 'number,headRefOid,url,title'])); }
  catch (error) { throw new Error('GitHub CLI(gh)로 PR을 확인하지 못했습니다: ' + String(error.stderr || error.message).trim()); }
  if (!pulls.length) throw new Error(branch + ' 브랜치의 열린 PR이 없습니다. 먼저 PR을 만드세요.');
  return { repository, branch, ...pulls[0] };
}

// 리뷰를 올린다. 노트 줄이 PR diff에 없어 GitHub가 거부하면(422) 본문 하나로 모아 다시 올린다.
async function publishReview(cwd, number, payload, summary, run = ghInput) {
  const repository = await githubRepository(cwd);
  if (!repository || !Number.isSafeInteger(number) || number < 1) throw new Error('리뷰를 올릴 PR을 찾을 수 없습니다.');
  const route = 'repos/' + repository + '/pulls/' + number + '/reviews';
  try {
    const result = JSON.parse(await run(cwd, ['api', '-X', 'POST', route, '--input', '-'], JSON.stringify(payload)));
    return { inline: true, url: result.html_url ?? null, comments: payload.comments.length };
  } catch (error) {
    if (!/422|Unprocessable|line must be part of the diff|could not be resolved|pull_request_review_thread/i.test(String(error.stderr ?? error.message))) {
      throw new Error('리뷰를 올리지 못했습니다: ' + String(error.stderr || error.message).trim());
    }
    const fallback = { commit_id: payload.commit_id, event: 'COMMENT', body: summary };
    const result = JSON.parse(await run(cwd, ['api', '-X', 'POST', route, '--input', '-'], JSON.stringify(fallback)));
    return { inline: false, url: result.html_url ?? null, comments: payload.comments.length };
  }
}

function ghInput(cwd, args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile('gh', args, { cwd, windowsHide: true, timeout: 30000, maxBuffer: limit, env: { ...process.env, GH_PROMPT_DISABLED: '1' } },
      (error, stdout, stderr) => error ? reject(Object.assign(error, { stderr })) : resolve(stdout));
    child.stdin.end(input);
  });
}

async function ghApi(cwd, route) {
  return JSON.parse((await exec('gh', ['api', '--paginate', '--slurp', route], {
    cwd, windowsHide: true, timeout: 20000, maxBuffer: limit, env: { ...process.env, GH_PROMPT_DISABLED: '1' }
  })).stdout).flat();
}

const threadQuery = `query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor}
  nodes{isResolved isOutdated path line originalLine comments(first:50){pageInfo{hasNextPage}nodes{databaseId author{login __typename}body createdAt url replyTo{databaseId}}}}}}}}`;
const threadPages = 5; // 묶음 500개. 넘으면 일부만 읽었다고 말한다
// 코드 의견. 묶음(GraphQL)으로 읽어야 해결됐는지 안다. 안 되면 REST로 읽고, 둘 다 안 되면 '없음'이 아니라 '읽지 못함'이다.
async function readReviewComments({ graphql, rest }) {
  const { commentsFromThreads, commentFromRest } = await pullModel();
  try {
    const comments = [];
    let partial = false, after = null;
    for (let left = threadPages; left > 0; left--) {
      const page = commentsFromThreads(await graphql(after));
      if (!page) throw new Error('reviewThreads');
      comments.push(...page.comments);
      partial ||= page.partial;
      after = page.next;
      if (!after) return { comments, unknown: false, partial };
    }
    return { comments, unknown: false, partial: true };
  } catch { /* 아래에서 예전 방법으로 읽는다 */ }
  try { return { comments: (await rest()).map(commentFromRest), unknown: false, partial: false }; }
  catch { return { comments: [], unknown: true, partial: false }; }
}

// 현재 브랜치의 열린 PR 피드백. PR이 없으면 null.
async function pullRequestFeedback(cwd) {
  const snapshot = await status(cwd);
  if (!snapshot.root || !snapshot.branch || snapshot.branch === '(detached)') return null;
  const repository = await githubRepository(snapshot.root);
  if (!repository) return null;
  let view;
  try {
    const found = JSON.parse(await gh(snapshot.root, repository, ['pr', 'list', '--head', snapshot.branch, '--state', 'open', '--limit', '1', '--json', 'number']));
    if (!found.length) return null;
    view = JSON.parse(await gh(snapshot.root, repository, ['pr', 'view', String(found[0].number), '--json',
      'number,url,title,state,headRefOid,baseRefName,isDraft,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,reviews,comments']));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('GitHub CLI(gh)를 설치하면 PR 피드백을 확인할 수 있습니다.');
    if (/gh auth login|not logged|401|bad credentials/i.test(error.stderr ?? '')) throw new Error('터미널에서 gh auth login으로 로그인하세요.');
    throw new Error('PR 정보를 가져오지 못했습니다.');
  }
  const { normalizeCheck } = await pullModel();
  const [owner, name] = repository.split('/');
  const notes = await readReviewComments({
    graphql: async after => JSON.parse((await exec('gh', ['api', 'graphql', '-f', 'query=' + threadQuery, '-f', 'owner=' + owner, '-f', 'name=' + name, '-F', 'number=' + view.number, ...(after ? ['-f', 'after=' + after] : [])], {
      cwd: snapshot.root, windowsHide: true, timeout: 20000, maxBuffer: limit, env: { ...process.env, GH_PROMPT_DISABLED: '1' }
    })).stdout),
    rest: () => ghApi(snapshot.root, 'repos/' + repository + '/pulls/' + view.number + '/comments')
  });
  return {
    repository, branch: snapshot.branch, number: view.number, url: view.url, title: view.title,
    state: view.state ?? '', head: view.headRefOid, reviewDecision: view.reviewDecision ?? '',
    base: view.baseRefName ?? '', isDraft: view.isDraft === true, mergeable: view.mergeable ?? '', mergeState: view.mergeStateStatus ?? '',
    checks: (view.statusCheckRollup ?? []).map(normalizeCheck), checksUnknown: !Array.isArray(view.statusCheckRollup),
    reviews: (view.reviews ?? []).filter(review => review.body?.trim() || review.state === 'CHANGES_REQUESTED').map(review => ({
      id: review.id, author: review.author?.login ?? '', state: review.state, body: review.body ?? '', at: review.submittedAt
    })),
    comments: (view.comments ?? []).map(comment => ({ id: comment.id, author: comment.author?.login ?? '', body: comment.body ?? '', at: comment.createdAt })),
    reviewComments: notes.comments, reviewCommentsUnknown: notes.unknown, reviewCommentsPartial: notes.partial
  };
}

// 실패한 GitHub Actions 작업의 로그 끝부분. 체크 상세 주소에서 run/job 번호를 읽는다.
async function failedCheckLog(cwd, detailsUrl) {
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)(?:\/job\/(\d+))?/.exec(String(detailsUrl ?? ''));
  if (!match) return null;
  const root = (await status(cwd)).root;
  const repository = root && await githubRepository(root);
  if (!repository || repository.toLowerCase() !== match[1].toLowerCase()) return null;
  const args = match[3] ? ['run', 'view', '--job', match[3], '--log-failed'] : ['run', 'view', match[2], '--log-failed'];
  try {
    const lines = (await gh(root, repository, args)).replace(/\x1b\[[0-9;]*m/g, '').trimEnd().split(/\r?\n/);
    return lines.slice(-80).map(line => line.replace(/^[^\t]*\t[^\t]*\t/, '')).join('\n').slice(-8000);
  } catch { return null; }
}

// 파일 감시용: 작업 트리 최상위와 git 폴더(worktree면 .git/worktrees/<이름>). Git 저장소가 아니면 null.
async function repositoryPaths(cwd) {
  try { return await locate(cwd); } catch { return null; }
}

// 입력창 @파일 자동완성용: 저장소 파일 목록(추적 중 + .gitignore에 없는 새 파일), 최대 20,000개.
async function listFiles(cwd) {
  const snapshot = await repositoryPaths(cwd);
  if (!snapshot) return { root: null, files: [] };
  let output = '';
  try { output = await git(snapshot.root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], 15000); }
  catch (error) { if (error.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw error; output = error.stdout ?? ''; }
  const files = [...new Set(output.split('\0').filter(Boolean))].slice(0, 20000);
  return { root: snapshot.root, files };
}

async function sourceFile(cwd, name, fromRoot) {
  const repo = await repositoryPaths(cwd);
  if (!repo) throw new Error('Git 작업 폴더를 찾을 수 없습니다.');
  const root = await fs.realpath(repo.root);
  const absolute = await fs.realpath(path.resolve(fromRoot ? root : cwd, name));
  const relative = path.relative(root, absolute);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) ||
      relative.split(path.sep).some(part => part.toLowerCase() === '.git')) throw new Error('작업 트리 밖의 파일입니다.');
  const handle = await fs.open(absolute, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error('2MB 이하 텍스트 파일을 선택하세요.');
    const bytes = await handle.readFile();
    if (bytes.includes(0)) throw new Error('바이너리 파일입니다.');
    return { name: relative, text: bytes.toString('utf8') };
  } finally { await handle.close(); }
}

async function treeReport(cwd, base, patch = false) {
  const root = (await repositoryPaths(cwd))?.root;
  if (!root) throw new Error('Git 작업 폴더를 찾을 수 없습니다.');
  const { tree } = await require('./checkpoints.cjs').snapshotTree(root);
  if (!base) return { tree };
  if (!/^[a-f0-9]{40,64}$/.test(base)) throw new Error('잘못된 기준 커밋입니다.');
  const args = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames'];
  const stats = await git(root, [...args, '--numstat', '-z', base, tree]);
  const files = stats.split('\0').filter(Boolean).map(record => {
    const [added, removed, ...parts] = record.split('\t');
    return { name: parts.join('\t'), added: added === '-' ? null : Number(added), removed: removed === '-' ? null : Number(removed) };
  });
  let diff;
  if (patch) {
    try { diff = await git(root, [...args, base, tree]); }
    catch (error) {
      if (error.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw error;
      diff = error.stdout;
    }
    if (diff.length > 16000) diff = diff.slice(0, 16000) + '\n… (일부만 표시)';
  }
  return { tree, files, diff };
}

// 검사 대상: 지금 커밋과 작업 트리 지문(커밋하지 않은 변경과 새 파일까지). Git 폴더가 아니면 던진다.
async function checkTarget(cwd) {
  const { tree } = await treeReport(cwd);
  const head = (await git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '')).trim();
  return { tree, head: /^[0-9a-f]{40,64}$/i.test(head) ? head : null };
}

// 실행 프로필을 돌리고 판정한다. 앞뒤로 대상을 대조하며, 판정 규칙은 renderer/core/check-report.mjs 하나다(설계 5.1).
async function verifyProfile(shell, cwd, command, expected, { needs = '' } = {}) {
  if (typeof command !== 'string' || !command.trim() || command.length > 500 || /[\x00-\x1f]/.test(command)) throw new Error('실행 프로필을 확인하세요.');
  const { judgeCheck, profileVersion } = await import('./renderer/core/check-report.mjs');
  const before = await checkTarget(cwd);
  const { tree } = before;
  if (expected && tree !== expected) throw new Error('요청 종료 후 코드가 바뀌었습니다.');
  const start = Date.now();
  const script = "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)\n$ErrorActionPreference='Stop'\ntry {\n" + command +
    "\nif (!$?) { exit 1 }\n} catch { [Console]::Error.WriteLine($_); exit 125 }";
  return new Promise((resolve, reject) => {
    const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    // 화면에는 끝 8000자만 보내고, 건수는 더 긴 끝부분에서 읽는다(모듈마다 요약이 따로 나오는 도구가 있다).
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', chunk => { output = (output + chunk).slice(-200000); });
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => child.kill());
    }, 15 * 60 * 1000);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', async code => {
      clearTimeout(timer);
      const endedAt = Date.now();
      // 끝난 뒤 대상을 읽지 못하면 null이고, 통과로 적지 않는다.
      const after = await checkTarget(cwd).catch(() => null);
      const verdict = judgeCheck({ exitCode: code, timedOut, before, after, output, command, needs });
      const tail = output.slice(-8000);
      resolve({ tree, treeAfter: after?.tree ?? null, head: before.head, headAfter: after?.head ?? null, startedAt: start, endedAt, duration: endedAt - start,
        exitCode: code, profileVersion: profileVersion(command, needs), output: timedOut ? tail + '\n시간 제한 초과' : tail, ...verdict });
    });
  });
}

module.exports = { git, locate, gh, githubRepository, mergedPullRequestFor, reviewTarget, publishReview, sourceFile, treeReport, verifyProfile, repositoryPaths, listFiles, status, diff, pullRequests, pullDetails, fileHistory, lineBlame, commitDetails, worktrees, createWorktree,
  createTaskWorktree, removeWorktree, stage, unstage, stageAll, commit, push,
  pullRequestDraft, createPullRequest, pullRequestMergeMethods, mergePullRequest, commitContext, pullRequestContext, pullRequestFeedback, readReviewComments, failedCheckLog };
