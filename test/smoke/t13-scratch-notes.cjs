// 스크래치 메모(2026-12-20): 사이드바 '스크래치' 단추는 지금 작업 영역의 일반 탭으로 임시 메모를 연다(아래 서랍을 쓰지 않는다).
// 같은 파일을 다시 열면 새 탭을 만들지 않고, 저장에 실패하면 닫지 않고 내용을 지킨다.
module.exports = async ({evaluate,assert,profile,path}) => {
  const result = await evaluate(`(async()=>{
    setDrawer(false);
    const count=panes.size, total=noteTabs.size;
    byId('quick-scratch-note').click();
    const t=[...noteTabs.values()].at(-1);
    await t.setView('source');
    const e=t.host.querySelector('.note-source');
    const out=[panes.size-count,noteTabs.size-total,!!t.workArea,t.workArea===workAreaFor(),t.workArea?.current===t,
      byId('floating-terminal').hidden,t.name.startsWith('제목 없는 메모'),!currentPane()];
    e.value='한글 초안';
    e.dispatchEvent(new Event('input',{bubbles:true}));
    const save=t.flushSave;
    t.file=${JSON.stringify(path.join(profile,'hermit-test-duplicate.md'))};
    showNote({id:crypto.randomUUID(),file:t.file.toUpperCase()},'scratch');
    t.flushSave=async()=>{throw Error('test')};
    out.push(noteTabs.size-total,await closeDocumentTab(t),noteTabs.has(t.id),t.text);
    t.file=null;
    t.flushSave=save;
    e.value='';
    e.dispatchEvent(new Event('input',{bubbles:true}));
    t.dirty=false;
    await closeDocumentTab(t);
    out.push(noteTabs.has(t.id));
    return out;
  })()`);
  assert.deepEqual(result,[0,1,true,true,true,true,true,true,1,false,true,'한글 초안',false]);
};
