// 타이틀바 앱 엠블럼 프리셋(Phase 1): 픽셀 소라게(>_), 포스퍼 그린, 앰버 CRT, 사이버 시안, 미니멀 프롬프트.
export const emblems = {
  'pixel-crab': {
    name: '픽셀 소라게',
    svg: '<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">'
      + '<rect x="3" y="2" width="8" height="1" fill="#e5e9f0"/>'
      + '<rect x="2" y="3" width="10" height="7" fill="#232836"/>'
      + '<rect x="2" y="3" width="1" height="7" fill="#e5e9f0"/>'
      + '<rect x="11" y="3" width="1" height="5" fill="#cbd5e1"/>'
      + '<rect x="3" y="10" width="7" height="1" fill="#94a3b8"/>'
      + '<rect x="4" y="5" width="1" height="1" fill="#4ade80"/>'
      + '<rect x="5" y="6" width="1" height="1" fill="#4ade80"/>'
      + '<rect x="4" y="7" width="1" height="1" fill="#4ade80"/>'
      + '<rect x="7" y="7" width="3" height="1" fill="#4ade80"/>'
      + '<rect x="9" y="10" width="4" height="3" fill="#f97316"/>'
      + '<rect x="12" y="8" width="2" height="3" fill="#fb923c"/>'
      + '<rect x="10" y="9" width="1" height="1" fill="#ffffff"/>'
      + '<rect x="8" y="13" width="1" height="2" fill="#ea580c"/>'
      + '<rect x="11" y="13" width="1" height="2" fill="#ea580c"/>'
      + '</svg>'
  },
  'phosphor-green': {
    name: '포스퍼 그린 CRT',
    svg: '<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">'
      + '<rect x="1" y="1" width="14" height="14" fill="#09160d" stroke="#22c55e" stroke-width="1"/>'
      + '<rect x="4" y="5" width="1" height="1" fill="#4ade80"/>'
      + '<rect x="5" y="6" width="1" height="1" fill="#4ade80"/>'
      + '<rect x="6" y="7" width="1" height="1" fill="#4ade80"/>'
      + '<rect x="5" y="8" width="1" height="1" fill="#4ade80"/>'
      + '<rect x="4" y="9" width="1" height="1" fill="#4ade80"/>'
      + '<rect x="8" y="9" width="4" height="1" fill="#4ade80"/>'
      + '</svg>'
  },
  'amber-crt': {
    name: '앰버 CRT',
    svg: '<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">'
      + '<rect x="1" y="1" width="14" height="14" fill="#1a1207" stroke="#f59e0b" stroke-width="1"/>'
      + '<rect x="4" y="5" width="1" height="1" fill="#fbbf24"/>'
      + '<rect x="5" y="6" width="1" height="1" fill="#fbbf24"/>'
      + '<rect x="6" y="7" width="1" height="1" fill="#fbbf24"/>'
      + '<rect x="5" y="8" width="1" height="1" fill="#fbbf24"/>'
      + '<rect x="4" y="9" width="1" height="1" fill="#fbbf24"/>'
      + '<rect x="8" y="9" width="4" height="1" fill="#fbbf24"/>'
      + '</svg>'
  },
  'cyber-cyan': {
    name: '사이버 시안',
    svg: '<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">'
      + '<rect x="1" y="1" width="14" height="14" fill="#0b1520" stroke="#38bdf8" stroke-width="1"/>'
      + '<rect x="3" y="4" width="10" height="1" fill="#38bdf8"/>'
      + '<rect x="3" y="4" width="1" height="8" fill="#38bdf8"/>'
      + '<rect x="12" y="4" width="1" height="8" fill="#38bdf8"/>'
      + '<rect x="3" y="11" width="10" height="1" fill="#38bdf8"/>'
      + '<rect x="5" y="7" width="2" height="2" fill="#f472b6"/>'
      + '<rect x="9" y="7" width="2" height="2" fill="#38bdf8"/>'
      + '</svg>'
  },
  'minimal-prompt': {
    name: '미니멀 >_',
    svg: '<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">'
      + '<rect x="3" y="4" width="1" height="1" fill="currentColor"/>'
      + '<rect x="4" y="5" width="1" height="1" fill="currentColor"/>'
      + '<rect x="5" y="6" width="1" height="1" fill="currentColor"/>'
      + '<rect x="6" y="7" width="1" height="1" fill="currentColor"/>'
      + '<rect x="5" y="8" width="1" height="1" fill="currentColor"/>'
      + '<rect x="4" y="9" width="1" height="1" fill="currentColor"/>'
      + '<rect x="3" y="10" width="1" height="1" fill="currentColor"/>'
      + '<rect x="8" y="10" width="5" height="1" fill="currentColor"/>'
      + '</svg>'
  }
};

export const emblemIds = Object.keys(emblems);

export function emblemSvg(id) {
  return (emblems[id] ?? emblems['pixel-crab']).svg;
}

if (typeof window !== 'undefined') {
  window.hermitEmblems = { emblems, emblemIds, emblemSvg };
}
