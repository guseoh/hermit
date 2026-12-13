module.exports=async({evaluate,assert,fs,path,fixtures,command,waitFor})=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hermit-scratch-mixed-'));
  try {
    await evaluate(`(async()=>{
      window.__mixed={folder:hermitNotes.getFolder(),shells:[],notes:[],input:[]};
      await hermitNotes.setFolder(${JSON.stringify(dir)});
      for(let i=0;i<2;i++)__mixed.shells.push(await newDockTerminal(${JSON.stringify(fixtures[0].cwd)}));
      return true;
    })()`);
    await waitFor(()=>evaluate('__mixed.shells.every(p=>p.running&&p.atPrompt)'),'scratch prompts');
    await evaluate(`(async()=>{
      for(const p of __mixed.shells) {
        selectTab(p.tab);
        await new Promise(r=>p.terminal.write('line\\r\\n'.repeat(300),r));
        p.terminal.scrollToLine(37);
        // DECSET 1004 reports focus changes even without a keystroke.
        p.terminal.onData(data=>{
          if(data!==String.fromCharCode(27)+'[I' && data!==String.fromCharCode(27)+'[O')
            __mixed.input.push(data);
        });
      }
      return true;
    })()`);
    for(let i=0;i<3;i++){
      await evaluate(`(async()=>{
        selectTab(__mixed.shells[${i%2}].tab);
        const note=newNote('scratch');
        __mixed.notes.push(note);
        await note.setView('source');
        return true;
      })()`);
      assert.ok(await evaluate('document.activeElement.matches(".note-source")&&!currentPane()'));
      await command('Input.insertText',{text:'한글 메모 '+i});
      for(const type of ['keyDown','char','keyUp'])await command('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,...(type==='char'?{text:'\r'}:{})});
      await command('Input.insertText',{text:'두 번째 줄'});
      const saved=await evaluate(`(async()=>{
        const t=scratchNotes.current;
        t.host.querySelector('.note-source').setSelectionRange(2,2);
        const result=await t.flushSave();
        return [result?.ok,t.file];
      })()`);
      assert.ok(saved[0]);
      assert.equal(fs.readFileSync(saved[1],'utf8').replaceAll('\r',''),'한글 메모 '+i+'\n두 번째 줄');
    }
    assert.deepEqual(await evaluate(`(()=>{
      const positions=__mixed.notes.map(t=>{scratchNotes.show(t);return t.host.querySelector('.note-source').selectionStart;});
      const scroll=__mixed.shells.map(p=>{selectTab(p.tab);return p.terminal.buffer.active.viewportY;});
      return [positions,scroll,__mixed.input];
    })()`),[[2,2,2],[37,37],[]]);
  }finally{
    await evaluate(`(async()=>{
      for(const t of __mixed.notes)await scratchNotes.close(t);
      for(const p of __mixed.shells)await closePane(p,{confirm:false});
      await api.notesFolderSet(__mixed.folder);
      cachedNotesFolder=__mixed.folder;
      localStorage.setItem(notesFolderKey,cachedNotesFolder);
      setDrawer(false);delete window.__mixed;
    })()`);
    fs.rmSync(dir,{recursive:true,force:true});
  }
};
