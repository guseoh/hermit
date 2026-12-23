// CLI와 Hermit 미리보기가 같은 항목·폭·색을 사용한다.
const labels = {
  model: '모델', effort: '추론 수준', state: '작업 상태', context: '컨텍스트 게이지',
  tokens: '입출력 토큰', branch: 'Git 브랜치', limit: '5시간 잔여', weekly: '주간 잔여', folder: '폴더'
};
const colors = {
  model: '#80cbff', effort: '#c4b5fd', state: '#6ee7b7', context: '#67e8f9',
  tokens: '#cbd5e1', branch: '#fbbf24', limit: '#f9a8d4', weekly: '#d8b4fe', folder: '#94a3b8'
};
const gauges = { blocks: '█░', dots: '●○', line: '━─', ascii: '#-', percent: '' };
// 작업 상태는 뺐다: CLI 안에서 이미 보이고, Hermit은 패널 머리와 왼쪽 줄에 보인다(고른 사람의 설정은 그대로다).
const defaultOrder = ['model','context','tokens','branch','limit'];

function normalize(value = {}) {
  const order = Array.isArray(value?.order) ? [...new Set(value.order.filter(k => typeof k === 'string' && Object.hasOwn(labels,k)))] : [];
  const palette = { ...colors };
  for (const k of Object.keys(labels)) {
    if (typeof value?.colors?.[k] === 'string' && /^#[0-9a-f]{6}$/i.test(value.colors[k])) palette[k] = value.colors[k];
  }
  return {
    enabled: value?.enabled !== false,
    order: order.length ? order : [...defaultOrder],
    colors: palette,
    separator: typeof value?.separator === 'string' && /^[^\p{C}\u2028\u2029]{0,6}$/u.test(value.separator) ? value.separator : ' · ',
    gauge: typeof value?.gauge === 'string' && Object.hasOwn(gauges,value.gauge) ? value.gauge : 'blocks',
    size: Number.isInteger(value?.size) ? Math.max(3, Math.min(16,value.size)) : 8
  };
}

function clean(value) {
  return String(value ?? '').replace(/[\p{C}\u2028\u2029]/gu, '').trim().slice(0,64);
}
function percent(n, scale = 1) {
  return Number.isFinite(n) ? Math.max(0,Math.min(100,Math.round(n*scale)/scale)) : null;
}
function count(n) {
  if (typeof n === 'string') return clean(n);
  if (!Number.isFinite(n)) return '–';
  return n < 1000 ? String(n) : n < 1e6 ? +(n/1000).toFixed(1)+'k' : +(n/1e6).toFixed(1)+'M';
}
function width(text) {
  return Array.from(text).reduce((sum,c) => sum + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff01-\uff60]|\p{Extended_Pictographic}/u.test(c) ? 2 : 1),0);
}
function segments(cfg, data, cols = 120) {
  const p = percent(data.context,10);
  const symbols = gauges[cfg.gauge];
  const size = cols < 76 ? 3 : cfg.size;
  const filled = p > 0 ? Math.max(1, Math.round(p*size/100)) : 0;
  const bar = symbols && p !== null ? symbols[0].repeat(filled)+symbols[1].repeat(size-filled)+' ' : '';
  const values = {
    model: clean(data.model) || 'model –', effort: clean(data.effort),
    state: clean(data.state) || '상태 –', branch: clean(data.branch) ? '⎇ '+clean(data.branch) : '',
    context: 'ctx '+bar+(p === null ? '–' : p+'%'),
    tokens: '↑'+count(data.input)+' ↓'+count(data.output),
    limit: '5h '+(percent(data.limit) === null ? '–' : percent(data.limit,100)+'%'),
    weekly: '7d '+(percent(data.weekly) === null ? '–' : percent(data.weekly,100)+'%'),
    folder: clean(data.folder)
  };
  const out = [];
  let available = Math.max(1, cols-2);
  for (const key of cfg.order) {
    let text = values[key];
    if (!text) continue;
    const sep = out.length ? cfg.separator : '';
    if (width(text)+width(sep)>available) {
      if (out.length) continue;
      while (width(text) >= available && text.length) text = Array.from(text).slice(0,-1).join('');
      text += '…';
    }
    out.push({ key, text, color:cfg.colors[key], sep });
    available -= width(text)+width(sep);
  }
  return out;
}
function ansi(parts) {
  return parts.map(({text,color,sep}) => sep+'\x1b[38;2;'+color.slice(1).match(/../g).map(n=>parseInt(n,16)).join(';')+'m'+text+'\x1b[0m').join('');
}
module.exports = { normalize, labels, gauges, segments, ansi };
