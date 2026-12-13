// Real xterm paste into a disposable shell. An execution switch before Enter must
// prevent submission. No CLI or command is launched by the pasted text.
module.exports=async({evaluate,assert,fixtures,waitFor})=>{
  await evaluate(`newShellTab(${JSON.stringify(fixtures[0].cwd)},workAreaFor()).then(p=>{window.__guard=p;return true;})`);
  try {
    await waitFor(()=>evaluate('__guard.atPrompt && __guard.running'),'prompt ready');
    const result=await evaluate(`(async()=>{
      const p=__guard, original=p.runId;
      let outcome;
      const confirmation=new Promise(r=>outcome=r);
      await ptyBridge.pasteToActiveTerminal('# placeholder',{pane:p,submit:true,focus:false,onSubmit:outcome});
      p.runId='replacement';
      const status=await confirmation;
      p.runId=original;
      return [status,p.atPrompt];
    })()`);
    assert.deepEqual(result,['manual',true]);
  }finally{
    await evaluate('closePane(__guard,{confirm:false}).then(()=>{delete window.__guard;return true;})');
  }
};
