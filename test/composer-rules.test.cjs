// U4-A 공용 컴포저 바 순수 규칙(renderer/core/composer-rules.mjs) 단위 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function load() {
  return import(pathToFileURL(path.join(__dirname, '..', 'renderer/core/composer-rules.mjs')).href);
}

test('formatArgsPreview: 지원 표에 맞는 CLI 인수 미리보기 문자열을 만든다', async () => {
  const { formatArgsPreview } = await load();
  const claudeCaps = {
    model: { supported: true, flag: '--model' },
    effort: { supported: true, flag: '--effort', values: ['low', 'medium', 'high', 'max'] },
    permissionModes: { supported: true, flag: '--permission-mode', values: ['plan', 'acceptEdits', 'auto'] }
  };
  assert.equal(
    formatArgsPreview({ provider: 'claude', model: 'opus', effort: 'high', permission: 'default', capabilities: claudeCaps }),
    '--model opus --effort high'
  );
  assert.equal(
    formatArgsPreview({ provider: 'claude', model: 'opus', effort: 'high', permission: 'claude-auto', capabilities: claudeCaps }),
    '--model opus --effort high --permission-mode auto'
  );
  assert.equal(
    formatArgsPreview({ provider: 'claude', model: null, effort: null, permission: 'default', capabilities: claudeCaps }),
    '추가 인수 없음'
  );

  const codexCaps = {
    model: { supported: true, flag: '-m' },
    effort: { supported: true, flag: '-c', key: 'model_reasoning_effort', values: ['low', 'medium', 'high', 'xhigh'] },
    permissionModes: { supported: true, flag: '--sandbox', values: ['read-only'], fullAuto: false }
  };
  assert.equal(
    formatArgsPreview({ provider: 'codex', model: 'gpt-5.4', effort: 'high', permission: 'plan', capabilities: codexCaps }),
    '-m gpt-5.4 -c model_reasoning_effort=high --sandbox read-only'
  );
  // 0.180.0: 채팅(exec)은 --effort, 터미널은 -c. 미리보기도 실제로 넘어가는 인자를 적는다.
  const codex180 = { ...codexCaps, effort: { supported: true, flag: '--effort', key: null, values: ['low', 'high', 'ultra'], terminal: { flag: '-c', key: 'model_reasoning_effort' } } };
  assert.equal(formatArgsPreview({ provider: 'codex', effort: 'ultra', capabilities: codex180 }), '--effort ultra');
  assert.equal(formatArgsPreview({ provider: 'codex', effort: 'high', capabilities: codex180, mode: 'terminal' }), '-c model_reasoning_effort=high');
  // fullAuto: false이면 auto 선택 시 --full-auto를 붙이지 않는다.
  assert.equal(
    formatArgsPreview({ provider: 'codex', model: null, effort: null, permission: 'auto', capabilities: codexCaps }),
    '추가 인수 없음'
  );
});

test('permissionOptionsFor & permissionShortLabel: Claude·Codex 권한 이름과 지원 표 반영', async () => {
  const { permissionOptionsFor, permissionShortLabel } = await load();
  const claudeWithAuto = { permissionModes: { supported: true, values: ['plan', 'acceptEdits', 'auto'] } };
  const claudeNoAuto = { permissionModes: { supported: true, values: ['plan', 'acceptEdits'] } };

  assert.deepEqual(
    permissionOptionsFor('claude', claudeWithAuto, 'chat').map(o => o.label),
    ['계획(읽기만)', '기본 · 승인이 필요한 도구는 실행하지 않음', '편집 허용', '자동']
  );
  assert.deepEqual(
    permissionOptionsFor('claude', claudeNoAuto, 'chat').map(o => o.label),
    ['계획(읽기만)', '기본 · 승인이 필요한 도구는 실행하지 않음', '편집 허용']
  );
  assert.equal(permissionShortLabel('claude', 'acceptEdits', claudeWithAuto), '편집 허용');
  assert.equal(permissionOptionsFor('claude', claudeWithAuto, 'terminal')[0].note, '다음 시작 때 적용');
  // F-08: 터미널에서는 CLI가 물어본다. 채팅은 물어볼 수 없어 실행하지 않는다.
  assert.equal(permissionOptionsFor('claude', claudeWithAuto, 'terminal')[1].label, '기본 · 필요할 때 물어봄');

  const codexFull = { permissionModes: { supported: true, values: ['read-only'], fullAuto: true } };
  assert.deepEqual(
    permissionOptionsFor('codex', codexFull, 'chat').map(o => o.label),
    ['읽기 전용 샌드박스', '기본(CLI 설정)', 'full-auto']
  );
});

