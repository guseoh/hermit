// 터미널 설정(renderer/core/terminal-config.mjs)과 컬러 스킴(renderer/core/terminal-schemes.mjs) 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
// 렌더러는 agents.js를 <script>로 읽어 globalThis.hermitAgents를 둔다. 시험에서도 같은 정의를 쓴다.
require('../agents.js');

const load = name => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', name)).href);

test('컬러 스킴 20종은 바탕·글자·커서·선택과 ANSI 16색을 모두 #rrggbb로 갖는다', async () => {
  const { schemes, colorKeys, colorPattern } = await load('terminal-schemes.mjs');
  assert.equal(Object.keys(schemes).length, 20);
  for (const [id, scheme] of Object.entries(schemes)) {
    assert.ok(scheme.name, id);
    assert.deepEqual(Object.keys(scheme.colors).sort(), [...colorKeys].sort(), id);
    for (const key of colorKeys) assert.match(scheme.colors[key], colorPattern, id + '.' + key);
  }
});

test('auto는 앱 테마를 따르고, 덮어쓴 색은 올바른 값만 반영한다', async () => {
  const { schemeTheme, resolveScheme } = await load('terminal-schemes.mjs');
  assert.equal(resolveScheme('auto', 'light').id, 'hermit-light');
  assert.equal(resolveScheme('auto', 'dark').id, 'hermit-dark');
  assert.equal(resolveScheme('없는 스킴', 'dark').id, 'hermit-dark');
  assert.equal(resolveScheme('dracula', 'light').id, 'dracula', '프리셋은 앱 테마와 무관하다');
  const theme = schemeTheme('dracula', 'dark', { red: '#ABCDEF', green: 'red', unknown: '#000000' });
  assert.equal(theme.red, '#abcdef');
  assert.equal(theme.green, '#50fa7b');
  assert.equal(theme.unknown, undefined);
});

test('설정 정규화: 모르는 키는 버리고, 숫자는 범위 안으로, 잘못된 선택지는 기본값', async () => {
  const { normalizeConfig, defaults } = await load('terminal-config.mjs');
  assert.deepEqual(normalizeConfig(null), { ...defaults, overrides: {}, customSchemes: {} });
  assert.equal(normalizeConfig({}).skipPowerShellProfile, false);
  assert.equal(normalizeConfig({ skipPowerShellProfile: 'true' }).skipPowerShellProfile, false);
  assert.equal(normalizeConfig({ skipPowerShellProfile: true }).skipPowerShellProfile, true);
  const config = normalizeConfig({ fontSize: 99, lineHeight: 1.234, letterSpacing: -5, scrollback: 123, cursorStyle: 'blink', padding: 'relaxed',
    scheme: 'tokyo-night', overrides: { red: '#FF0000', blue: 'x' }, webgl: 'yes', copyOnSelect: true, rightClick: 'paste', bell: 'notify',
    fontFamily: 'JetBrains Mono, "D2Coding"', fallbackFamily: 'x; } body { color: red', evil: 1 });
  assert.equal(config.fontSize, 28);
  assert.equal(config.lineHeight, 1.25);
  assert.equal(config.letterSpacing, -1);
  assert.equal(config.scrollback, 5000);
  assert.equal(config.cursorStyle, 'block');
  assert.equal(config.padding, 'relaxed');
  assert.equal(config.scheme, 'tokyo-night');
  assert.deepEqual(config.overrides, { red: '#ff0000' });
  assert.equal(config.webgl, false, '불리언이 아니면 기본값(일반 렌더러)');
  assert.deepEqual([config.copyOnSelect, config.rightClick, config.bell], [true, 'paste', 'notify']);
  assert.equal(config.fontFamily, 'JetBrains Mono, "D2Coding"');
  assert.equal(config.fallbackFamily, '', 'CSS를 깨는 글자가 든 글꼴 이름은 버린다');
  assert.equal('evil' in config, false);
  assert.deepEqual([config.altScrollArrows, config.keepScrollback], [true, false], '스크롤 설정 기본값');
  assert.deepEqual([config.agentWheel, normalizeConfig({ agentWheel: 'cli' }).agentWheel, normalizeConfig({ agentWheel: 'bogus' }).agentWheel], ['hermit', 'cli', 'hermit'], 'Claude·Codex 휠 속도');
  assert.equal(Object.hasOwn(normalizeConfig({ altScrollMode: 'copy-overlay', scrollRail: 'always' }), 'altScrollMode'), false, '없앤 오버레이 설정은 버린다');
  assert.deepEqual([normalizeConfig({ altScrollArrows: false, keepScrollback: true }).altScrollArrows, normalizeConfig({ keepScrollback: true }).keepScrollback], [false, true]);
});

