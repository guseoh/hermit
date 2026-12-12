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
