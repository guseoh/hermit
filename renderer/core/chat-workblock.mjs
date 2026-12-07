// U4-C: 채팅 작업 블록(도구 호출 단계 분류·요약·오류 끝 8줄·전달 상태) 순수 함수.
// DOM 없이 node --test로 검증한다.

export function classifyToolStep(tool) {
  const rawName = String(tool?.name ?? 'tool').trim();
  const low = rawName.toLowerCase();
  const input = String(tool?.input ?? '').trim();
  const target = extractPrimaryTarget(input);

  if (['read', 'read_file', 'view_file', 'cat', 'file_read'].includes(low)) {
    return { kind: 'read', icon: 'read', verb: '읽기', target: target || rawName, rawName };
  }
  if (['grep', 'glob', 'search', 'find_by_name', 'grep_search', 'websearch', 'web_search'].includes(low)) {
    return { kind: 'search', icon: 'search', verb: '검색', target: target || rawName, rawName };
  }
  if (['bash', 'command', 'command_execution', 'run_command', 'execute', 'shell'].includes(low)) {
    return { kind: 'exec', icon: 'exec', verb: '실행', target: target || rawName, rawName };
  }
  if (['edit', 'write', 'multiedit', 'edit_file', 'write_file', 'file_change', 'replace_file_content', 'notebookedit'].includes(low)) {
    return { kind: 'edit', icon: 'edit', verb: '수정', target: target || rawName, rawName, diffStats: estimateEditDiff(input) };
  }
  return { kind: 'other', icon: 'other', verb: rawName, target, rawName };
}

function extractPrimaryTarget(input) {
  if (!input) return '';
  if (input.startsWith('{')) {
    try {
      const obj = JSON.parse(input);
      const val = obj.file_path || obj.path || obj.command || obj.pattern || obj.query || obj.url || obj.cmd;
      if (typeof val === 'string' && val.trim()) return val.trim().split(/\r?\n/, 1)[0].slice(0, 120);
    } catch {}
  }
  return input.split(/\r?\n/, 1)[0].slice(0, 120);
}

function estimateEditDiff(input) {
  if (!input || !input.startsWith('{')) return null;
  try {
    const obj = JSON.parse(input);
    const oldStr = typeof obj.old_string === 'string' ? obj.old_string : (typeof obj.Target === 'string' ? obj.Target : '');
    const newStr = typeof obj.new_string === 'string' ? obj.new_string : (typeof obj.Replacement === 'string' ? obj.Replacement : (typeof obj.content === 'string' ? obj.content : ''));
    if (!oldStr && !newStr) return null;
    const del = oldStr ? oldStr.split(/\r?\n/).length : 0;
    const add = newStr ? newStr.split(/\r?\n/).length : 0;
    return { add, del };
  } catch { return null; }
}

export function formatWorkBlockSummary(tools, { running = false, durationMs = 0 } = {}) {
  const list = Array.isArray(tools) ? tools : [];
  const count = list.length;
  const secs = durationMs >= 1000 ? `${Math.max(1, Math.round(durationMs / 1000))}초` : (durationMs > 0 ? `${Math.round(durationMs)}ms` : '');
  if (running) {
    return ['작업 중', `${count}단계`, secs].filter(Boolean).join(' · ');
  }
  const counts = new Map();
  for (const t of list) {
    const step = classifyToolStep(t);
    const label = step.kind === 'other' ? '도구' : step.verb;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const breakdown = [...counts.entries()].map(([k, v]) => `${k} ${v}`).join(' · ');
  return [`작업 ${count}단계`, secs, breakdown].filter(Boolean).join(' · ');
}

export function tailLines(text, maxLines = 8) {
  const raw = String(text ?? '');
  if (!raw) return '';
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  if (lines.length <= maxLines) return raw;
  return lines.slice(-maxLines).join('\n');
}

export function deliveryStatusLabel(turn) {
  if (!turn) return '';
  if (turn.status === 'error' && !turn.assistantText && !(turn.tools?.length)) return '보내지 못함';
  if (turn.status === 'done' || turn.status === 'aborted' || turn.assistantText || turn.tools?.length) return '실행됨';
  return '전달됨';
}