test('직접 실행 기본값: 실험이던 때 저장된 꺼짐은 한 번 켜고, 그 뒤 끈 것은 지킨다', async () => {
  const { normalizeConfig, defaults } = await import('../renderer/core/terminal-config.mjs');
  assert.equal(defaults.directAgent, true);
  assert.equal(normalizeConfig({ directAgent: false }).directAgent, true);
  assert.equal(normalizeConfig({ rendererPolicy: 2, directAgent: 'x' }).directAgent, true);
  const off = normalizeConfig({ ...normalizeConfig({ directAgent: false }), directAgent: false });
  assert.equal(off.directAgent, false);
  assert.deepEqual(normalizeConfig(JSON.parse(JSON.stringify(off))), off, '두 번 읽어도 같다');
});

test('렌더러 기본값: 예전 설정의 webgl: true는 일반 렌더러로 한 번 옮기고, 그 뒤 고른 값은 지킨다', async () => {
  const { normalizeConfig } = await load('terminal-config.mjs');
  // 3차 분석 전 설정에는 rendererPolicy가 없다. 그때의 webgl: true는 기본값이 저장된 것이다.
  assert.equal(normalizeConfig({ webgl: true }).webgl, false);
  assert.equal(normalizeConfig({ webgl: true }).rendererPolicy, 2);
  // 옮긴 뒤 사용자가 켠 값은 다시 저장·불러와도 남는다.
  const chosen = normalizeConfig({ ...normalizeConfig({ webgl: true }), webgl: true });
  assert.equal(chosen.webgl, true);
  assert.equal(normalizeConfig(JSON.parse(JSON.stringify(chosen))).webgl, true);
});

test('글꼴 목록은 사용자 글꼴 → 기본 글꼴 → 한글 폴백 → monospace 순서이고 같은 이름은 한 번만', async () => {
  const { fontStack, normalizeConfig } = await load('terminal-config.mjs');
  assert.equal(fontStack(normalizeConfig({ fontFamily: 'Fira Code', fallbackFamily: 'D2Coding' }), "'Cascadia Mono', 'D2Coding', monospace"),
    "Fira Code, 'Cascadia Mono', 'D2Coding', monospace");
  assert.equal(fontStack(normalizeConfig({}), "'MesloLGS Nerd Font', Consolas, monospace"),
    "'MesloLGS Nerd Font', Consolas, 'D2Coding', 'Sarasa Mono K', 'NanumGothicCoding', monospace");
  assert.equal(fontStack(normalizeConfig({}), 'Consolas'), "Consolas, 'D2Coding', 'Sarasa Mono K', 'NanumGothicCoding', monospace");
});

test('xterm 옵션: 프로필 스킴이 있으면 설정 스킴과 덮어쓴 색보다 앞선다', async () => {
  const { terminalOptions, normalizeConfig } = await load('terminal-config.mjs');
  const config = normalizeConfig({ scheme: 'dracula', overrides: { background: '#000000' }, cursorStyle: 'bar', fontSize: 16 });
  const options = terminalOptions(config, { appTheme: 'dark', baseFont: 'monospace' });
  assert.deepEqual([options.fontSize, options.cursorStyle, options.theme.background, options.theme.red], [16, 'bar', '#000000', '#ff5555']);
  assert.equal(terminalOptions(config, { scheme: 'gruvbox-dark' }).theme.background, '#282828');
});

test('스크롤바 폭: 기본은 얇게(6px), 보통은 xterm 기본 14px, 모르는 값은 얇게. 눈금 테두리는 배경색', async () => {
  const { terminalOptions, normalizeConfig } = await load('terminal-config.mjs');
  const width = value => terminalOptions(normalizeConfig(value === undefined ? {} : { scrollbar: value })).overviewRuler.width;
  assert.deepEqual([width(undefined), width('thin'), width('normal'), width('wide')], [6, 6, 14, 6]);
  const theme = terminalOptions(normalizeConfig({})).theme;
  assert.equal(theme.overviewRulerBorder, theme.background);
});

