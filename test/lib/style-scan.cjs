// 스타일 파일을 읽는 시험용 도구: 직접 적은 값 찾기(scan)와, 겹쳐 쓴 토큰의 마지막 값 풀기(tokensFor).
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..', '..');
const blank = css => css.replace(/\/\*[\s\S]*?\*\//g, found => found.replace(/[^\n]/g, ' ')); // 줄 번호를 지킨다
// 화면이 읽는 순서 그대로(뒤가 이긴다).
const files = () => [...fs.readFileSync(path.join(root, 'renderer/entries/styles.css'), 'utf8').matchAll(/@import "\.\.\/(.+?)"/g)]
  .map(m => (m[1].startsWith('../') ? m[1].slice(3) : 'renderer/' + m[1])).filter(file => !file.startsWith('node_modules'));

/** [{ kind: 'color'|'important'|'radius', file, line, text }]. 색은 tokens.css에 적으므로 그 파일의 색은 세지 않는다. */
function scan(read = file => fs.readFileSync(path.join(root, file), 'utf8')) {
  const out = [];
  for (const file of files()) {
    const css = blank(read(file));
    for (const m of css.matchAll(/([\w-]+)(\s*:\s*)([^;{}]+)(?=[;}])/g)) {
      const [, name, gap, value] = m, start = m.index + name.length + gap.length;
      const add = (kind, text, at) => out.push({ kind, file, line: css.slice(0, start + at).split('\n').length, text });
      if (!file.endsWith('/tokens.css')) for (const c of value.matchAll(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab)\([^)]*\)/gi)) add('color', c[0].toLowerCase().replace(/\s+/g, ' '), c.index);
      if (/!important/.test(value)) add('important', name, 0);
      if (/^border(-\w+)*-radius$/.test(name)) for (const r of value.matchAll(/(?<![\w.-])\d*\.?\d+(?:px|%|em|rem)/g)) add('radius', r[0], r.index);
    }
  }
  return out;
}

// ':root[data-a=b]:not([data-c=d])' 같은 선택자가 지금 상태(env)에 맞으면 구체성을, 아니면 -1을 준다.
function match(selector, env) {
  let rest = selector.trim(), weight = 0;
  const has = (name, value) => (value === undefined ? name in env : env[name] === value);
  while (rest) {
    const part = /^(?:(:root)|(:not\()?\[data-([\w-]+)(?:=["']?([\w-]+)["']?)?\](\))?|\s+)/.exec(rest);
    if (!part || Boolean(part[2]) !== Boolean(part[5])) return -1;
    if (part[3] && has(part[3], part[4]) === Boolean(part[2])) return -1;
    if (part[0].trim()) weight++;
    rest = rest.slice(part[0].length);
  }
  return weight;
}
/** env(예: { theme: 'light', surface: 'warm' })에서 <html>이 받는 토큰의 마지막 값. 모든 파일의 뒤쪽 블록까지 견준다. */
function tokensFor(env) {
  const won = new Map();
  for (const file of files()) {
    for (const [, head, body] of blank(fs.readFileSync(path.join(root, file), 'utf8')).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const weight = Math.max(...head.split(',').map(selector => match(selector, env)));
      if (weight < 0 || !head.includes('[data-') && !head.includes(':root')) continue;
      for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) if (weight >= (won.get(name)?.weight ?? -1)) won.set(name, { weight, value: value.trim() });
    }
  }
  const resolve = (name, depth = 0) => {
    const value = won.get(name)?.value, link = /^var\((--[\w-]+)\)$/.exec(value ?? '');
    return link && depth < 9 ? resolve(link[1], depth + 1) : value;
  };
  return resolve;
}
module.exports = { scan, tokensFor, files };
