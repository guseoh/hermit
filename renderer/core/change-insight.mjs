// 변경 탭의 "함께 볼 것": 바꾼 파일과 이름이 맞는 시험, 그 파일을 부르는 시험, 커밋에서 함께 바뀌던 파일.
// 이름과 커밋만 본다. 코드 그래프를 만들지 않고, 시험을 돌렸다거나 충분하다고 말하지 않는다. DOM·Node 없음.
import { isTestFile } from './test-integrity.mjs';

export const SCAN_COMMITS = 600, BIG_COMMIT = 30, MOST = 5;
const TESTS = 3, TOGETHER = 2;

/** `git log --format=%x01 --name-status -z -M` 글을 커밋마다 파일 이름으로. 이름이 바뀐 파일은 지금 이름으로 센다. @returns {string[][]} */
export function readLog(text) {
  const now = new Map(), commits = [];
  for (const part of String(text ?? '').split('\x01').slice(1)) {
    const fields = part.replace(/^[\0\n]+/, '').split('\0'), files = [];
    for (let i = 0; i < fields.length; i++) {
      const status = fields[i].trim();
      if (!/^[A-Z]\d*$/.test(status)) continue;
      const renamed = /^[RC]/.test(status), from = fields[++i], name = renamed ? fields[++i] : from;
      if (!name) break;
      const current = now.get(name) ?? name;
      if (status.startsWith('R')) now.set(from, current); // 더 오래된 커밋에는 옛 이름으로 적혀 있다
      files.push(current);
    }
    commits.push([...new Set(files)]);
  }
  return commits;
}

/** 바꾼 파일과 두 번 이상 함께 바뀐 파일. 파일이 많은 커밋은 뜻이 없어 뺀다. */
export function changedTogether(commits, changed) {
  const mine = new Set(changed), seen = new Map(), best = new Map();
  for (const files of commits) {
    if (files.length > BIG_COMMIT) continue;
    for (const source of files) {
      if (!mine.has(source)) continue;
      const entry = seen.get(source) ?? seen.set(source, { total: 0, others: new Map() }).get(source);
      entry.total++;
      for (const other of files) if (!mine.has(other)) entry.others.set(other, (entry.others.get(other) ?? 0) + 1);
    }
  }
  for (const [source, { total, others }] of seen) for (const [file, times] of others) {
    const old = best.get(file);
    if (times >= TOGETHER && (!old || times > old.times || (times === old.times && total < old.total))) best.set(file, { file, source, times, total });
  }
  return [...best.values()].sort((a, b) => b.times - a.times || a.total - b.total || a.file.localeCompare(b.file));
}

const base = file => file.split('/').at(-1);
/** 시험 표시를 뗀 이름. login.test.js와 LoginTest.java와 test_login.py가 모두 login이 된다. */
export const stemOf = file => base(file).replace(/\.\w+$/, '').replace(/[._-](?:test|spec)s?$|(?:Tests?|IT|Spec)$|_test$/, '').replace(/^test_/, '').toLowerCase();
const plainStem = file => base(file).replace(/\.\w+$/, '').toLowerCase();

/**
 * 보여 줄 파일(다섯까지)과 까닭.
 * @param {{ changed: string[], files: string[], calls?: Record<string, string[]>, commits?: string[][] }} input calls: 시험 파일 → 그 파일이 부르는 바꾼 파일
 */
export function relatedFiles({ changed, files, calls = {}, commits = [] }) {
  const mine = new Set(changed), exists = new Set(files), why = new Map();
  const add = (file, reason) => { if (!mine.has(file) && exists.has(file)) why.set(file, [...why.get(file) ?? [], reason]); };
  const sources = changed.filter(file => !isTestFile(file)), tests = files.filter(file => isTestFile(file) && !mine.has(file));
  for (const test of tests) {
    const named = sources.find(file => plainStem(file) === stemOf(test)), called = calls[test]?.find(file => file !== named);
    if (named) add(test, `${base(named)}와 이름이 맞는 시험`);
    if (calls[test]?.length) { if (called || !named) add(test, `${base(called ?? calls[test][0])}를 부르는 시험`); }
  }
  const picked = [...why.keys()].sort((a, b) => why.get(b).length - why.get(a).length || Number(!why.get(a)[0].includes('이름')) - Number(!why.get(b)[0].includes('이름')) || a.localeCompare(b)).slice(0, TESTS);
  const together = changedTogether(commits, changed).filter(({ file }) => exists.has(file));
  for (const { file, source, times, total } of together) add(file, `${base(source)}의 최근 커밋 ${total}개 중 ${times}개에서 함께 바뀜`);
  for (const { file } of together) if (picked.length < MOST && !picked.includes(file)) picked.push(file);
  return picked.map(file => ({ file, test: isTestFile(file), reasons: why.get(file) }));
}
/** 시험이 부르는지 찾을 이름. 너무 짧거나 흔한 이름은 아무 데나 걸려 찾지 않는다. */
export const callName = file => { const name = plainStem(file); return name.length >= 4 && !['index', 'main', 'utils', 'types', 'style', 'styles', 'readme'].includes(name) ? base(file).replace(/\.\w+$/, '') : ''; };
