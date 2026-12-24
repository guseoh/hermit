// 핵심 스모크 목록: PR 검사(ci.yml)와 릴리스(release.yml)가 HERMIT_SMOKE_ONLY=core로 함께 쓴다. 목록은 여기 한 곳에만 둔다.
// 전체 시나리오는 smoke-full.yml(매주 월요일·수동 실행)에서 돈다.
const CORE = Object.freeze([
  '10-shell-profiles', '11-terminal-webgl', '80-commit-box', '9z7-pr-tab-usage-bar', 't09-git-layout', 't10-model-menu',
  't11-scroll-restore', 't11-scroll-wheel-size', 'tg1-handoff-gate', 'tg2-daily-flow', 'tg6-service-reattach', 'zz-1b-fixes', 'zz-2-frame', 'zz-2-start', 'zz-2-details', 'zz-1c-results', 'zz-3-states', 'zz-5-direct', 'zz-6-control', 'zz-7-works', 'zz-7-options', 'zz-8-audit', 'zz-ade-screens', 'zz-deep-charcoal', 'zz-next-screen', 'zz-run-attention', 'zzv-usability', 'zzw-past-conversations', 'zzx-terminal-redraw', 'zzy-crash-recovery', 'zzzz-visual-layout'
]);

// only: 비었으면 전부, 'core'는 위 목록, 그 밖에는 쉼표로 나눈 이름 접두어. 핵심 목록에 없는 파일이 있으면 조용히 건너뛰지 않고 실패한다.
function selectScenarios(files, only) {
  const scenarios = files.filter(file => file.endsWith('.cjs')).sort();
  if (!only) return scenarios;
  const prefixes = only.split(',').map(item => item.trim()).filter(Boolean).flatMap(item => item === 'core' ? CORE.map(name => name + '.cjs') : [item]);
  if (only.split(',').some(item => item.trim() === 'core')) {
    const missing = CORE.filter(name => !scenarios.includes(name + '.cjs'));
    if (missing.length) throw new Error('핵심 스모크 시나리오가 없습니다: ' + missing.join(', '));
  }
  return scenarios.filter(file => prefixes.some(prefix => file.startsWith(prefix)));
}

module.exports = { CORE, selectScenarios };