test('스크롤바 막대 색은 글자색에 투명도를 준 값(스킴이 정한 값이 없을 때)', async () => {
  const { terminalOptions, normalizeConfig, withAlpha } = await load('terminal-config.mjs');
  assert.equal(withAlpha('#f0f0f0', 0.3), 'rgba(240, 240, 240, 0.3)');
  assert.equal(withAlpha('#abc', 0.5), 'rgba(170, 187, 204, 0.5)');
  assert.equal(withAlpha('rgb(1, 2, 3)', 0.6), 'rgba(1, 2, 3, 0.6)');
  assert.equal(withAlpha('var(--x)', 0.3), null);
  const theme = terminalOptions(normalizeConfig({ scheme: 'dracula' }), { appTheme: 'dark' }).theme;
  assert.equal(theme.scrollbarSliderBackground, withAlpha(theme.foreground, 0.42));
  assert.equal(theme.scrollbarSliderHoverBackground, withAlpha(theme.foreground, 0.68));
  assert.equal(theme.scrollbarSliderActiveBackground, withAlpha(theme.foreground, 0.78));
});

test('Shift+Enter: PowerShell 프롬프트에서는 진짜 Shift+Enter(win32-input-mode), 그 밖(에이전트 TUI)에서는 ESC CR', async () => {
  const { shiftEnterSequence, shiftEnterShell, shiftEnterTui } = await load('terminal-config.mjs');
  assert.equal(shiftEnterTui, '\x1b\r');
  assert.equal(shiftEnterShell, '\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_');
  assert.equal(shiftEnterSequence({ atPrompt: true }), shiftEnterShell);
  assert.equal(shiftEnterSequence({ atPrompt: false }), shiftEnterTui);
  assert.equal(shiftEnterSequence({ atPrompt: true, agentState: 'started' }), shiftEnterTui);
  assert.equal(shiftEnterSequence(undefined), shiftEnterTui);
});

test('키를 터미널 앱에 넘길 터미널(isAgentTerminal)과 지금 도는 에이전트(runningAgent)', async () => {
  const { isAgentTerminal, runningAgent } = await load('terminal-config.mjs');
  // PowerShell 셸: 프롬프트에서는 앱 단축키, 직접 친 에이전트가 도는 동안에는 CLI에 넘긴다.
  assert.equal(isAgentTerminal({ launcher: 'shell' }), false);
  assert.equal(isAgentTerminal({ launcher: 'pwsh', agentState: 'started', agentName: 'claude' }), true);
  assert.equal(isAgentTerminal({ launcher: 'shell', agentState: 'returned' }), false);
  // 앱이 띄운 에이전트: 시작 전·중에는 CLI, 끝나 돌아왔거나 실행 파일이 없으면 셸.
  assert.equal(isAgentTerminal({ launcher: 'claude' }), true);
  assert.equal(isAgentTerminal({ launcher: 'codex', agentState: 'missing' }), false);
  assert.equal(isAgentTerminal({ launcher: 'codex', agentState: 'returned' }), false);
  // 셸 통합이 없는 셸(WSL 등)은 키를 그 셸이 쓴다.
  assert.equal(isAgentTerminal({ launcher: 'wsl' }), true);
  assert.equal(isAgentTerminal(null), false);

  assert.equal(runningAgent({ launcher: 'shell', agentState: 'started', agentName: 'agy' }), 'agy');
  assert.equal(runningAgent({ launcher: 'agy' }), 'agy');
  assert.equal(runningAgent({ launcher: 'agy', agentState: 'returned' }), null);
  assert.equal(runningAgent({ launcher: 'shell' }), null);
  assert.equal(runningAgent({ launcher: 'wsl' }), null);
});

test('글자 크기 줌은 10~28 안에서, 0은 기본 크기', async () => {
  const { zoomedSize } = await load('terminal-config.mjs');
  assert.deepEqual([zoomedSize(14, 1), zoomedSize(28, 1), zoomedSize(10, -1), zoomedSize(20, 0)], [15, 28, 10, 14]);
});

test('터미널 줄의 파일 링크: 경로:줄(:칸)과 경로(줄,칸)만, 주소는 건너뛴다', async () => {
  const { findFileLinks } = await load('terminal-config.mjs');
  const pick = text => findFileLinks(text).map(({ path, line, column }) => [path, line, column]);
  assert.deepEqual(pick('error at src/app/main.ts:12:5 and lib\\util.js:3'), [['src/app/main.ts', 12, 5], ['lib\\util.js', 3, 1]]);
  assert.deepEqual(pick('C:\\repo\\Program.cs(42,7): error CS1002'), [['C:\\repo\\Program.cs', 42, 7]]);
  assert.deepEqual(pick('see https://example.com/a.js:10 and ./b.py:2'), [['./b.py', 2, 1]]);
  assert.deepEqual(pick('version 1.2.3 at 10:30 package.json'), [], '줄 번호 없는 이름과 시각은 링크가 아니다');
});

