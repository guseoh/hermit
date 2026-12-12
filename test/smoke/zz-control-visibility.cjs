module.exports=async({evaluate,assert})=>{
  const result=await evaluate(`(async()=>{
    const visible=${require('../visible-control.cjs')};
    const box=document.createElement('div'),button=document.createElement('button');
    box.style.cssText='position:fixed;left:100px;top:100px;overflow:hidden;width:100px;height:100px;z-index:9999';
    button.style.cssText='width:80px;height:32px';
    box.append(button);
    document.body.append(box);
    try {
      const shown=visible(button).ok;
      box.style.height='18px';
      const clipped=visible(button).ok;
      box.style.height='100px';
      box.style.opacity=0;
      return [shown,clipped,visible(button).ok];
    } finally { box.remove(); }
  })()`);
  assert.deepEqual(result,[true,false,false]);
  const diagnosis=await evaluate(`(async()=>{
    const before=JSON.stringify(hermitTerminalConfig.get());
    const rows=[];
    for(let i=0;i<4;i++){
      await hermitIssueDiagnostic(i);
      const host=document.querySelector('#workbench-tools-dialog .tool-content');
      rows.push([!!host.querySelector('[role=status]')?.textContent,host.querySelectorAll('button').length]);
      toolsDialog.close();
    }
    return [before===JSON.stringify(hermitTerminalConfig.get()),...rows];
  })()`);
  assert.deepEqual(diagnosis,[true,...Array(4).fill([true,2])]);
};
