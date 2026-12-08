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
