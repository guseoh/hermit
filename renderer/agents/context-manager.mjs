// Keep metadata separate from prompt bodies and queue contents.
export const DEFAULT_MAX_CHARS = 6000;

export function protectHandoff(text) {
  return String(text ?? '')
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

export function prepareContext(inputs, selected, target, tools) {
  const scope = new Set(selected);
  const manifest = contextManifest({...inputs,toProvider:target},scope,tools.handoffItems(inputs));
  const prepared = tools.selectHandoffInputs(inputs,scope);
  const text = tools.formatHandoffPrompt({...prepared,toProvider:target,maxChars:manifest.budget});
  return {manifest,text};
}
