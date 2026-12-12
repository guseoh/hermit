// Event identity includes the attempt. A pending external write is never replayed.
export function restoreCommands(raw) {
  return Array.isArray(raw) ? raw.filter(c=>c?.version===1 && typeof c.id==='string')
    .slice(-128).map(c=>({...c,state:c.state==='pending'?'unknown':c.state})) : [];
}

export function claim(run, command, current) {
  const {id,version,expected,op}=command;
  if(version!==1 || !id || expected!==current || run.commands?.some(c=>c.id===id)) return null;
  const entry={id,version,expected,op,state:'pending',at:Date.now()};
  const list=run.commands??=[];
  if(list.length>=128) {
    const index=list.findIndex(c=>!['pending','unknown'].includes(c.state));
    if(index<0)return null;
    list.splice(index,1);
  }
  list.push(entry);
  return entry;
}

export async function externalWrite(record, op, notify, perform) {
  const {run}=record;
  if(run.commands?.some(c=>c.op===op && ['pending','unknown','done'].includes(c.state))) throw Error('기존 작업 결과를 먼저 확인하세요.');
  const entry=claim(run,{version:1,id:crypto.randomUUID(),op,expected:run.status},run.status);
  if(!entry)throw Error('실행 기록을 확인하세요.');
  notify(record);
  await record.saveChain;
  if(record.removed || record.saveFailed || entry.expected!==run.status || !record.saveChain) {
    entry.state='blocked';
    throw Error('상태를 저장하거나 확인하지 못해 중지했습니다.');
  }
  try {
    const result=await perform();
    entry.state=result?.ok===false?'failed':'done';
    return result;
  } catch(error) {
    entry.state='unknown';
    notify(record);
    throw error;
  }
}
