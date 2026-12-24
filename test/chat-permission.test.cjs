// 채팅 권한: 고를 수 있는 것, 실제로 붙는 인자, 미리보기가 서로 같은가.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { buildSpawnSpec } = require('../main/chat-runner.cjs');
const { chatPermissionArgs } = require('../main/chat-permission.cjs');
const load = file => import(pathToFileURL(path.join(__dirname, '..', file)).href);

// 0.180.0의 codex exec: --full-auto가 없고 --approve-for-me가 있다.
const codex180 = { permissionModes: { supported: true, flag: '--sandbox', values: ['read-only', 'workspace-write', 'danger-full-access'], fullAuto: false, approveForMe: true } };
const claude = { permissionModes: { supported: true, flag: '--permission-mode', values: ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'], fullAuto: true } };

test('Codex 0.180.0 채팅에서 파일을 고치는 권한을 고를 수 있다', async () => {
  const { permissionOptionsFor } = await load('renderer/core/composer-rules.mjs');
  assert.deepEqual(permissionOptionsFor('codex', codex180, 'chat').map(o => o.value), ['plan', 'default', 'acceptEdits', 'auto']);
  // 터미널의 자동은 --full-auto가 있을 때만 보인다(없으면 편집 허용과 같은 인자가 된다).
  assert.deepEqual(permissionOptionsFor('codex', codex180, 'terminal').map(o => o.value), ['plan', 'default', 'acceptEdits']);
  const readOnly = { permissionModes: { ...codex180.permissionModes, values: ['read-only'], approveForMe: false } };
  assert.deepEqual(permissionOptionsFor('codex', readOnly, 'chat').map(o => o.value), ['plan', 'default'], 'CLI가 못 받는 것은 보이지 않는다');
});

test('고른 권한마다 실제 인자와 미리보기가 같다', async () => {
  const { formatArgsPreview, permissionOptionsFor } = await load('renderer/core/composer-rules.mjs');
  const expected = {
    codex: { plan: ['--sandbox', 'read-only'], default: [], acceptEdits: ['--sandbox', 'workspace-write'], auto: ['--approve-for-me'] },
    claude: { plan: ['--permission-mode', 'plan'], default: [], acceptEdits: ['--permission-mode', 'acceptEdits'], 'claude-auto': ['--permission-mode', 'auto'] },
    agy: { plan: ['--mode', 'plan'], acceptEdits: ['--mode', 'accept-edits'], auto: ['--mode', 'auto'] }
  };
  for (const [provider, caps] of [['codex', codex180], ['claude', claude], ['agy', null]]) {
    for (const { value } of permissionOptionsFor(provider, caps, 'chat')) {
      const args = expected[provider][value];
      const spec = buildSpawnSpec(provider, provider + '.exe', { prompt: 'x', permissionMode: value, capabilities: caps, sessionId: '11111111-2222-3333-4444-555555555555' });
      assert.ok(args, provider + ' ' + value);
      assert.deepEqual(chatPermissionArgs(provider, value, caps), args);
      if (args.length) assert.deepEqual(spec.args.slice(spec.args.indexOf(args[0]), spec.args.indexOf(args[0]) + args.length), args, spec.args.join(' '));
      else assert.ok(!spec.args.some(arg => ['--sandbox', '--permission-mode', '--approve-for-me', '--full-auto'].includes(arg)));
      assert.equal(formatArgsPreview({ provider, permission: value, capabilities: caps }), args.join(' ') || '추가 인수 없음', provider + ' ' + value);
      if (provider === 'codex' && args.length) assert.ok(spec.args.indexOf(args[0]) < spec.args.indexOf('resume'), 'resume보다 앞');
    }
  }
  // 위험한 값으로 가는 길은 없다.
  for (const value of ['bypassPermissions', 'danger-full-access', 'dontAsk']) for (const provider of ['claude', 'codex']) assert.deepEqual(chatPermissionArgs(provider, value, provider === 'codex' ? codex180 : claude), []);
});

test('이 권한으로 파일을 고칠 수 있는가: 모르면 할 수 있다고 하지 않는다', async () => {
  const { chatEditAccess } = await load('renderer/core/composer-rules.mjs');
  assert.equal(chatEditAccess('codex', 'plan', codex180), 'no');
  assert.equal(chatEditAccess('agy', 'plan', null), 'no');
  assert.equal(chatEditAccess('codex', 'acceptEdits', codex180), 'yes');
  assert.equal(chatEditAccess('claude', 'claude-auto', claude), 'yes');
  for (const [provider, caps] of [['codex', codex180], ['claude', claude]]) assert.equal(chatEditAccess(provider, 'default', caps, null), 'unsure', provider);
  // CLI 설정에 따로 정해 두었으면 그 값대로다.
  assert.equal(chatEditAccess('codex', 'default', codex180, { permission: 'workspace-write' }), 'yes');
  assert.equal(chatEditAccess('codex', 'default', codex180, { permission: 'read-only' }), 'no');
  assert.equal(chatEditAccess('claude', 'default', claude, { permission: 'acceptEdits' }), 'yes');
  assert.equal(chatEditAccess('claude', 'default', claude, { permission: 'manual' }), 'unsure');
});

test('기억한 권한: 에이전트마다, 아는 값만', async () => {
  const { normalizeChatPermissions } = await load('renderer/core/composer-rules.mjs');
  const once = normalizeChatPermissions({ codex: 'acceptEdits', claude: 'claude-auto', agy: 'bypassPermissions', nope: 'plan' });
  assert.deepEqual(once, { codex: 'acceptEdits', claude: 'claude-auto' });
  assert.deepEqual(normalizeChatPermissions(once), once);
  for (const bad of [null, [], 'x']) assert.deepEqual(normalizeChatPermissions(bad), {});
});

test('CLI 설정의 권한 기본값만 읽는다', () => {
  const fs = require('node:fs'), os = require('node:os');
  const { readCliConfig } = require('../main/cli-config-reader.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-perm-'));
  try {
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'acceptEdits', allow: ['Bash(secret)'] } }));
    fs.writeFileSync(path.join(dir, 'config.toml'), 'sandbox_mode = "workspace-write"\n[profiles.x]\nsandbox_mode = "danger-full-access"\n');
    const c = readCliConfig('claude', { homeDir: dir, claudeConfigDir: dir }), x = readCliConfig('codex', { homeDir: dir, codexHomeDir: dir });
    assert.deepEqual([c.permission, x.permission], ['acceptEdits', 'workspace-write']);
    assert.ok(!JSON.stringify(c).includes('secret'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
