// 설치본 설정과 스크립트 경로(paths.cjs) 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { script, unpackedDirectory } = require('../paths.cjs');
const pkg = require('../package.json');

test('스크립트 경로는 앱 폴더의 .ps1을 가리키고, 실제로 있다', () => {
  for (const name of ['prompt.ps1', 'agent-hook.ps1', 'agent-probe.ps1', 'codex-server.ps1']) {
    assert.equal(script(name), path.join(unpackedDirectory, name));
    assert.ok(fs.existsSync(script(name)), name);
  }
});

test('asar 안이라면 app.asar.unpacked로 바꾼다', () => {
  const mapped = 'C:\\App\\resources\\app.asar\\main.cjs'.replace(/app\.asar(?=[\\/]|$)/, 'app.asar.unpacked');
  assert.equal(mapped, 'C:\\App\\resources\\app.asar.unpacked\\main.cjs');
  assert.equal('C:\\x\\app.asarx'.replace(/app\.asar(?=[\\/]|$)/, 'app.asar.unpacked'), 'C:\\x\\app.asarx', '비슷한 이름은 그대로');
});

test('설치본 설정: asar 끔, node-pty 재빌드 안 함, 테스트·문서는 빼고, GitHub로 업데이트', () => {
  assert.equal(pkg.build.asar, false);
  assert.equal(pkg.build.npmRebuild, false);
  for (const pattern of ['!test/**', '!docs/**', '!profile/**', '!dist/**']) assert.ok(pkg.build.files.includes(pattern), pattern);
  assert.deepEqual(pkg.build.publish[0], { provider: 'github', owner: 'guseoh', repo: 'hermit-releases', releaseType: 'release' });
  assert.ok(pkg.dependencies['electron-updater'], '자동 업데이트는 실행 의존성');
  assert.match(pkg.dependencies['electron-updater'], /^\d/, '버전 고정');
});

test('node-pty는 정확한 버전으로 고정하고, 설치본에 넣을 Windows용 파일이 있다', () => {
  // 1.1.0은 출력 워커가 붙지 못하면 메인 프로세스를 영원히 세운다. 고친 판은 아직 베타라 범위(^)로 두지 않는다.
  assert.match(pkg.dependencies['node-pty'], /^1\.2\.0-beta\.\d+$/);
  const folder = path.join(__dirname, '..', 'node_modules', 'node-pty');
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8')).version, pkg.dependencies['node-pty'], 'npm ci로 맞춘다');
  for (const needed of ['prebuilds/win32-x64/conpty.node', 'prebuilds/win32-x64/conpty_console_list.node', 'lib/worker/conoutSocketWorker.js', 'lib/conpty_console_list_agent.js'])
    assert.ok(fs.existsSync(path.join(folder, needed)), needed);
});

test('경량 설치본은 Windows x64 터미널과 브라우저용 PDF 실행 파일을 남긴다', () => {
  const excluded = file => pkg.build.files.some(rule => rule.startsWith('!') && path.posix.matchesGlob('node_modules/' + file, rule.slice(1)));
  assert.deepEqual(pkg.build.win.target[0].arch, ['x64']);
  for (const file of ['node-pty/prebuilds/win32-x64/conpty.node', 'node-pty/prebuilds/win32-x64/conpty/OpenConsole.exe',
    'node-pty/lib/worker/conoutSocketWorker.js', '@xterm/xterm/lib/xterm.js', '@xterm/xterm/css/xterm.css', '@xterm/addon-webgl/lib/addon-webgl.js',
    'pdfjs-dist/build/pdf.min.mjs', 'pdfjs-dist/build/pdf.worker.min.mjs', 'pdfjs-dist/wasm/openjpeg_nowasm_fallback.js']) {
    assert.equal(excluded(file), false, file);
  }
  for (const file of ['node-pty/prebuilds/win32-arm64/conpty.node', 'node-pty/third_party/conpty/1/win10-x64/OpenConsole.exe',
    '@xterm/xterm/lib/xterm.js.map', '@xterm/xterm/src/browser/Terminal.ts', 'pdfjs-dist/build/pdf.worker.mjs']) {
    assert.equal(excluded(file), true, file);
  }
});

test('앱 데이터 폴더를 예전 이름으로 고정한다', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.cjs'), 'utf8');
  assert.match(main, /app\.setPath\('userData', [^\n]*path\.join\(app\.getPath\('appData'\), 'powershell-workbench'\)\)/);
  // 시험용 데이터 폴더(AGENT_WORKBENCH_PROFILE)는 개발 실행에서만 쓴다. 설치본은 항상 예전 폴더.
  assert.match(main, /const profileOverride = !app\.isPackaged && process\.env\.AGENT_WORKBENCH_PROFILE;/);
  assert.ok(main.indexOf("app.setPath('userData'") < main.indexOf('requestSingleInstanceLock'), '단일 실행 잠금보다 먼저');
});

test('F5: pdf.js는 정확한 버전으로 운영 의존성, Node용 캔버스(@napi-rs)는 설치본에서 뺀다', () => {
  assert.equal(pkg.dependencies['pdfjs-dist'], '6.5.438');
  assert.ok(pkg.build.files.includes('!node_modules/@napi-rs/**'));
  for (const needed of ['build/pdf.min.mjs', 'build/pdf.worker.min.mjs', 'cmaps/UniKS-UCS2-H.bcmap', 'standard_fonts/FoxitSerif.pfb', 'wasm/openjpeg_nowasm_fallback.js']) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'node_modules', 'pdfjs-dist', needed)), needed);
  }
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /worker-src 'self'/);
  assert.doesNotMatch(html, /wasm-unsafe-eval|unsafe-eval/);
});
