import {attemptTotals} from '../core/workflow-cost.mjs';
import {executionPath} from '../core/execution-path.mjs';

export function showExecutionMap(run, labels, summary) {
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label','의존 관계와 실행 이력');
  dialog.style.cssText = 'width:min(850px,90vw);max-width:94vw;max-height:85vh;overflow:auto;padding:20px;background:var(--background,#19191c);color:var(--foreground);';
  const add = (parent,tag,text) => {
    const el=document.createElement(tag);
    el.textContent=text;
    parent.append(el);
    return el;
  };
  const close=add(dialog,'button','닫기');
  close.style.float='right';
  close.onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.remove();
  add(dialog,'strong','실행 이력 · '+new Date().toLocaleTimeString('ko-KR')+' 기준');
  const nodes=run.nodes, path=executionPath(nodes);
  add(dialog,'p',path.ms ? '최장 경로 · '+path.ids.join(' → ')+' · '+(path.ms/1000).toFixed(1)+'초 (현재 시도 중 종료 시각이 있는 구간 합계)' : '종료된 시도의 시간이 기록되면 최장 경로를 표시합니다.');
  const pending=nodes.filter(n=>n.status==='pending');
  const impact=nodes.filter(n=>!['done','skipped'].includes(n.status)).map(n=>({
    n,count:pending.filter(child=>child.dependsOn?.includes(n.id)).length
  })).sort((a,b)=>b.count-a.count)[0];
  if(impact?.count) add(dialog,'p','직접 대기 작업이 가장 많은 단계 · '+impact.n.title+' ('+impact.count+'개)');
  const grid=add(dialog,'div','');
  grid.style.cssText='position:relative;overflow:auto;padding:4px 0 10px';
  const positions=new Map();
  const levels=run.levels?.length ? run.levels : nodes.map(n=>[n.id]);
  const width=Math.max(...levels.map(l=>l.length))*188;
  const height=levels.length*100;
  const canvas=add(grid,'div','');
  canvas.style.cssText='position:relative;margin:auto;width:'+width+'px;height:'+height+'px';
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('width',width);svg.setAttribute('height',height);
  canvas.append(svg);
  const detail=add(dialog,'section','');
  detail.style.cssText='overflow-wrap:anywhere;line-height:1.65';
  function select(n){
    detail.replaceChildren();
    add(detail,'strong',n.title+' · '+summary(n));
    add(detail,'div','선행 작업 · '+(n.dependsOn?.join(', ') || '없음'));
    add(detail,'div','후속 작업 · '+(nodes.filter(v=>v.dependsOn?.includes(n.id)).map(v=>v.title).join(', ') || '없음'));
    add(detail,'div','담당 · '+[n.assignment?.provider||n.provider,n.assignment?.model||n.model].filter(Boolean).join(' / ')+ ' · 변경 파일 '+(n.changed?.length??0)+'개');
    if(n.verify) add(detail,'div',(n.verify.required?'필수':'선택')+' 검사 · '+n.verify.profile+' · '+(n.verifyResult?.verdict||'기록 없음'));
    const cost=attemptTotals(n.history||[]);
    if(n.history?.length) add(detail,'div','시도별 API 환산 추정 합계 ·  add(detail,'div','작업 폴더 · '+n.worktreePath);
    if(n.changed?.length) add(detail,'div','변경 · '+n.changed.slice(0,8).join(', ')+(n.changed.length>8?' 외 '+(n.changed.length-8)+'개':''));
    if(n.error) add(detail,'div',String(n.error).slice(0,350));
    for(const b of canvas.querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.dataset.id===n.id));
  }
  levels.forEach((level,y)=>level.forEach((id,x)=>{
    const n=nodes.find(item=>item.id===id);
    if(!n)return;
    const left=(width-level.length*188)/2+x*188+4,top=y*100;
    positions.set(id,{x:left+90,y:top});
    const b=add(canvas,'button',n.title+'\n'+(labels[n.status]||n.status));
    b.title=id+' · '+n.title;
    b.dataset.id=id;
    b.style.cssText='position:absolute;width:180px;height:58px;white-space:pre;overflow:hidden;text-overflow:ellipsis;left:'+left+'px;top:'+top+'px;border:1px solid currentColor;border-radius:6px';
    b.onclick=()=>select(n);
  }));
  for(const n of nodes) for(const parent of n.dependsOn||[]){
    const a=positions.get(parent),b=positions.get(n.id);
    if(!a||!b)continue;
    const line=document.createElementNS(svg.namespaceURI,'path');
    line.setAttribute('d','M'+a.x+' '+(a.y+58)+' V'+(a.y+78)+' H'+b.x+' V'+b.y);
    line.setAttribute('fill','none');
    line.setAttribute('stroke',path.ids.includes(parent)&&path.ids[path.ids.indexOf(parent)+1]===n.id?'#46bda8':'currentColor');
    svg.append(line);
  }
  select(nodes.find(n=>['failed','blocked'].includes(n.status))||nodes[0]);
  add(dialog,'h3','시도별 타임라인');
  const events=nodes.flatMap(n=>(n.history||[]).flatMap(h=>[[h.startedAt,'시작'],[h.endedAt,labels[h.status]||h.status||'종료']].filter(([t])=>Number.isFinite(t)).map(([at,s])=>({at,label:n.title+' · '+h.attempt+'차 · '+s}))));
  if(!events.length)add(dialog,'p','기록된 시도가 없습니다.');
  for(const event of events.sort((a,b)=>a.at-b.at))add(dialog,'div',new Date(event.at).toLocaleString('ko-KR')+' · '+event.label);
  document.body.append(dialog);
  dialog.showModal();
}
+cost.knownUsd.toFixed(4)+' (미확인 '+cost.unknown+'건 제외)');
    for(const h of n.history||[]) if(h.failure) add(detail,'div',h.attempt+'차 실패 · '+h.failure);
    if(n.worktreePath) add(detail,'div','작업 폴더 · '+n.worktreePath);
    if(n.changed?.length) add(detail,'div','변경 · '+n.changed.slice(0,8).join(', ')+(n.changed.length>8?' 외 '+(n.changed.length-8)+'개':''));
    if(n.error) add(detail,'div',String(n.error).slice(0,350));
    for(const b of canvas.querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.dataset.id===n.id));
  }
  levels.forEach((level,y)=>level.forEach((id,x)=>{
    const n=nodes.find(item=>item.id===id);
    if(!n)return;
    const left=(width-level.length*188)/2+x*188+4,top=y*100;
    positions.set(id,{x:left+90,y:top});
    const b=add(canvas,'button',n.title+'\n'+(labels[n.status]||n.status));
    b.title=id+' · '+n.title;
    b.dataset.id=id;
    b.style.cssText='position:absolute;width:180px;height:58px;white-space:pre;overflow:hidden;text-overflow:ellipsis;left:'+left+'px;top:'+top+'px;border:1px solid currentColor;border-radius:6px';
    b.onclick=()=>select(n);
  }));
  for(const n of nodes) for(const parent of n.dependsOn||[]){
    const a=positions.get(parent),b=positions.get(n.id);
    if(!a||!b)continue;
    const line=document.createElementNS(svg.namespaceURI,'path');
    line.setAttribute('d','M'+a.x+' '+(a.y+58)+' V'+(a.y+78)+' H'+b.x+' V'+b.y);
    line.setAttribute('fill','none');
    line.setAttribute('stroke',path.ids.includes(parent)&&path.ids[path.ids.indexOf(parent)+1]===n.id?'#46bda8':'currentColor');
    svg.append(line);
  }
  select(nodes.find(n=>['failed','blocked'].includes(n.status))||nodes[0]);
  add(dialog,'h3','시도별 타임라인');
  const events=nodes.flatMap(n=>(n.history||[]).flatMap(h=>[[h.startedAt,'시작'],[h.endedAt,labels[h.status]||h.status||'종료']].filter(([t])=>Number.isFinite(t)).map(([at,s])=>({at,label:n.title+' · '+h.attempt+'차 · '+s}))));
  if(!events.length)add(dialog,'p','기록된 시도가 없습니다.');
  for(const event of events.sort((a,b)=>a.at-b.at))add(dialog,'div',new Date(event.at).toLocaleString('ko-KR')+' · '+event.label);
  document.body.append(dialog);
  dialog.showModal();
}
