import {parseContract} from './handoff-contract.mjs';
// Keep metadata separate from prompt bodies and queue contents.
export const DEFAULT_MAX_CHARS = 6000;

export function protectHandoff(text) {
  return String(text ?? '')
    .replace(/(https?:\/\/[^\s?#]+)\?[^\s]*/gi,'$1?***')
    .replace(/-----BEGIN [^\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\r\n]*PRIVATE KEY-----|$)/gi, '[비공개]')
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1***@')
    .replace(/\b(?:sk-[\w-]{12,}|gh[pousr]_[\w]{12,}|github_pat_[\w]{12,})/g, '***')
    .replace(/(\b(?:bearer\s+|[\w-]*(?:token|password|secret|api[_-]?key|authorization|cookie)["']?\s*[:=]\s*))[^\r\n]+/gi,'$1***');
}

export function contextManifest(inputs, selected, items) {
  const git = inputs.context?.git, snapshot = inputs.gitSnapshot;
  const files = snapshot?.files ?? (git?.statusKnown === false ? null : git?.statusFiles);
  return {
    schema: 1, source:inputs.context?.source ?? 'none', target:inputs.toProvider ?? null,
    headSha:git?.headSha || null, selected: [...selected],
    omitted: items.filter(i => !selected.has(i.id)).map(i => i.id),
    baseSha: inputs.baseline?.headSha ?? (inputs.baseline?.sha || null) ?? git?.headSha ?? snapshot?.headSha ?? null,
    dirty: Array.isArray(files) ? files.length > 0 : null,
    worktree: !!inputs.isWorktree, verified: selected.has('verification') ? inputs.verification?.result ?? null : null,
    budget: DEFAULT_MAX_CHARS
  };
}

function limit(value, fallback) {
  return Number.isSafeInteger(value) && value>0 ? Math.min(value,fallback) : fallback;
}

// 전달 본문은 메모리에서만 조립한다. 작업 상태에는 본문·큐가 없는 manifest만 남긴다.
export function prepareContext(inputs, selected, target, tools) {
  const scope = new Set(selected);
  const items = tools.handoffItems(inputs);
  const manifest = contextManifest({...inputs,toProvider:target},scope,items);
  const prepared = tools.selectHandoffInputs(inputs,scope);
  const ctx = prepared.context ?? {};
  const parsed = parseContract(ctx.lastAssistantSummary || '');
  const maxChars = limit(inputs.maxChars,DEFAULT_MAX_CHARS);
  const maxTokens = limit(inputs.maxTokens,3000);
  const sources = items.filter(i=>scope.has(i.id) && i.available).map(i=>i.id);
  const omissions = [
    ...(inputs.context?.omissions ?? []).filter(reason=>['session-missing','worktree-mismatch','read-failed'].includes(reason)),
    ...items.filter(i=>!scope.has(i.id) || !i.available).map(i=>i.id+(!i.available?':unavailable':':excluded'))
  ];
  if (inputs.notesError) omissions.push('notes:read-failed');
  const safe = v=>protectHandoff(v).slice(0,maxChars);
  const verification = prepared.verification;
  const passed = verification?.result === '통과';
  const files = prepared.gitSnapshot?.files ?? ctx.git?.statusFiles ?? [];
  const data = {
    version:3, goal:scope.has('goal') ? safe(prepared.comparePrompt || ctx.initialGoal || parsed.goal) : '',
    done:safe(ctx.lastAssistantSummary), changed:scope.has('git') ? safe(parsed.changed) : '',
    files:files.slice(0,60).map(f=>safe(f.name ?? f)),
    baseSha:scope.has('git') ? manifest.baseSha : null,
    uncommitted:scope.has('git') ? manifest.dirty : null,
    verification:{passed,unverified:!verification?.result || verification.result==='판정 불가' || verification.result==='건너뜀',
      result:safe(verification?.result),profile:safe(verification?.profile),summary:scope.has('verification') ? safe(parsed.verification) : ''},
    remaining:safe(parsed.remaining || prepared.planner), cautions:safe(parsed.cautions),
    scope:{target,selected:[...scope]},budget:{maxChars,maxTokens},omitted:omissions,sources
  };
  prepared.comparePrompt=data.goal;
  prepared.planner=scope.has('planner') ? safe(prepared.planner) : '';
  prepared.includeGoal=scope.has('goal');
  if (prepared.context) prepared.context.lastAssistantSummary=data.done;
  const terminal = protectHandoff(prepared.recentTerminal);
  if (terminal.length>1500) {
    const lines=terminal.split(/\r?\n/).length;
    sources.push('terminal:1-'+lines);
    omissions.push('terminal:summarized');
    prepared.recentTerminal='['+(inputs.fromChat ? '대화' : '터미널')+' 원본 1–'+lines+'행 · 앞뒤 발췌]\n'+terminal.slice(0,400)+'\n…\n'+terminal.slice(-950);
  } else prepared.recentTerminal=terminal;
  // 큐는 개수만 포맷터에 제공한다.
  prepared.queuedPrompts=Array(prepared.queuedPrompts?.length ?? 0).fill('•');
  let text=protectHandoff(tools.formatHandoffPrompt({...prepared,toProvider:target,maxChars}));
  const estimate=tools.estimateTokens ?? (v=>Math.ceil(v.length*0.7));
  if(text.length>maxChars || estimate(text)>maxTokens) {
    omissions.push('budget:truncated');
    let lo=0,hi=Math.min(text.length,maxChars-1);
    while(lo<hi) {
      const mid=Math.ceil((lo+hi)/2);
      if(estimate(text.slice(0,mid)+'…')<=maxTokens)lo=mid;
      else hi=mid-1;
    }
    text=text.slice(0,lo).replace(/[\uD800-\uDBFF]$/,'')+'…';
  }
  Object.assign(manifest,{version:data.version,budget:maxChars,maxTokens,sources,omissions,
    characters:text.length,estimatedTokens:estimate(text)});
  return {manifest,text,data};
}
