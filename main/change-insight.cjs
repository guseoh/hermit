// 바뀐 것에서 읽는 두 가지: 통과한 검사 옆의 "확인할 것"(시험이 약해졌는지)과 변경 탭의 "함께 볼 것".
// 읽기만 한다. 고르고 말하는 규칙은 renderer/core/test-integrity.mjs와 change-insight.mjs에 있다.
const SHA = /^[0-9a-f]{40,64}$/i, TIMEOUT = 3000, MAX_FILES = 300, MAX_CHANGED = 30;
const list = text => text.split('\0').filter(Boolean);

// 두 시점 사이에 시험과 검사 설정이 어떻게 바뀌었나. before와 after는 커밋이나 트리의 해시다.
async function testConcerns(changes, cwd, { before = '', after = '' } = {}) {
  if (!SHA.test(before) || !SHA.test(after)) throw Error('비교할 코드의 번호가 아닙니다.');
  const { isCheckSetup, isTestFile, patchConcerns, readPatch } = await import('../renderer/core/test-integrity.mjs');
  const paths = await changes.repositoryPaths(cwd);
  if (!paths?.root) throw Error('Git 저장소가 아닙니다.');
  if (before === after) return { items: [], partial: false };
  const diff = (...args) => changes.git(paths.root, ['-c', 'core.quotePath=false', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', '-M', ...args], 10000);
  const names = list(await diff('--name-only', '--no-renames', '-z', before, after)).filter(name => isTestFile(name) || isCheckSetup(name));
  if (!names.length) return { items: [], partial: false };
  const patch = await diff('-U0', before, after, '--', ...names.slice(0, MAX_FILES));
  return { items: patchConcerns(readPatch(patch)), partial: names.length > MAX_FILES };
}

/** 바꾼 파일과 함께 볼 파일. 3초 안에 못 읽은 것은 빠졌다고 알린다. @param {string[]} changed 저장소에서 본 경로 */
async function relatedTo(changes, cwd, changed) {
  const core = await import('../renderer/core/change-insight.mjs'), { isTestFile } = await import('../renderer/core/test-integrity.mjs');
  const paths = await changes.repositoryPaths(cwd);
  if (!paths?.root) throw Error('Git 저장소가 아닙니다.');
  const names = (Array.isArray(changed) ? changed : []).filter(name => typeof name === 'string' && name).slice(0, MAX_CHANGED);
  if (!names.length) return { files: [], missing: [] };
  const missing = [], read = async (what, args) => {
    try { return await changes.git(paths.root, args, TIMEOUT); }
    catch (error) { if (error.code === 1 && !error.killed) return ''; missing.push(what); return ''; } // grep은 찾지 못하면 1로 끝난다
  };
  const calling = [...new Map(names.filter(name => !isTestFile(name)).map(name => [core.callName(name), name])).entries()].filter(([name]) => name);
  const [log, tracked] = await Promise.all([
    read('커밋', ['log', '-n', String(core.SCAN_COMMITS), '--no-merges', '--format=%x01', '--name-status', '-z', '-M']),
    read('파일 목록', ['ls-files', '-z'])
  ]);
  const files = list(tracked), tests = files.filter(isTestFile);
  /** @type {Record<string, string[]>} */
  const calls = {};
  // 시험 폴더 밖까지 넓게 찾지 않는다. 경로나 따옴표로 둘러싸인 이름만 부르는 것으로 본다.
  const found = calling.length && tests.length ? await read('시험이 부르는 파일', ['grep', '-I', '-o', '-z', '--no-color', '-E', '-e', `[/'"](${calling.map(([name]) => name.replace(/[^\w]/g, '[$&]').replace(/\[\^\]/g, '\\^')).join('|')})([.][A-Za-z]+)?['"]`]) : '';
  const known = new Set(tests), byName = new Map(calling);
  const parts = found.split(/\0|\n/);
  for (let i = 0; i + 1 < parts.length; i += 2) {
    if (!known.has(parts[i])) continue;
    const name = byName.get(parts[i + 1].slice(1, -1).replace(/\.[A-Za-z]+$/, ''));
    if (name && !(calls[parts[i]] ??= []).includes(name)) calls[parts[i]].push(name);
  }
  return { files: core.relatedFiles({ changed: names, files, calls, commits: core.readLog(log) }), missing };
}

module.exports = { relatedTo, testConcerns };
