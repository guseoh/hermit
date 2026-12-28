// 검사 결과 판정(설계 5.1). 끝난 명령의 종료 코드만으로 통과라고 하지 않는다: 검사하는 동안 코드가 그대로였는지,
// 시험을 돌리는 명령이면 정말 시험이 돌았는지까지 본다. main(changes.cjs)과 화면이 이 파일 하나를 쓴다. DOM·Node 없음.
import { stableHash } from './runtime-contracts.mjs';
import { STATE_NAMES } from './state-names.mjs';

export const CHECK_STATES = Object.freeze({
  none: '검사 없음', pending: '검사 대기', running: '검사 중', passed: '통과', failed: STATE_NAMES.failed, changed: '코드 변경됨', unknown: '확인 불가'
});
export const CHECK_REASONS = Object.freeze({
  timeout: '시간 제한을 넘김',
  'not-run': '명령을 실행하지 못함',
  changed: '검사하는 동안 파일이 바뀜',
  'no-target': '무엇을 검사했는지 알 수 없음',
  'no-tests': '실행된 시험이 0건',
  'no-counts': '시험 건수를 읽지 못함',
  'profile-changed': '검사 명령이 바뀜',
  comparing: '지금 코드와 대조하는 중'
});

const plain = value => String(value ?? '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r/g, '');
const num = value => (value == null ? 0 : Number(value));
const sumOf = (text, pattern, pick) => {
  const all = [...text.matchAll(pattern)];
  if (!all.length) return null;
  return all.map(pick).reduce((sum, item) => ({ total: sum.total + item.total, failed: sum.failed + item.failed, skipped: sum.skipped + item.skipped }));
};
const field = (line, pattern) => num(line.match(pattern)?.[1]);

// 실행기마다 다른 마지막 요약에서 건수를 읽는다. 읽지 못하면 null이다(0건과 다르다).
const readers = [
  // node --test: "ℹ tests 12" / "# tests 12"
  text => {
    const at = name => { const all = [...text.matchAll(new RegExp('^(?:#|ℹ) ' + name + ' (\\d+)$', 'gm'))]; return all.length ? all.reduce((sum, m) => sum + Number(m[1]), 0) : null; };
    const total = at('tests');
    return total == null ? null : { total, failed: num(at('fail')) + num(at('cancelled')), skipped: num(at('skipped')) + num(at('todo')) };
  },
  // jest "Tests: 1 failed, 2 skipped, 3 passed, 6 total" · vitest "Tests  1 failed | 3 passed (4)"
  text => sumOf(text, /^\s*Tests:?\s+(.*(?:\d+ total|\(\d+\)))\s*$/gm, m => ({
    total: field(m[1], /(\d+) total/) || field(m[1], /\((\d+)\)/), failed: field(m[1], /(\d+) failed/), skipped: field(m[1], /(\d+) skipped/) + field(m[1], /(\d+) todo/)
  })),
  // Maven Surefire 마지막 합계(모듈마다 하나): "Tests run: 5, Failures: 0, Errors: 0, Skipped: 1"
  text => sumOf(text, /^\s*(?:\[\w+\]\s*)?Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+)\s*$/gm, m => ({ total: +m[1], failed: +m[2] + +m[3], skipped: +m[4] })),
  // dotnet test: "Failed: 0, Passed: 3, Skipped: 1, Total: 4"
  text => sumOf(text, /Failed:\s*(\d+), Passed:\s*(\d+), Skipped:\s*(\d+), Total:\s*(\d+)/g, m => ({ total: +m[4], failed: +m[1], skipped: +m[3] })),
  // cargo test: "test result: ok. 3 passed; 0 failed; 1 ignored"
  text => sumOf(text, /^test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/gm, m => ({ total: +m[1] + +m[2] + +m[3], failed: +m[2], skipped: +m[3] })),
  // pytest: "=== 1 failed, 3 passed, 2 skipped in 0.12s ===" / "no tests ran in 0.01s"
  text => {
    if (/^=* ?no tests ran\b/m.test(text)) return { total: 0, failed: 0, skipped: 0 };
    const line = [...text.matchAll(/^=* ?((?:\d+ (?:passed|failed|errors?|skipped|xfailed|xpassed|deselected|warnings?)(?:, )?)+) in [\d.]+s/gm)].at(-1)?.[1];
    if (!line) return null;
    const failed = field(line, /(\d+) failed/) + field(line, /(\d+) errors?/), skipped = field(line, /(\d+) skipped/);
    return { total: field(line, /(\d+) passed/) + failed + skipped + field(line, /(\d+) xfailed/) + field(line, /(\d+) xpassed/), failed, skipped };
  },
  // mocha·playwright: "  5 passing (20ms)", "  1 failing", "  2 pending"
  text => {
    const pass = text.match(/^\s*(\d+) passing\b/m) ?? text.match(/^\s*(\d+) passed \([\d.]+m?s\)\s*$/m);
    if (!pass) return null;
    const failed = field(text, /^\s*(\d+) (?:failing|failed)\s*$/m), skipped = field(text, /^\s*(\d+) (?:pending|skipped)\s*$/m);
    return { total: +pass[1] + failed + skipped, failed, skipped };
  }
];

export function parseTestCounts(output) {
  const text = plain(output);
  for (const read of readers) {
    const found = read(text);
    if (found) return { ...found, ran: Math.max(0, found.total - found.skipped) };
  }
  if (/^No tests? (?:found|files found)/mi.test(text)) return { total: 0, failed: 0, skipped: 0, ran: 0 };
  return null;
}

