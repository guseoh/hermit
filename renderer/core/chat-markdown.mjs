// 채팅 답의 순수 규칙: 바뀐 블록 찾기, 파일 링크 해석, 도구 요약. 블록 나누기는 core/markdown.mjs의 parseBlocks를 쓴다.
import { resolveLocalRef } from './markdown.mjs';
import { relativeTo } from './terminal-config.mjs';

export function summarizeToolCalls(tools) {
  const list = Array.isArray(tools) ? tools : [];
  if (!list.length) return '';
  const counts = new Map();
  let errors = 0;
  for (const t of list) {
    const name = String(t.name || 'tool');
    counts.set(name, (counts.get(name) ?? 0) + 1);
    if (t.isError) errors++;
  }
  const summary = [...counts.entries()].map(([n, c]) => (c > 1 ? `${n}×${c}` : n)).join(', ');
  return `도구 ${list.length}건 · ${summary}` + (errors ? ` (오류 ${errors})` : '');
}

// 답에 든 파일 링크 → 작업 폴더 기준 { path, line }. CLI마다 상대 경로·절대 경로, ':12'·'#L12'를 섞어 쓴다. 폴더 밖·주소·.git은 null.
export function answerFileTarget(root, href) {
  const match = /^([^#]+?)(?::(\d+)(?::\d+)?)?(?:#(?:L(\d+))?.*)?$/i.exec(String(href ?? '').trim());
  let path;
  try { path = decodeURIComponent(match?.[1] ?? ''); } catch { return null; }
  if (/^[a-z]:[\\/]/i.test(path)) path = relativeTo(root, path);
  const ref = path ? resolveLocalRef('', path.split(/[\\/]/).map(encodeURIComponent).join('/')) : null;
  const line = Number(match?.[2] ?? match?.[3]);
  return ref?.path ? { path: ref.path, ...(line > 0 ? { line } : {}) } : null;
}

// U3-D: 증분 블록 DOM 재사용을 위한 블록 시그니처와 접두사 비교.
export function blockKey(block) {
  return block ? block.type + '\0' + block.source : '';
}

export function computeBlockPatch(prevKeys, nextBlocks) {
  const prev = Array.isArray(prevKeys) ? prevKeys : [];
  const next = Array.isArray(nextBlocks) ? nextBlocks : [];
  const nextKeys = next.map(blockKey);
  let keepPrefix = 0;
  const maxKeep = Math.min(prev.length, nextKeys.length);
  while (keepPrefix < maxKeep && prev[keepPrefix] === nextKeys[keepPrefix]) {
    keepPrefix++;
  }
  return { keepPrefix, nextKeys };
}

// 바닥에서 threshold(기본 40px) 이내에 있는지 판정한다.
export function isNearBottom(metrics, threshold = 40) {
  if (!metrics) return true;
  const { scrollHeight = 0, scrollTop = 0, clientHeight = 0 } = metrics;
  return (scrollHeight - scrollTop - clientHeight) <= threshold;
}
