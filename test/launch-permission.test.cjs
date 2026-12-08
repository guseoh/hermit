// U6-B: 터미널 시작 권한 인수(main/launch-permission.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const { permissionArg, cliValue } = require('../main/launch-permission.cjs');

test('permissionArg: 허용 목록만, CLI가 지원할 때만', () => {
  assert.equal(permissionArg('claude', 'plan'), 'plan');
  assert.equal(permissionArg('claude', 'default'), null, 'CLI 기본은 인수 없음');
  for (const bad of ['bypassPermissions', 'danger-full-access', 'plan; calc', '', null, 'PLAN']) assert.equal(permissionArg('claude', bad), null, String(bad));
  assert.equal(permissionArg('agy', 'plan'), null);
  const claudeCaps = { permissionModes: { supported: true, values: ['default', 'acceptEdits', 'plan', 'bypassPermissions'] } };
  assert.equal(permissionArg('claude', 'acceptEdits', claudeCaps), 'acceptEdits');
  assert.equal(permissionArg('claude', 'auto', claudeCaps), null, '이 버전에 auto가 없다');
  assert.equal(permissionArg('claude', 'plan', { permissionModes: { supported: false, values: [] } }), null);
  assert.equal(permissionArg('claude', 'plan', { permissionModes: { supported: 'unknown', values: [] } }), 'plan');
  const codexCaps = { permissionModes: { supported: true, values: ['read-only', 'workspace-write', 'danger-full-access'] } };
  assert.equal(permissionArg('codex', 'plan', codexCaps), 'plan');
  assert.equal(permissionArg('codex', 'auto', { permissionModes: { supported: true, values: ['read-only'] } }), null);
  assert.deepEqual(['plan', 'acceptEdits', 'auto'].map(p => cliValue('codex', p)), ['read-only', 'workspace-write', 'workspace-write']);
});
