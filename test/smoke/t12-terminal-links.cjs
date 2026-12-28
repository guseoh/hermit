// T12: 터미널 링크 Ctrl+클릭을 실제 마우스 사건으로. 외부 실행은 브라우저 대신 기록(HERMIT_LINK_LOG)으로 센다.
// 클릭 1회 = 실행 1회(OSC 8 + 주소 인식이 겹친 링크, 더블클릭 포함), Ctrl 없으면 0회, 확인 창이 떠 있는 동안 다시 눌러도 창 1개,
// 실행 실패 시 복구 동작(다시 시도·주소 복사), Markdown·PDF·소스 경로 링크는 기존대로 탭으로 열림.
module.exports = async ({ command, evaluate, waitFor, sleep, assert, fs, path, fixtures, profile }) => {
  const { makePdf } = require('../fixtures/make-pdf.cjs');
  const dir = fixtures[0].cwd, log = path.join(profile, 'links.log');
  fs.mkdirSync(path.join(dir, 't12', 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 't12', 'notes.md'), '# T12 노트\n\n본문\n');
  fs.writeFileSync(path.join(dir, 't12', 'doc.pdf'), makePdf({ pages: 2 }));
  fs.writeFileSync(path.join(dir, 't12', 'src', 'app.js'), 'const a = 1;\nconst b = 2;\nconst c = 3;\n');
  const readLog = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  const offset = readLog().length;
  const launches = () => readLog().slice(offset);
  const osc = (target, text) => `\x1b]8;;${target}\x07${text}\x1b]8;;\x07`;
  const lines = {
    plain: 'plain https://example.com/t12-plain end',
    osc: 'osc ' + osc('https://example.com/t12-osc', 'https://example.com/t12-osc') + ' end',
    mismatch: 'mis ' + osc('https://evil.example/t12', 'https://good.example/') + ' end',
    fail: 'fail https://launch-fail.invalid/t12 end',
    md: 'md t12/notes.md:1 end', pdf: 'pdf t12/doc.pdf:1 end', code: 'code t12/src/app.js:3 end'
  };
  await evaluate(`(async()=>{
    const p=await newShellTab(${JSON.stringify(dir)},workAreaFor()); window.__t12={p};
    p.promptDirectory=${JSON.stringify(dir)};
    // 셸이 늦게 뜨면 직접 써 넣은 줄을 첫 프롬프트가 지운다. 프롬프트가 나온 뒤에 쓴다.
    for(const end=Date.now()+40000;p.atPrompt!==true;){if(Date.now()>end)throw new Error('프롬프트가 나오지 않음');await new Promise(r=>setTimeout(r,100));}
    await new Promise(r=>setTimeout(r,1200));
    await new Promise(r=>p.terminal.write('\\x1b[2J\\x1b[H'+${JSON.stringify(Object.values(lines).join('\r\n'))}+'\\r\\n',r));
    selectTab(p.tab); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    return true;
  })()`);
  // 버퍼에서 글자를 찾아 그 칸의 화면 좌표를 돌려준다(좁은 창에서 줄이 꺾여도 이어서 찾는다).
  const point = needle => evaluate(`(()=>{const p=__t12.p,t=p.terminal,b=t.buffer.active,screen=t.element.querySelector('.xterm-screen').getBoundingClientRect();
    const w=screen.width/t.cols,h=screen.height/t.rows,needle=${JSON.stringify(needle)};
    let hit=null;
    for(let y=b.length-1;y>=0;y--){
      if(b.getLine(y)?.isWrapped)continue;
      let s='',end=y;
      for(;;end++){const l=b.getLine(end);if(!l)break;s+=l.translateToString(true);if(!b.getLine(end+1)?.isWrapped)break;}
      const i=s.indexOf(needle);
      if(i>=0){const at=i+Math.min(3,needle.length-1);hit={row:y+Math.floor(at/t.cols),col:at%t.cols};break;}
    }
    if(!hit)return null;
    if(hit.row<b.viewportY||hit.row>=b.viewportY+t.rows)t.scrollToLine(Math.max(0,hit.row-1));
    return {x:screen.left+hit.col*w+w/2,y:screen.top+(hit.row-b.viewportY)*h+h/2};})()`);
  const click = async (needle, { ctrl = true, count = 1 } = {}) => {
    const at = await point(needle);
    assert.ok(at, 'on screen: ' + needle);
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y, modifiers: ctrl ? 2 : 0 });
    await sleep(120);
    for (let n = 1; n <= count; n++) for (const type of ['mousePressed', 'mouseReleased'])
      await command('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: n, modifiers: ctrl ? 2 : 0 });
    await sleep(250);
  };
  const out = {};
  try {
    await click('https://example.com/t12-plain');
    out.plain = launches().length;
    await click('https://example.com/t12-plain', { count: 2 });   // 더블클릭(창 안): 실행 없음
    out.double = launches().length;
    await sleep(900);
    await click('https://example.com/t12-plain');                  // 창이 지난 다음 클릭: 1회
    out.later = launches().length;
    await click('https://example.com/t12-osc');                    // OSC 8 + 주소 인식이 겹친 링크
    out.osc = launches().filter(u => u.endsWith('t12-osc')).length;
    await click('https://example.com/t12-plain', { ctrl: false });  // Ctrl 없음
    out.noCtrl = launches().length;
    // 표시 주소와 다른 목적지: 확인 창이 떠 있는 동안 다시 눌러도 창은 하나. 취소하면 0회.
    await click('https://good.example/');
    await click('https://good.example/');
    out.dialogs = await evaluate('document.querySelectorAll("dialog[open]").length');
    await evaluate('[...document.querySelectorAll("dialog[open] button")].find(b=>/취소/.test(b.textContent))?.click();0');
    await sleep(200);
    out.cancelled = launches().filter(u => u.includes('evil.example')).length;
    // 실행 실패: 복구 동작.
    await click('https://launch-fail.invalid/t12');
    await waitFor(() => evaluate('[...document.querySelectorAll(".toast")].some(t=>t.textContent.includes("브라우저를 열지 못했습니다"))'), 'failure toast');
    out.recovery = await evaluate(`(()=>{const t=[...document.querySelectorAll('.toast')].find(t=>t.textContent.includes('브라우저를 열지 못했습니다'));
      return [...t.querySelectorAll('.toast-action')].map(b=>b.textContent);})()`);
    await evaluate(`[...document.querySelector('.toast:has(.toast-action-secondary)').querySelectorAll('.toast-action')].find(b=>b.textContent==='주소 복사').click();0`);
    await sleep(200);
    out.copied = await evaluate('api.readClipboard()');
    out.failLaunches = launches().filter(u => u.includes('launch-fail')).length;
    // 파일 링크 회귀: Markdown·PDF·소스(줄).
    const opened = async needle => {
      // 탭을 다시 보이면 크기가 바뀌어 ConPTY가 자기 화면으로 다시 그린다(직접 써 넣은 줄은 지워짐). 자리 잡은 뒤 다시 쓴다.
      await evaluate(`(async()=>{selectTab(__t12.p.tab);await new Promise(r=>setTimeout(r,400));
        await new Promise(r=>__t12.p.terminal.write('\\r\\n'+${JSON.stringify([lines.md, lines.pdf, lines.code].join('\r\n'))}+'\\r\\n',r));return true;})()`);
      await click(needle);
      await sleep(600);
      return evaluate('(()=>{const c=workAreaFor().current;return {name:c?.name,kind:c?.fileView?.kind??null};})()');
    };
    out.md = await opened('t12/notes.md:1');
    out.pdf = await opened('t12/doc.pdf:1');
    out.code = await opened('t12/src/app.js:3');
    console.log('T12 links', JSON.stringify({ out, launches: launches() }));
    assert.deepEqual([out.plain, out.double, out.later, out.osc, out.noCtrl], [1, 1, 2, 1, 3], 'one launch per click');
    assert.deepEqual([out.dialogs, out.cancelled], [1, 0], 'pending confirm');
    assert.deepEqual([out.recovery, out.copied, out.failLaunches], [['다시 시도', '주소 복사'], 'https://launch-fail.invalid/t12', 0], 'recovery');
    assert.deepEqual([out.md.name, out.pdf.name, out.pdf.kind, out.code.name], ['notes.md', 'doc.pdf', 'pdf', 'app.js'], 'file links');
  } finally {
    await evaluate(`(async()=>{document.querySelectorAll('dialog[open]').forEach(d=>d.close());await closePane(__t12.p,{confirm:false});delete window.__t12;return true;})()`).catch(() => {});
    fs.rmSync(path.join(dir, 't12'), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
};
