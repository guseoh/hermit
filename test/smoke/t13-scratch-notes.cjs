module.exports = async ({evaluate,assert,profile,path}) => {
  const result = await evaluate(`(async()=>{
    setDrawer(false);
    const count=panes.size, total=noteTabs.size;
    byId('quick-scratch-note').click();
    const t=scratchNotes.current;
    await t.setView('source');
    const e=t.host.querySelector('.note-source');
    const out=[panes.size-count,noteTabs.size-total,byId('terminals').contains(t.host),!currentPane()];
    e.value='한글 초안';
    e.dispatchEvent(new Event('input',{bubbles:true}));
    e.setSelectionRange(1,3);
    await toggleTerminalPanel();
    await toggleTerminalPanel();
    out.push(e.selectionStart,e.selectionEnd);
    scratchNotes.remove(t);
    floatingNotes.show(t);
    floatingNotes.remove(t);
    scratchNotes.show(t);
    const save=t.flushSave;
    t.file=${JSON.stringify(path.join(profile,'hermit-test-duplicate.md'))};
    showNote({id:crypto.randomUUID(),file:t.file.toUpperCase()},'scratch');
    t.flushSave=async()=>{throw Error('test')};
    out.push(noteTabs.size-total,await scratchNotes.close(t),scratchNotes.current===t,t.text,
      scratchNotes.model().selectedId==='note:'+t.id,!dockTabs().includes(t));
    t.file=null;
    t.flushSave=save;
    e.value='';
    e.dispatchEvent(new Event('input',{bubbles:true}));
    t.dirty=false;
    await scratchNotes.close(t);
    setDrawer(false);
    return out;
  })()`);
  assert.deepEqual(result,[0,1,true,true,1,3,1,false,true,'한글 초안',true,true]);
};
