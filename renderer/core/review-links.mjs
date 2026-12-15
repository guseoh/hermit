export function outputLocations(text) {
  const locations = new Map();
  for (const line of text.split('\n')) {
    const match = line.match(/(?:^|\s|\()((?:[a-zA-Z]:[\\/])?(?:[\p{L}\d_.-]+[\\/])*[\p{L}\d_.-]+\.\w+):([1-9]\d{0,6})(?=[:)\s,]|$)/u);
    if (!match || match[1].split(/[\\/]/).some(s => s === '..' || s.toLowerCase() === '.git')) continue;
    locations.set(match[1]+':'+match[2], {path:match[1], line:Number(match[2])});
    if (locations.size === 20) break;
  }
  return locations;
}

export function candidates(cwd, path, snapshot) {
  const norm = s => s.replaceAll('\\','/').replace(/\/+$/, '').toLowerCase();
  const base = norm(cwd);
  const raw = norm(path).replace(/^\.\//,'');
  if (raw.split('/').includes('..') || raw.includes('://')) return [];
  if (/^([a-z]:|\/)/.test(raw)) return raw.startsWith(base + '/') ? [raw.slice(base.length + 1)] : [];
  if (raw.includes('/') || !snapshot?.root) return [raw];
  const prefix = base.startsWith(norm(snapshot.root) + '/') ? base.slice(norm(snapshot.root).length + 1) + '/' : '';
  const files = snapshot.files.filter(f => norm(f).startsWith(prefix) && norm(f).split('/').at(-1) === raw);
  return files.length ? files.map(f => f.slice(prefix.length)) : [raw];
}
