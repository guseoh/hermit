// M3: 네이티브 채팅 UI용 경량·안전 Markdown 블록 파서 및 도구 호출 타임라인 요약기.
// innerHTML을 쓰지 않고 DOM 노드로 조립하기 위한 구조화 블록 배열을 반환하며 node --test로 검증한다.

export function parseMarkdownBlocks(source) {
  const text = String(source ?? '').replace(/\r\n/g, '\n');
  if (!text.trim()) return [];
  const lines = text.split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    // 1) Fenced code block
    const fence = /^```([a-zA-Z0-9_+-]*)\s*$/.exec(line);
    if (fence) {
      const lang = fence[1] || 'text';
      const codeLines = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // 2) Heading
    const head = /^(#{1,3})\s+(.+)$/.exec(line);
    if (head) {
      blocks.push({ type: 'heading', level: head[1].length, text: head[2].trim() });
      i++;
      continue;
    }

    // 3) Unordered or ordered list
    if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*(?:[-*+]|\d+\.)\s+/, '').trim());
        i++;
      }
      blocks.push({ type: 'list', items });
      continue;
    }

    // 4) Blockquote
    if (/^>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'quote', text: quoteLines.join('\n').trim() });
      continue;
    }

    // 5) Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // 6) Paragraph
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^```/.test(lines[i]) && !/^#{1,3}\s+/.test(lines[i]) && !/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i]) && !/^>\s?/.test(lines[i])) {
      para.push(lines[i]);
      i++;
    }
    blocks.push({ type: 'paragraph', text: para.join('\n') });
  }

  return blocks;
}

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

// 인라인 서식(`code`, **bold**)을 안전한 DOM 노드로 분해한다.
export function renderInlineNodes(doc, text) {
  const frag = doc.createDocumentFragment();
  const re = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0;
  let m;
  const src = String(text ?? '');
  while ((m = re.exec(src)) !== null) {
    if (m.index > last) frag.append(doc.createTextNode(src.slice(last, m.index)));
    const tok = m[0];
    if (tok.startsWith('`')) {
      const code = doc.createElement('code');
      code.className = 'chat-inline-code';
      code.textContent = tok.slice(1, -1);
      frag.append(code);
    } else {
      const strong = doc.createElement('strong');
      strong.textContent = tok.slice(2, -2);
      frag.append(strong);
    }
    last = re.lastIndex;
  }
  if (last < src.length) frag.append(doc.createTextNode(src.slice(last)));
  return frag;
}

// U3-D: 증분 블록 DOM 재사용을 위한 블록 시그니처와 접두사 비교.
export function blockKey(block) {
  if (!block) return '';
  if (block.type === 'code') return `code:${block.lang}\0${block.code}`;
  if (block.type === 'heading') return `h${block.level}\0${block.text}`;
  if (block.type === 'list') return `list\0${(block.items || []).join('\x1f')}`;
  if (block.type === 'quote') return `quote\0${block.text}`;
  return `p\0${block.text}`;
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
