// Estimate a single turn per lane from matching local sessions only.
export function workflowCost(steps,sessions) {
  const lanes=steps.flatMap(s=>s.kind==='agent'?[s]:s.kind==='parallel'?
    (s.providers??[]).map(provider=>({provider})):[]);
  let knownUsd=0,unknown=0;
  for(const lane of lanes){
    const matched=sessions.filter(s=>s?.provider===lane.provider && (!lane.model||lane.model===s.model) &&
      Number.isFinite(s.estimatedCostUsd) && s.estimatedCostUsd>=0 && Number.isSafeInteger(s.turns) && s.turns>0);
    if(!matched.length){unknown++;continue;}
    knownUsd+=matched.reduce((total,s)=>total+s.estimatedCostUsd,0)/matched.reduce((total,s)=>total+s.turns,0);
  }
  return {lanes:lanes.length,knownUsd,unknown,totalUsd:unknown||!lanes.length?null:knownUsd};
}

export function workflowCostLabel(estimate) {
  if(!estimate.lanes)return '에이전트 호출 없음';
  const parts=[];
  if(estimate.lanes>estimate.unknown){
    const amount=estimate.knownUsd>0 && estimate.knownUsd<0.01?'< $0.01':'$'+estimate.knownUsd.toFixed(2);
    parts.push((estimate.unknown?'확인분 ':'예상 비용 ')+amount+' (로컬 평균 1턴씩)');
  }
  if(estimate.unknown)parts.push('비용 미확인 '+estimate.unknown+'건');
  return parts.join(' · ');
}

// 세션 누계는 재시도마다 다시 더하지 않는다. 세션 변경·카운터 역행은 미확인이다.
export function attemptUsage(current, baseline=null) {
  const delta=key=>{
    const end=current?.[key],start=baseline ? baseline[key] : 0;
    if (!Number.isFinite(end) || !Number.isFinite(start) || start<0 || end<start ||
        (baseline?.sessionId && baseline.sessionId!==current?.sessionId)) return null;
    return end-start;
  };
  const usd=delta('estimatedCostUsd');
  return {input:delta('input'),output:delta('output'),usd,costStatus:usd===null?'unknown':'estimated'};
}

export function bindAttempt(entry,pane,prompt,prior=null) {
  if(!entry || !pane)return;
  pane.workflowAttemptId=entry.attemptId;
  entry.promptChars=prompt.length;
  entry.usage=attemptUsage(null);
  if(prior)entry.baseline={sessionId:prior.sessionId,input:prior.input,output:prior.output,estimatedCostUsd:prior.estimatedCostUsd};
}

export function captureAttempt(entry,taskId) {
  if(!entry)return;
  const pane=window.taskSessionInfo?.(taskId)?.pane;
  if(!pane || pane.workflowAttemptId!==entry.attemptId)return;
  entry.usage=attemptUsage(window.hermitSessions?.get?.(pane.id),entry.baseline);
  const sample=pane.resourceObservation;
  if(sample?.attemptId===entry.attemptId)entry.resources={at:sample.at,cpuMs:sample.cpuMs,bytes:sample.bytes,outputBytes:sample.outputBytes};
  entry.promptMs=pane.promptLatencyMs ?? null;
}

export function attemptTotals(history) {
  let knownUsd=0,unknown=0;
  for(const item of history) {
    if(Number.isFinite(item?.usage?.usd) && item.usage.usd>=0)knownUsd+=item.usage.usd;
    else unknown++;
  }
  return {knownUsd,unknown,totalUsd:unknown || !history.length ? null : knownUsd};
}
