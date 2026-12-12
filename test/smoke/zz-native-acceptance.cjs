// Opt in only. Opens a local test page, a notification and three real TUIs; never submits input.
module.exports = async ({evaluate,command,sleep,fixtures,shot,assert})=>{
  if (process.env.HERMIT_NATIVE_ACCEPTANCE !== '1') return;
  const http=require('node:http');
  const hits=[];
  const server=http.createServer((req,res)=>{
    if(req.url==='/hermit-check') hits.push(/Chrome/.test(req.headers['user-agent']));
    res.setHeader('content-type','text/html; charset=utf-8');
    res.end('<title>Hermit link test</title><p>Hermit · 기본 브라우저 연결 확인</p>');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  try {
    const url = 'http://127.0.0.1:'+server.address().port+'/hermit-check';
    await evaluate(`(async()=>{
      const p=await newShellTab(${JSON.stringify(fixtures[0].cwd)},workAreaFor());
      window.__nativePane=p;
      const activate=p.terminal.options.linkHandler.activate;
      const click = new MouseEvent('click',{ctrlKey:true});
      await activate(click,${JSON.stringify(url)});
      await activate(click,${JSON.stringify(url)});
      return true;
    })()`);
    await sleep(3500);
    console.log('native link',hits);
    assert.deepEqual(hits,[true]);
    console.log('notification requested',await evaluate('api.notify({title:"Hermit 알림 시험",body:"작업 알림 표시 확인",eventKey:"hermit-native-test"})'));
    await evaluate('closeTab(window.__nativePane.tab,{confirm:false})');
  } finally {server.close();}
  for (const agent of ['codex','claude','agy']) {
    const exe=process.env['HERMIT_TEST_'+agent.toUpperCase()];
    if(!exe) throw Error(agent+' executable not set');
    await evaluate(`(async()=>{
      const p=await openWorkspace(${JSON.stringify(fixtures[0].cwd)},${JSON.stringify(agent)},undefined,${JSON.stringify(exe)},workAreaFor(),true);
      window.__nativePane=p;
      window.__wheels=0;
      p.host.addEventListener('wheel',()=>window.__wheels++,true);
      return true;
    })()`);
    await sleep(6500);
    const rect = await evaluate('(()=>{const p=window.__nativePane,r=p.host.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),state:p.agentState,buffer:p.terminal.buffer.active.type,lines:p.terminal.buffer.active.baseY}})()');
    await command('Input.dispatchMouseEvent',{type:'mouseWheel',x:rect.x,y:rect.y,deltaX:0,deltaY:-120});
    await sleep(300);
    const wheels=await evaluate('window.__wheels');
    console.log('native wheel',agent,JSON.stringify(rect),wheels);
    assert.equal(wheels,1);
    await shot('native-'+agent);
    await evaluate('closeTab(window.__nativePane.tab,{confirm:false})');
  }
};
