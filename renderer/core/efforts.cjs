// 추론 단계의 정본. main은 require로, 화면과 core는 import로 같은 파일을 읽는다. 목록과 이름을 다른 곳에 다시 적지 않는다.
// 이름을 정하지 않은 단계(ultra·persistent)는 CLI가 쓰는 글자를 그대로 보인다.
const LABELS = Object.freeze({ none: '없음', low: '낮음', medium: '중간', high: '높음', xhigh: '매우 높음', max: '최대' });
const COMMON = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
// 그 CLI에 넘겨도 되는 단계(약한 것부터). 고른 모델이 실제로 받는지는 모델 목록이 정한다.
const LEVELS = Object.freeze({
  claude: COMMON,
  codex: Object.freeze([...COMMON, 'ultra', 'persistent']),
  agy: Object.freeze(['none', ...COMMON])
});
const ORDER = Object.freeze(['none', ...LEVELS.codex]);

// 에이전트를 아직 정하지 않았으면 어느 한 곳이라도 받는 단계 전부.
const effortLevels = agent => LEVELS[agent] ?? ORDER;
const isEffort = (agent, value) => typeof value === 'string' && effortLevels(agent).includes(value);
const effortLabel = value => (value ? LABELS[value] ?? String(value) : '');
const isHighEffort = value => ORDER.indexOf(value) >= ORDER.indexOf('high');

// 고를 수 있게 보일 단계. modelEfforts: 모델 목록이 알려 준 단계(빈 배열이면 못 고름). 모르면(null) 흔한 단계만 보인다.
function effortChoices(agent, modelEfforts = null) {
  if (Array.isArray(modelEfforts)) return ORDER.filter(level => modelEfforts.includes(level));
  return agent === 'codex' ? COMMON.filter(level => level !== 'max') : effortLevels(agent);
}

// agy는 모델 이름에 수준을 붙여 준다('gemini-4-carbon-low'). 붙은 수준이 없으면 null.
const joinedEffort = id => LEVELS.agy.find(level => String(id ?? '').endsWith('-' + level)) ?? null;

module.exports = { joinedEffort, effortLevels, isEffort, effortLabel, isHighEffort, effortChoices };
