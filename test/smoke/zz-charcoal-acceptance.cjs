// Opt-in because this exercises 27 viewport combinations with live disposable shells.
module.exports = async ({ command, evaluate, waitFor, assert, sleep, fixtures, shot }) => {
  if (process.env.HERMIT_CHARCOAL_ACCEPTANCE !== '1') return;
  // 창 단추는 실제 창에 남는다. 화면 너비를 바꾸기 전에 그 몫만 재서 고정한다.
  const metrics = (width, height, deviceScaleFactor) =>
    command('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor, mobile:false});
  const failures = [];
  const compose = text => command('Input.imeSetComposition',{text,selectionStart:text.length,selectionEnd:text.length});
  // 배율과 분할 수가 바뀐 뒤 실제 xterm 입력칸에서 조합·취소·확정을 다시 확인한다.
  const checkIme = async (count, width, scale) => {
    const key = [count,width,scale].join('/');
    const typed = () => evaluate('typedCommand(__v3.input)');
    const active = () => evaluate("__v3.input.host.querySelector('.composition-view.active')?.textContent ?? ''");
    await evaluate(`(() => {
      const pane = __v3.input = __v3.shells.find(p => p.host.offsetWidth && p.tab.workArea.current === p.tab);
      pane.terminal.focus();
      return true;
    })()`);
    await waitFor(() => evaluate('document.activeElement === __v3.input.terminal.textarea'), '한글 입력 초점 '+key);
    assert.equal(await typed(), '', key);
    await compose('ㅎ');
    await compose('하');
    await waitFor(async () => await active() === '하', '조합 중 '+key);
    await compose('');
    await waitFor(async () => await active() === '', '취소 '+key);
    assert.equal(await typed(), '', '취소한 글자가 남음 '+key);
    await compose('한');
    await waitFor(async () => await active() === '한', '확정 전 '+key);
    if (count === 4 && width === 1024) await shot('ime-'+Math.round(scale*100));
    await command('Input.insertText',{text:'한'});
    await waitFor(async () => (await typed()).includes('한'), '확정 '+key);
    await sleep(100);
    assert.equal(await typed(), '한', '한 번만 입력 '+key);
    await evaluate('api.input(__v3.input.id,String.fromCharCode(27)).then(()=>true)');
    await waitFor(async () => await typed() === '', '다음 시험 준비 '+key);
    console.log('IME-OK', key);
  };
  await evaluate(`(() => {
    window.__v3 = {saved:captureLayout(), shells:[], cwd:${JSON.stringify(fixtures[0].cwd)}};
    const style = document.documentElement.style;
    __v3.caption = style.getPropertyValue('--caption-w');
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;width:var(--caption-w)';
    document.body.append(probe);
    style.setProperty('--caption-w', getComputedStyle(probe).width);
    probe.remove();
    return true;
  })()`);
  try {
    await metrics(1920,1080,1);
    // Use the normal empty-workspace renderer without replacing a live tab.
    await evaluate(`(() => {
      const empty = __v3.empty = document.createElement('div');
      empty.className = 'pane-empty';
      Object.assign(empty.style, {position:'fixed', inset:'50px auto auto 30px', width:'980px',
        height:'660px', zIndex:100, background:'var(--terminal)'});
      document.body.append(empty);
      renderWelcome({empty,tabs:new Set()});
      return true;
    })()`);
    await waitFor(()=>evaluate("!!__v3.empty.querySelector('.welcome-ascii')"),'welcome');
    await shot('v3-welcome');
    await evaluate("__v3.empty.style.width='350px';true");
    await waitFor(()=>evaluate(`(() => {
      const pre = __v3.empty.querySelector('.welcome-ascii');
      return pre.textContent.startsWith('>_ hermit') && pre.scrollWidth <= pre.clientWidth + 1;
    })()`),'compact welcome');
    await evaluate("__v3.empty.style.width='240px';true");
    await waitFor(()=>evaluate("__v3.empty.querySelector('.welcome-ascii').textContent === '>_ hermit'"),'좁은 한 줄 배너');
    assert.equal(await evaluate("hermitWelcomeTui.resolveBanner('custom','한글 test')"),'한글 test');
    await evaluate('__v3.empty.remove();true');
    const layout = async count => {
      await evaluate(`(async () => {
        const v = __v3;
        if (document.body.classList.contains('panel-maximized'))
          toggleMaximizedPanel(panelTree.querySelector('[data-maximized]'));
        if (${count} > 1) applyLayoutPreset(${count} === 2 ? 'columns' : 'grid');
        const targets = ${count} === 1 ? [workAreaFor().panel] : leaves();
        for (const panel of targets) {
          let p = v.shells.find(p => p.tab.workArea.panel === panel);
          if (!p) {
            p = await newShellTab(v.cwd,panel.workArea);
            v.shells.push(p);
          }
          selectTab(p.tab,true);
        }
        if (${count} === 1 && leaves().length > 1) toggleMaximizedPanel(targets[0]);
        return true;
      })()`);
      await waitFor(() => evaluate('__v3.shells.every(p=>p.atPrompt)'), 'PowerShell prompts', 45000);
    };
    for (const count of [1,2,4]) {
      await layout(count);
      for (const scale of [1,1.25,1.5]) {
        // Let Chromium and xterm process a DPI change before resizing the window.
        await metrics(1440,900,scale);
        await sleep(500);
        for (const [width,height] of [[1920,1080],[1366,768],[1024,738]]) {
          await metrics(width,height,scale);
          await sleep(600);
          const result = await evaluate(`(() => {
            const panels = leaves().filter(p=>p.offsetWidth);
            const issues = [];
            const bottom = byId('agent-usage').getBoundingClientRect().top;
            for (const panel of panels) {
              const p = panel.workArea.current.activePane;
              const rect = panel.getBoundingClientRect();
              const screen = p.host.querySelector('.xterm-screen').getBoundingClientRect();
              const boundary = Math.min(rect.bottom,bottom,p.host.getBoundingClientRect().bottom);
              if (!screen.height || screen.bottom > boundary+2)
                issues.push({lastRow:screen.bottom,boundary,rows:p.terminal.rows,fit:p.fit.proposeDimensions()?.rows});
              for (const [name, selector] of [['menu', '.pane-head [data-act=menu][aria-haspopup=menu]'], ['add', '.pane-add']]) {
                const button = panel.querySelector(selector);
                const r = button?.getBoundingClientRect();
                if (!r?.width || !r.height || r.left < rect.left-1 || r.right > rect.right+1 ||
                    !button.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))) issues.push(name);
              }
              const strip = panel.querySelector('.pane-tabs');
              if (strip.clientWidth < 1) issues.push('tabs');
            }
            if (document.documentElement.scrollWidth > innerWidth+1) issues.push('page');
            return {viewport:[innerWidth,innerHeight,Number(devicePixelRatio.toFixed(3)),panels.length],issues};
          })()`);
          if (result.issues.length || result.viewport.join() !== [width,height,scale,count].join())
            failures.push({count,width,height,scale,result});
          await checkIme(count,width,scale);
        }
      }
      console.log('S9 layout',count, 'cumulative failures',failures.length);
      await shot('v3-layout-' + count);
    }
    console.log('S9 layout details',JSON.stringify(failures.slice(0,3)));
    await metrics(1366,768,1.25);
    await sleep(450);
    await evaluate(`(() => {
      const p = __v3.p = currentPane();
      toggleMaximizedPanel(p.tab.workArea.panel);
      p.terminal.focus();
      return true;
    })()`);
    await sleep(400);
    await shot('v3-focus');
    await evaluate(`api.input(__v3.p.id, "Write-Output 'AB한글1234'\\r").then(()=>true)`);
    await waitFor(() => evaluate(`__v3.p.records.some(r=>r.output.includes('AB한글1234'))`),'Korean PTY output',20000);
    const selected = await evaluate(`(() => {
      const t = __v3.p.terminal, b = t.buffer.active;
      for (let y=b.length-1;y>=0;y--) {
        const line = b.getLine(y).translateToString(true);
        if (line !== 'AB한글1234') continue;
        t.select(0,y,10);
        const value = t.getSelection();
        t.clearSelection();
        return value;
      }
      return null;
    })()`);
    assert.equal(selected,'AB한글1234');
    await evaluate(`__v3.p.terminal.focus();true`);
    await compose('ㅎ');
    await compose('하');
    await compose('');
    await sleep(100);
    assert.equal(await evaluate("typedCommand(__v3.p).includes('하')"),false);
    await compose('한');
    await evaluate('toggleMaximizedPanel(__v3.p.tab.workArea.panel);true');
    await sleep(400);
    assert.equal(await evaluate("__v3.p.host.querySelector('.composition-view.active')?.textContent"),'한');
    await command('Input.insertText',{text:'한'});
    await waitFor(()=>evaluate("typedCommand(__v3.p).includes('한')"),'Hangul commit',10000);
    assert.equal(await evaluate("typedCommand(__v3.p).split('한').length-1"),1);
    console.log('S9 PTY, selection, IME cancellation and commit passed');
    await command('Emulation.setEmulatedMedia',{features:[{name:'forced-colors',value:'active'},{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await evaluate(`matchMedia('(forced-colors: active)').matches &&
      matchMedia('(prefers-reduced-motion: reduce)').matches && !!document.querySelector('.workspace-panel[data-focused=true] .pane-tabbar')`),true);
    assert.equal(failures.length,0,failures.map(f=>[f.count,f.width,f.scale].join('/')).join(', '));
  } finally {
    await command('Emulation.setEmulatedMedia',{features:[]});
    await command('Emulation.clearDeviceMetricsOverride',{});
    await evaluate(`(async () => {
      document.documentElement.style.setProperty('--caption-w', __v3.caption);
      __v3.empty?.remove();
      for (const p of __v3.shells) await closePane(p,{confirm:false});
      restoreLayoutSnapshot(__v3.saved);
      delete window.__v3;
      return true;
    })()`);
  }
};
