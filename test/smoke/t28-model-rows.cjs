// 모델 창: Antigravity는 모델 한 줄과 추론 수준으로 나눠 고르고, 넘기는 값은 CLI가 준 이름이다.
// 내 설정의 모델·추론과 CLI가 권하는 모델을 섞어 말하지 않고, 단계가 많아도 눈금이 잘리지 않는다.
module.exports = async ({ evaluate, assert, shot }) => {
  const open = (provider, mode, ctx, models, config) => evaluate(`(async()=>{
    window.__t28?.();
    const bar=hermitComposerBar,p=${JSON.stringify(provider)},before=[bar.capsCache.get(p),bar.cliConfigCache.get(p)];
    bar.capsCache.set(p,{model:{supported:true,flag:'--model'},effort:{supported:true,flag:'--effort',values:['none','low','medium','high','xhigh','max','ultra','persistent']}});
    bar.cliConfigCache.set(p,{at:Date.now()+1e6,data:${JSON.stringify(config)}});
    const host=document.createElement('div'),trigger=document.createElement('button'),pop=document.createElement('div');
    host.style.cssText='position:fixed;inset:0;z-index:9999;background:var(--surface-canvas)';trigger.style.cssText='position:fixed;top:0;left:10px;width:60px;height:10px';
    pop.className='composer-model-popover';pop.hidden=true;host.append(trigger,pop);document.body.append(host);
    const ctx={provider:p,permission:'default',session:null,...${JSON.stringify(ctx)}},sent=[];
    const ctl=bar.createModelPopoverController({popoverEl:pop,triggerEl:trigger,mode:${JSON.stringify(mode)},getContext:()=>ctx,onSync(){},
      onConfigChange:({source,...patch})=>{sent.push(patch);Object.assign(ctx,patch);},
      fetchCatalog:async()=>({source:'cli',fetchedAt:1,expiresAt:2,models:${JSON.stringify(models)}})});
    window.__t28=()=>{ctl.destroy();host.remove();before[0]?bar.capsCache.set(p,before[0]):bar.capsCache.delete(p);before[1]?bar.cliConfigCache.set(p,before[1]):bar.cliConfigCache.delete(p);delete window.__t28;delete window.__t28read;};
    window.__t28read=()=>({open:ctl.isOpen(),sent,toggle:pop.querySelector('.cmp-model-toggle-value').textContent,
      rows:[...pop.querySelectorAll('[data-model-id]')].map(r=>[r.querySelector('strong').textContent,r.querySelector('.cmp-row-badge')?.textContent??'',r.dataset.modelId]),
      active:pop.querySelector('[data-model-id][data-active=true]')?.dataset.modelId,effort:pop.querySelector('.cmp-effort-label').textContent,
      ends:[...pop.querySelectorAll('.cmp-effort-step-label')].map(l=>l.textContent),cut:[...pop.querySelectorAll('.cmp-effort-step-label,.cmp-pop-row strong')].filter(l=>l.scrollWidth>l.clientWidth).map(l=>l.textContent),
      steps:[...pop.querySelectorAll('.cmp-effort-track .cmp-effort-btn')].map(b=>b.dataset.effort),reset:!!pop.querySelector('.cmp-effort-reset')});
    ctl.open();await new Promise(r=>setTimeout(r,60));pop.querySelector('.cmp-model-toggle').click();
    return __t28read();
  })()`);
  const press = selector => evaluate(`(()=>{const el=document.querySelector('.composer-model-popover:popover-open ${selector}');el.click();return __t28read()})()`);
  const key = name => evaluate(`(()=>{document.querySelector('.composer-model-popover:popover-open .cmp-effort-track').dispatchEvent(new KeyboardEvent('keydown',{key:'${name}',bubbles:true,cancelable:true}));return __t28read()})()`);
  const agy = ['helium', '4-hydrogen'].flatMap(name => ['high', 'xhigh', 'medium', 'low'].map(level => ({ id: `gemini-${name}-${level}`, label: `Gemini ${name === 'helium' ? 'Helium' : 'Hydrogen'} (${level})`, efforts: [level] })));
  try {
    // ── Antigravity ──
    let s = await open('agy', 'chat', { model: 'gemini-4-hydrogen-high', effort: null }, agy, { model: null });
    assert.deepEqual(s.rows.map(row => row[0]), ['CLI 기본값', 'Gemini Helium', 'Gemini Hydrogen']);
    assert.deepEqual([s.toggle, s.active, s.effort, s.steps, s.reset], ['Gemini Hydrogen', 'gemini-4-hydrogen-high', '높음', ['low', 'medium', 'high', 'xhigh'], false]);
    await shot('t28-agy');
    s = await key('ArrowLeft');
    assert.deepEqual([s.open, s.effort, s.sent], [true, '중간', [{ model: 'gemini-4-hydrogen-medium', effort: null }]], '수준만 바꾸면 창을 닫지 않는다');
    await key('Home'); s = await key('ArrowLeft');
    assert.deepEqual([s.effort, s.sent.length], ['낮음', 2], '이름에 든 수준에는 고르지 않음이 없다');
    s = await press('[data-model-id^=gemini-helium]');
    assert.deepEqual([s.open, s.sent.at(-1)], [false, { model: 'gemini-helium-low', effort: null }], '다른 모델로 바꿔도 쓰던 수준을 지킨다');
    // 예전에 이름과 다른 수준을 함께 고른 대화: 어느 쪽인지 정하지 않고 다시 고르게 한다.
    s = await open('agy', 'chat', { model: 'gemini-helium-high', effort: 'low' }, agy, { model: null });
    assert.equal(s.effort, '추론 수준 재선택');
    s = await open('agy', 'terminal', { model: 'gemini-helium-high', effort: null }, agy, { model: null });
    await key('ArrowRight'); s = await press('.cmp-model-actions .primary');
    assert.deepEqual([s.open, s.sent.map(({ nextOnly: _, ...patch }) => patch)], [false, [{ model: 'gemini-helium-xhigh' }]], '터미널은 적용을 눌러야 한 번 나간다');

    // ── Codex ──
    const codex = [{ id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra', desc: 'Most capable', recommended: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'] }, { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', efforts: ['low', 'medium', 'high'] }];
    s = await open('codex', 'chat', { model: 'gpt-6.3-astra', effort: null }, codex, { model: 'gpt-6.2-sol', effort: 'medium', source: 'config.toml' });
    assert.deepEqual(s.rows.map(row => row.slice(0, 2)), [['내 설정 · GPT-6.2 Sol', ''], ['GPT-6.3 Astra', '권장'], ['GPT-6.2 Sol', '']]);
    assert.deepEqual([s.toggle, s.effort, s.ends, s.cut], ['GPT-6.3 Astra', '내 설정 (중간)', ['낮음', 'persistent'], []]);
    await shot('t28-codex');

    // ── Claude: 추론 수준은 모델의 버전을 이 대화에서 확인한 때만 말한다 ──
    const claude = [{ id: 'opus', label: 'Opus' }, { id: 'sonnet', label: 'Sonnet' }], config = { model: 'sonnet', efforts: { 'claude-opus-5-6': 'high' }, source: 'settings.json' };
    await evaluate("hermitSessions.rememberAlias('claude','opus','claude-opus-5-6')");
    s = await open('claude', 'chat', { model: 'opus', effort: null }, claude, config);
    assert.deepEqual([s.toggle, s.rows[0][0], s.rows[1].slice(0, 2), s.effort], ['Opus', '내 설정 · Sonnet', ['Opus', '지난번 5.6'], 'CLI 기본값']);
    s = await open('claude', 'chat', { model: 'opus', effort: null, session: { model: 'claude-opus-5-6' } }, claude, config);
    assert.deepEqual([s.toggle, s.effort], ['Opus 5.6', '내 설정 (높음)']);
    await shot('t28-claude');
  } finally { await evaluate('window.__t28?.();0'); }
};