test('모델 ID 검증·추론 옵션·컨텍스트 포맷·셸 패인 선택 줄 숨김', async () => {
  const { isValidModelId, effortOptionsFor, formatContextChip, shouldShowSelectorRow } = await load();
  assert.equal(isValidModelId('claude-sonnet-4-6'), true);
  assert.equal(isValidModelId('gpt-5.4:latest'), true);
  assert.equal(isValidModelId('bad model; rm'), false);
  assert.equal(isValidModelId(''), false);

  // A3: Claude 6칸(기본·낮음·중간·높음·매우 높음·최대), Codex 5칸(기본·낮음·중간·높음·매우 높음), xhigh≠max 라벨
  assert.deepEqual(
    effortOptionsFor('claude', { effort: { supported: true, values: ['low', 'medium', 'high', 'xhigh', 'max'] } }),
    [
      { value: null, label: '기본' },
      { value: 'low', label: '낮음' },
      { value: 'medium', label: '중간' },
      { value: 'high', label: '높음' },
      { value: 'xhigh', label: '매우 높음' },
      { value: 'max', label: '최대' }
    ]
  );
  assert.deepEqual(
    effortOptionsFor('codex', { effort: { supported: true, values: ['low', 'medium', 'high', 'xhigh'] } }).map(o => o.label),
    ['기본', '낮음', '중간', '높음', '매우 높음']
  );
  assert.deepEqual(effortOptionsFor('agy', { effort: { supported: false, values: [] } }), []);

  assert.equal(formatContextChip({ contextTokens: 48000, contextWindow: null }).label, '48k');
  assert.equal(formatContextChip({ contextTokens: 50000, contextWindow: 200000 }).label, '25%');
  assert.equal(formatContextChip(null).label, '—');

  assert.equal(shouldShowSelectorRow({ mode: 'terminal', provider: 'shell' }), false);
  assert.equal(shouldShowSelectorRow({ mode: 'terminal', provider: 'claude' }), true);
  assert.equal(shouldShowSelectorRow({ mode: 'chat', provider: 'claude' }), true);
});

test('S5 V07: 세션 상세 통계에서 미조회(—), 실제 0, 0.01달러 미만, 추정(≈)을 구분한다', async () => {
  const { formatEstimatedUsd, formatSessionPopoverStats, formatContextChip } = await load();

  // 비용: 미조회 / 0 / 0.005 / 0.42
  assert.equal(formatEstimatedUsd(undefined), '—');
  assert.equal(formatEstimatedUsd(null), '—');
  assert.equal(formatEstimatedUsd(-1), '—');
  assert.equal(formatEstimatedUsd(0), '≈$0.00');
  assert.equal(formatEstimatedUsd(0.005), '≈<$0.01');
  assert.equal(formatEstimatedUsd(0.42), '≈$0.42');

  // 세션 기록 객체는 있으나 턴·입출력 없음 -> 0턴으로 단정하지 않음
  assert.deepEqual(
    formatSessionPopoverStats({ provider: 'claude', model: 'claude-sonnet-4-6' }),
    { hasTranscript: true, turns: '—', io: '—', cache: null, cost: '—' }
  );

  // 입력 0, 출력 미제공, 캐시 읽기만 128 -> 입력 0, 출력 '—', 캐시 쓰기 '—'
  assert.deepEqual(
    formatSessionPopoverStats({ provider: 'claude', input: 0, cacheRead: 128, estimatedCostUsd: 0 }),
    { hasTranscript: true, turns: '—', io: '0 / —', cache: '128 / —', cost: '≈$0.00' }
  );

  // 화면 출처 전용 -> 기록 없음
  assert.deepEqual(
    formatSessionPopoverStats({ provider: 'claude', model: 'claude-sonnet-4-6', modelSource: 'screen' }),
    { hasTranscript: false, turns: '기록 없음', io: '—', cache: null, cost: '—' }
  );

  // 실제 0턴·0.005달러
  assert.deepEqual(
    formatSessionPopoverStats({ provider: 'claude', turns: 0, input: 100, output: 0, estimatedCostUsd: 0.005 }),
    { hasTranscript: true, turns: '0턴', io: '100 / 0', cache: null, cost: '≈<$0.01' }
  );

  // 컨텍스트 토큰만 있음 vs 창 크기도 있음
  const noWin = formatContextChip({ contextTokens: 12000, contextWindow: null });
  assert.equal(noWin.pct, null);
  assert.equal(noWin.label, '12k');
  const withWin = formatContextChip({ contextTokens: 12000, contextWindow: 200000 });
  assert.equal(withWin.pct, 6);
  assert.equal(withWin.label, '6%');
});
