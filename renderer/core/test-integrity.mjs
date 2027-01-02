// 통과한 검사 옆에 "확인할 것"을 적는다: 시험이 줄었거나, 건너뛰게 바뀌었거나, 단언이 줄었거나, 검사 설정이 바뀌었다.
// 판정은 바꾸지 않는다. 일부러 지운 시험일 수 있어 사람이 본다. DOM·Node 없음. main(change-insight.cjs)과 화면이 함께 쓴다.

const CODE = /\.(?:[cm]?[jt]sx?|py|java|kts?|groovy|scala|cs|fs|go|rs|rb|php|swift|dart)$/i;
const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|specs?|e2e)\/|(?:^|\/)test_[^/]+\.py$|[._-](?:test|spec)s?\.\w+$|(?:Tests?|IT|Spec)\.(?:java|kt|cs|groovy|scala)$|_test\.\w+$/;
/** 시험 코드 파일인가. 시험 폴더의 그림이나 자료는 아니다. */
export const isTestFile = file => CODE.test(file) && TEST_PATH.test(file);

const CI = /^\.github\/workflows\/.+\.ya?ml$|^\.gitlab-ci\.yml$|(?:^|\/)(?:Jenkinsfile|azure-pipelines\.ya?ml)$|^\.circleci\//;
const RUNNER = /(?:^|\/)(?:(?:jest|vitest|playwright|karma|cypress)\.config\.\w+|\.mocharc(?:\.\w+)?|pytest\.ini|tox\.ini)$/;
// 시험과 관계없는 줄도 많은 파일은 시험을 말하는 줄이 바뀐 때만 알린다.
/** @type {[RegExp, RegExp][]} */
const MIXED = [
  [/(?:^|\/)package\.json$/, /"(?:pre|post)?(?:test|check|verify)[\w:-]*"\s*:/],
  [/(?:^|\/)(?:pyproject\.toml|setup\.cfg)$/, /pytest|testpaths|addopts/],
  [/(?:^|\/)(?:pom\.xml|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?)$/, /skipTests|testFailureIgnore|ignoreFailures|surefire|failsafe|useJUnit|tasks?\.(?:named\("?test|test)|exclude/i]
];
export const isCheckSetup = file => CI.test(file) || RUNNER.test(file) || MIXED.some(([path]) => path.test(file));

const COMMENT = /^\s*(?:\/\/|#(?!\[)|\*|\/\*|--)/;
const SKIP = /\b(?:it|test|describe|context|suite|specify)\.(?:skip|only|todo|fixme)\b|(?:^|[^\w.])(?:xit|xtest|xdescribe|fit|fdescribe)\s*\(|@(?:Disabled|Ignore)\b|@(?:pytest\.mark\.(?:skip|skipif|xfail)|unittest\.skip)|\bpytest\.skip\s*\(|\bt\.Skip(?:Now|f)?\s*\(|#\[ignore\b|\[(?:Ignore|(?:Fact|Theory)\s*\(\s*Skip)|\bskip:\s*(?:true|['"`])/;
const ASSERT = /\bassert\w*(?:\.\w+)*\s*[!(]|^\s*assert\s|\bexpect\s*\(|\.should\b|\bverify\s*\(|\bt\.(?:Error|Fatal|Fail)\w*\s*\(|\brequire\.\w+\s*\(|\bAssert\.\w+/;

/** `git diff -M -U0` 글을 파일마다 더한 줄과 뺀 줄로 나눈다. @returns {{ file: string, from: string, status: 'changed'|'added'|'deleted', add: string[], del: string[] }[]} */
export function readPatch(patch) {
  return String(patch ?? '').split(/^(?=diff --git )/m).filter(part => part.startsWith('diff --git ')).map(part => {
    const lines = part.split(/\r?\n/), at = lines.findIndex(line => line.startsWith('@@'));
    const head = at < 0 ? lines : lines.slice(0, at), body = at < 0 ? [] : lines.slice(at);
    const name = prefix => head.find(line => line.startsWith(prefix))?.slice(prefix.length).replace(/^"?[ab]\//, '').replace(/"$/, '');
    const plain = lines[0].match(/^diff --git a\/(.+) b\/\1$/)?.[1] ?? '';
    const deleted = head.some(line => line.startsWith('deleted file')), added = head.some(line => line.startsWith('new file'));
    const from = name('rename from ') ?? (added ? '' : name('--- ') ?? plain), file = name('rename to ') ?? (deleted ? from : name('+++ ') ?? plain);
    return { file, from, status: deleted ? 'deleted' : added ? 'added' : 'changed', add: body.filter(line => line.startsWith('+')).map(line => line.slice(1)), del: body.filter(line => line.startsWith('-')).map(line => line.slice(1)) };
  });
}

const count = (lines, pattern) => lines.filter(line => !COMMENT.test(line) && pattern.test(line)).length;
/**
 * 지난 통과에서 지금까지 바뀐 줄에서 확인할 것. 이름만 바뀐 시험과 다른 파일로 옮긴 단언은 알리지 않는다.
 * @returns {{ kind: 'deleted'|'skipped'|'asserts'|'setup', file: string, text: string }[]}
 */
export function patchConcerns(files) {
  const tests = files.filter(entry => isTestFile(entry.file) || isTestFile(entry.from)).map(entry => ({ ...entry, skips: count(entry.add, SKIP) - count(entry.del, SKIP), asserts: count(entry.add, ASSERT) - count(entry.del, ASSERT) }));
  let moved = tests.reduce((sum, entry) => sum + Math.max(0, entry.asserts), 0); // 다른 시험 파일에 새로 생긴 단언. 옮긴 만큼은 줄어든 것이 아니다
  /** @type {{ kind: 'deleted'|'skipped'|'asserts'|'setup', file: string, text: string }[]} */
  const found = [];
  for (const entry of tests) {
    const lost = -entry.asserts;
    if (entry.skips > 0) found.push({ kind: 'skipped', file: entry.file, text: `건너뛰거나 하나만 돌리는 표시 ${entry.skips}개가 늘었습니다` });
    if (lost <= 0 && entry.status !== 'deleted') continue;
    if (lost > 0 && moved >= lost) { moved -= lost; continue; }
    found.push(entry.status === 'deleted' ? { kind: 'deleted', file: entry.file, text: '시험 파일을 지웠습니다' } : { kind: 'asserts', file: entry.file, text: `확인하는 줄 ${lost}개가 줄었습니다` });
  }
  for (const entry of files) {
    if (!isCheckSetup(entry.file)) continue;
    const lines = MIXED.find(([path]) => path.test(entry.file))?.[1];
    if (!lines || [...entry.add, ...entry.del].some(line => lines.test(line))) found.push({ kind: 'setup', file: entry.file, text: CI.test(entry.file) ? 'CI 설정이 바뀌었습니다' : '시험 명령이나 설정이 바뀌었습니다' });
  }
  return found;
}

/** 지난 통과와 견준 건수. 건수를 모르면 말하지 않는다. */
export function countConcerns(before, now) {
  if (!before || !now) return [];
  return [
    now.total < before.total && { kind: 'fewer', file: '', text: `시험이 ${before.total}건에서 ${now.total}건으로 줄었습니다` },
    now.skipped > before.skipped && { kind: 'skips', file: '', text: `건너뛴 시험이 ${before.skipped}건에서 ${now.skipped}건으로 늘었습니다` }
  ].filter(Boolean);
}

/**
 * 통과한 기록에 확인할 것을 붙인다. 볼 것이 있으면 사람이 "확인함"을 누를 때까지 견줄 기준을 옮기지 않는다: 다시 돌린 것만으로 사라지지 않는다.
 * @param {any} record 이번 검사 @param {Record<string, any>|undefined} passes 지난 통과들 @param {{ items: any[], partial: boolean }|null} diff 바뀐 줄에서 본 것. null이면 읽지 못했다
 */
export function withConcerns(record, passes, diff) {
  const before = lastPass(passes, record), concerns = [...countConcerns(before?.counts, record.counts), ...(diff?.items ?? [])].slice(0, 20);
  const note = !diff ? '바뀐 코드를 읽지 못해 건수만 견줬습니다' : diff.partial ? '바뀐 파일이 많아 일부만 봤습니다' : !before ? '지난 통과가 없어 커밋하지 않은 변경만 봤습니다' : '';
  return { ...record, concerns, concernsNote: note, comparedTo: before?.tree ?? record.head ?? '', passes: concerns.length ? passes ?? {} : keepPass(passes, record) };
}
/** 사람이 확인했다. 이제 이 통과와 견준다. */
export const acceptConcerns = record => ({ ...record, concerns: [], passes: keepPass(record.passes, record) });

/** 견줄 지난 통과. 같은 프로필이고 명령도 같을 때만 견준다. @param {Record<string, any>|undefined} saved */
export const lastPass = (saved, { profile, profileVersion }) => { const found = saved?.[profile]; return found && found.profileVersion === profileVersion ? found : null; };
/** 통과를 기억한다. 출력은 남기지 않는다. 프로필은 최근 것 스물까지. */
export function keepPass(saved, { profile, profileVersion, counts, head, tree, treeAfter, at }) {
  const { [profile]: _old, ...rest } = saved ?? {};
  return Object.fromEntries([...Object.entries(rest), [profile, { profileVersion, counts: counts ?? null, head: head ?? null, tree: treeAfter ?? tree ?? null, at }]].slice(-20));
}