// 시험을 돌리는 명령인가. 프로필이 직접 정했으면(needs) 그것을 따른다.
const TEST_COMMAND = /(?:^|[\s;&|/\\"'])(?:(?:npm|pnpm|yarn|bun)(?:\.cmd)?\s+(?:run\s+|run-script\s+)?(?:t|test)(?::[\w:-]+)?|node(?:\.exe)?\s+[^;&|]*--test\b|vitest|jest|mocha|pytest|py\.test|playwright\s+test|cargo\s+test|go\s+test|dotnet\s+test|(?:mvnw?|mvnw\.cmd|gradlew?|gradlew\.bat)\s+[^;&|]*\b(?:test|verify|check))(?=$|[\s;&|"'])/i;
export const isTestCommand = command => TEST_COMMAND.test(String(command ?? ''));

/** 프로필이 그때와 같은 것인지 보는 지문. 이름은 바뀌어도 되고, 명령과 요구하는 증거가 바뀌면 다른 검사다. */
export const profileVersion = (command, needs = '') => stableHash(String(command ?? '').trim() + '|' + (needs === 'tests' ? 'tests' : ''));

/**
 * 끝난 검사 하나의 판정. result는 저장본과 같은 말('통과'|'실패'|'판정 불가')이다.
 * before·after: 검사 앞뒤의 { head, tree }. Git 폴더가 아니면 null이고, 그때는 통과로 적지 않는다.
 */
export function judgeCheck({ exitCode = null, timedOut = false, before = null, after = null, output = '', command = '', needs = '' } = {}) {
  const testing = needs === 'tests' || isTestCommand(command);
  const counts = testing ? parseTestCounts(output) : null;
  const changed = Boolean(before?.tree && after?.tree && (before.tree !== after.tree || (before.head ?? null) !== (after.head ?? null)));
  const unknown = reason => ({ result: '판정 불가', reason, counts, changed });
  if (timedOut) return unknown('timeout');
  if (exitCode === null || exitCode === 125) return unknown('not-run');
  // 실패는 확인된 사실이다. 그 사이 코드가 바뀌었다는 것만 함께 적는다.
  if (exitCode !== 0) return { result: '실패', reason: changed ? 'changed' : '', counts, changed };
  if (changed) return unknown('changed');
  if (!before?.tree || !after?.tree) return unknown('no-target');
  if (counts && counts.ran === 0) return unknown('no-tests');
  if (needs === 'tests' && !counts) return unknown('no-counts');
  return { result: '통과', reason: '', counts, changed };
}

/**
 * 화면에 보일 검사 상태 하나(일곱 가지).
 * current: 지금 작업 트리 지문. undefined면 아직 대조하지 않은 것이고, 그동안 통과라고 하지 않는다.
 * profile: 지금 등록된 프로필({ command, needs }). 주지 않으면 프로필 변경은 보지 않는다.
 * @param {any} verification
 * @param {{ running?: boolean, registered?: boolean, current?: string, profile?: { command: string, needs?: string } }} [options]
 */
export function checkState(verification, { running = false, registered = false, current, profile } = {}) {
  const make = (state, reason = '') => ({ state, label: CHECK_STATES[state], reason, detail: CHECK_REASONS[reason] ?? '' });
  if (running) return make('running');
  if (!verification?.result || verification.result === '건너뜀') return make(registered ? 'pending' : 'none');
  if (!verification.tree) return make('unknown', 'no-target');
  if (current && current !== (verification.treeAfter || verification.tree)) return make('changed');
  if (verification.result === '실패') return make('failed', verification.reason || '');
  if (verification.result !== '통과') return make('unknown', verification.reason || '');
  if (profile && verification.command && profileVersion(profile.command, profile.needs) !== (verification.profileVersion ?? profileVersion(verification.command))) return make('unknown', 'profile-changed');
  return current === undefined ? make('unknown', 'comparing') : make('passed');
}

/** "시험 12건 · 건너뜀 1건". 건수를 읽지 못했으면 빈 글이다. */
export function countText(counts) {
  if (!counts) return '';
  return [`시험 ${counts.ran}건`, counts.failed && `실패 ${counts.failed}건`, counts.skipped && `건너뜀 ${counts.skipped}건`].filter(Boolean).join(' · ');
}

/** 작업에 남기는 검증 기록 하나. 화면마다 따로 만들지 않는다.
 * @param {any} result @param {{ profile: { name: string, command: string }, cwd?: string, evidence?: any, id?: string, now?: number }} options */
export function verificationRecord(result, { profile, cwd = '', evidence = null, id = '', now = Date.now() }) {
  return { ...result, profile: profile.name, command: profile.command, at: result.endedAt ?? now, runId: id, worktree: cwd,
    head: result.head ?? evidence?.head ?? null, branch: evidence?.branch ?? '', tree: result.tree ?? evidence?.tree };
}

if (typeof window !== 'undefined') window.hermitCheck = { parseTestCounts, CHECK_STATES, CHECK_REASONS, checkState, countText, profileVersion, isTestCommand };

// 저장된 이름을 찾을 수 없거나 둘 이상이면 실행할 명령을 추측하지 않는다.
export function selectCheckProfile(profiles, name) {
  const key = name || profiles[0]?.name;
  if (!key) return null;
  const matches = profiles.filter(profile => profile.name === key);
  return matches.length === 1 && matches[0].command?.trim() ? matches[0] : null;
}
