// 타입 검사(tsc --noEmit, tsconfig.json). JavaScript를 그대로 두고 잘못 부른 인수·없는 속성 등을 찾는다.
// 아직 정리하지 못한 파일은 scripts/typecheck-todo.txt에 둔다. 그 밖의 파일(새 파일 포함)에서 오류가 나면 실패한다.
// 다 고친 파일이 목록에 남아 있어도 실패한다. 목록은 줄어들기만 해야 한다. 사용: npm run typecheck [-- --all]
const fs = require('node:fs'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const todo = new Set(fs.readFileSync(path.join(__dirname, 'typecheck-todo.txt'), 'utf8').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#')));
// 다른 검사가 맡거나 이 코드의 버릇에서 나오는 잡음: 없는 이름은 ESLint(no-undef)가, '인수 0개'는 기본값 () => {} 때문에 나온다.
const noise = /error TS2304:|error TS2554: Expected 0 arguments/;

const run = spawnSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', root, '--pretty', 'false'], { cwd: root, encoding: 'utf8', maxBuffer: 64e6 });
if (run.error) throw run.error;
const errors = run.stdout.split(/\r?\n/).filter(line => /error TS\d+:/.test(line) && !noise.test(line));
const fileOf = line => line.slice(0, line.indexOf('(')).replaceAll('\\', '/');
const broken = new Set(errors.map(fileOf));
if (/^error TS/m.test(run.stdout)) { console.error(run.stdout); process.exit(1); }   // 설정 오류

const fresh = errors.filter(line => process.argv.includes('--all') || !todo.has(fileOf(line)));
const done = [...todo].filter(file => !broken.has(file));
if (fresh.length) console.error(fresh.join('\n'));
if (done.length) console.error('이제 오류가 없습니다. scripts/typecheck-todo.txt에서 지우세요:\n  ' + done.join('\n  '));
console.log(`타입 검사: 새 오류 ${fresh.length}건, 정리 전 파일 ${todo.size}개`);
process.exitCode = fresh.length || done.length ? 1 : 0;
