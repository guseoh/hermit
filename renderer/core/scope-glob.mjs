// U5: DAG 노드 쓰기 범위(scope.write) glob. 저장소 기준 상대 경로만 받는다.
// 지원: ** (여러 단계), * (한 단계 안), ?, {a,b}. 경로는 /로 맞추고 Windows처럼 대소문자를 무시한다.
// 와일드카드가 없는 glob은 그 파일이거나 그 폴더 아래 전부다('src/api' = 'src/api' + 'src/api/**').
// DOM 없이 node --test로 검증한다.

export const MAX_GLOB_LENGTH = 200;

export function normalizeRepoPath(value) {
  return String(value ?? '').replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/{2,}/g, '/').toLowerCase();
}

// 상대 glob인가: 비어 있지 않고, 절대 경로·드라이브·.. 단계·제어 문자가 없다.
export function validGlob(glob) {
  if (typeof glob !== 'string') return false;
  const raw = glob.trim();
  if (!raw || raw.length > MAX_GLOB_LENGTH || /[\x00-\x1f]/.test(raw)) return false;
  const path = raw.replace(/\\/g, '/');
  if (path.startsWith('/') || /^[a-z]:/i.test(path)) return false;
  return !path.split('/').some(part => part === '..');
}

const hasWildcard = text => /[*?{]/.test(text);

function globToRegExp(glob) {
  let source = '';
  const text = normalizeRepoPath(glob.trim()).replace(/\/$/, '/**');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '*' && text[i + 1] === '*') {
      // '**/' = 0개 이상 폴더, 끝의 '**' = 그 아래 전부.
      if (text[i + 2] === '/') { source += '(?:.*/)?'; i += 2; } else { source += '.*'; i += 1; }
    } else if (ch === '*') source += '[^/]*';
    else if (ch === '?') source += '[^/]';
    else if (ch === '{') {
      const end = text.indexOf('}', i);
      if (end < 0) { source += '\\{'; continue; }
      source += '(?:' + text.slice(i + 1, end).split(',').map(part => part.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')).join('|') + ')';
      i = end;
    } else source += ch.replace(/[.+^$()|[\]\\/]/g, '\\$&');
  }
  if (!hasWildcard(text)) source += '(?:/.*)?';
  return new RegExp('^' + source + '$');
}

// 범위 판정 함수. globs가 비면 제한 없음(모두 범위 안).
export function compileScope(globs) {
  const list = (Array.isArray(globs) ? globs : []).filter(validGlob);
  if (!list.length) return () => true;
  const patterns = list.map(globToRegExp);
  return file => {
    const path = normalizeRepoPath(file);
    return patterns.some(pattern => pattern.test(path));
  };
}

// 범위 밖 파일 목록(입력 순서 유지).
export function outOfScope(files, globs) {
  const inside = compileScope(globs);
  return (Array.isArray(files) ? files : []).filter(file => !inside(file));
}

// glob의 고정된 앞부분(와일드카드가 든 단계 앞까지의 완전한 폴더 단계들).
function fixedSegments(glob) {
  const parts = normalizeRepoPath(glob.trim()).replace(/\/$/, '').split('/');
  const out = [];
  for (const part of parts) {
    if (hasWildcard(part)) return { segments: out, literal: false };
    out.push(part);
  }
  return { segments: out, literal: true };
}

const isPrefix = (short, long) => short.length <= long.length && short.every((part, i) => part === long[i]);

// 두 범위가 같은 파일을 건드릴 수 있는가(보수적으로: 모르면 겹친다고 본다). 빈 범위(제한 없음)는 모든 것과 겹친다.
export function scopesOverlap(a, b) {
  const left = (Array.isArray(a) ? a : []).filter(validGlob);
  const right = (Array.isArray(b) ? b : []).filter(validGlob);
  if (!left.length || !right.length) return true;
  for (const x of left) {
    for (const y of right) {
      const fx = fixedSegments(x);
      const fy = fixedSegments(y);
      if (isPrefix(fx.segments, fy.segments) || isPrefix(fy.segments, fx.segments)) {
        // 둘 다 와일드카드 없는 서로 다른 파일 경로(같은 길이)면 겹치지 않는다.
        if (fx.literal && fy.literal && fx.segments.length === fy.segments.length && fx.segments.join('/') !== fy.segments.join('/')) continue;
        return true;
      }
    }
  }
  return false;
}
