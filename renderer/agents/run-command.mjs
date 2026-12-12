// Event identity includes the attempt. A pending external write is never replayed.
export function restoreCommands(raw) {
  return Array.isArray(raw) ? raw.filter(c=>c?.version===1 && typeof c.id==='string')
    .slice(-128).map(c=>({...c,state:c.state==='pending'?'unknown':c.state})) : [];
}

export function claim(run, command, current) {
  const {commandId:id=command.id,version,expected,op,expectedVersion=run.commandVersion??0}=command;
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion!==(run.commandVersion??0)) return null;
  if(version!==1 || !id || expected!==current || run.commands?.some(c=>c.id===id)) return null;
  const entry={id,commandId:id,version,expectedVersion,expected,op,state:'pending',at:Date.now()};
  const list=run.commands??=[];
  if(list.length>=128) {
    const index=list.findIndex(c=>!['pending','unknown'].includes(c.state));
    if(index<0)return null;
    list.splice(index,1);
  }
  run.commandVersion=expectedVersion+1;
  list.push(entry);
  return entry;
}

// 재전송할 때 같은 ID와 버전을 사용한다. 구형 실행은 버전 0부터 시작한다.
export function actionCommand(run,op,expected,options={}) {
  return {version:1,commandId:options.commandId ?? crypto.randomUUID(),
    expectedVersion:options.expectedVersion ?? run.commandVersion ?? 0,op,expected};
}

export async function reconcileMerge(record,notify,inspect) {
  const {run}=record;
  const entry=run.commands?.find(c=>c.op==='merge' && c.state==='unknown');
  if (!entry || !run.integration?.headSha || run.status==='aborted') return null;
  const integration=run.integration;
  const result=await inspect({cwd:run.cwd,baseBranch:run.baseBranch,headSha:integration.headSha});
  if (!result?.ok || run.integration!==integration || entry.state!=='unknown' || run.status==='aborted') return null;
  entry.state='done';
  entry.recoveredHead=result.headSha;
  integration.status='merged';
  run.status='completed';
  notify(record);
  return result;
}

export async function externalWrite(record, op, notify, perform) {
  const {run}=record;
  if(run.commands?.some(c=>c.op===op && ['pending','unknown','done'].includes(c.state))) throw Error('기존 작업 결과를 먼저 확인하세요.');
  const entry=claim(run,actionCommand(run,op,run.status),run.status);
  if(!entry)throw Error('실행 기록을 확인하세요.');
  notify(record);
  await record.saveChain;
  if(record.removed || record.saveFailed || entry.expected!==run.status || !record.saveChain) {
    entry.state='blocked';
    throw Error('상태를 저장하거나 확인하지 못해 중지했습니다.');
  }
  try {
    const result=await perform();
    if (record.removed || run.status!==entry.expected) {
      entry.state='late';
      return {ok:false,reason:'late'};
    }
    entry.state=result?.ok===false?'failed':'done';
    return result;
  } catch(error) {
    entry.state='unknown';
    notify(record);
    throw error;
  }
}