test('링크 경로는 터미널 폴더 기준 상대 경로로, 폴더 밖이면 null', async () => {
  const { relativeTo } = await load('terminal-config.mjs');
  assert.equal(relativeTo('C:\\repo', 'src/a.ts'), 'src/a.ts');
  assert.equal(relativeTo('C:\\repo\\', 'C:\\Repo\\src\\a.ts'), 'src/a.ts');
  assert.equal(relativeTo('C:\\repo', './lib/../src/b.ts'), 'src/b.ts');
  assert.equal(relativeTo('C:\\repo', '../other/x.ts'), null);
  assert.equal(relativeTo('C:\\repo', 'D:\\x\\y.ts'), null);
});

test('ordinary and OSC8 Ctrl links deduplicate, cancellation and unsafe destinations never open',async()=>{
  const {createWebActivator}=await import('../renderer/core/terminal-config.mjs');
  const opened=[],errors=[];
  let response=false;
  let clock=0;
  const activate=createWebActivator({modifier:()=>true,open:u=>opened.push(u.href),toast:()=>{},report:e=>errors.push(e),confirm:()=>response,now:()=>(clock+=1000)});
  const ctrl=()=>({ctrlKey:true});
  const url='https://example.com/';
  await activate(null,{},url);
  const click=ctrl();
  await activate(null,click,url);
  await activate(null,click,url,url);
  for(response of [false,undefined,true])await activate(null,ctrl(),url,'https://other.example/');
  for(const invalid of ['file:///test','javascript:void(0)','https://x:y@example.com'])await activate(null,ctrl(),invalid);
  assert.deepEqual(opened,[url,url]);
  assert.equal(errors.length,3);
});

// T12: 사용자 클릭 1회 = 외부 실행 1회. 더블클릭·연타·확인 창이 열린 동안의 클릭은 실행하지 않고, 실패하면 복구 동작.
test('T12 one launch per user click, pending confirm blocks repeats, launch failure offers retry and copy',async()=>{
  const {createWebActivator,repeatWindowMs}=await import('../renderer/core/terminal-config.mjs');
  let clock=0, fail=false, answer;
  const opened=[],toasts=[],copied=[];
  const activate=createWebActivator({modifier:()=>true,toast:(text,options)=>toasts.push({text,options}),report:()=>{},copy:t=>copied.push(t),
    open:async u=>{ if(fail) throw new Error('no handler'); opened.push(u.href); },
    confirm:()=>new Promise(r=>{answer=r;}),now:()=>clock});
  const url='https://example.com/a';
  await activate(null,{ctrlKey:true},url);                 // 1
  clock+=120; await activate(null,{ctrlKey:true},url);     // 더블클릭 두 번째: 무시
  clock+=repeatWindowMs+1; await activate(null,{ctrlKey:true},url);   // 창이 지난 다음 클릭: 2
  assert.deepEqual(opened,[url,url]);
  // 표시 주소가 다른 링크: 확인 창이 떠 있는 동안 다시 눌러도 창은 하나, 열기 1회.
  clock+=5000;
  const first=activate(null,{ctrlKey:true},'https://evil.example/','https://good.example/');
  clock+=5000; await activate(null,{ctrlKey:true},'https://evil.example/','https://good.example/');
  answer(true); await first;
  assert.deepEqual(opened,[url,url,'https://evil.example/']);
  // 실패: 오류 토스트에 다시 시도·주소 복사. 다시 시도는 실행 1회 더.
  fail=true; clock+=5000;
  await activate(null,{ctrlKey:true},'https://example.com/b');
  assert.equal(toasts.length,1);
  assert.equal(toasts[0].options.kind,'error');
  assert.deepEqual(toasts[0].options.actions.map(a=>a.label),['다시 시도','주소 복사']);
  fail=false;
  await toasts[0].options.action.run();
  await toasts[0].options.actions[1].run();
  assert.deepEqual(opened.at(-1),'https://example.com/b');
  assert.deepEqual(copied,['https://example.com/b']);
});
