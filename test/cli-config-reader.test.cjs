const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { readCliConfig, parseTopLevelTomlKeys, clearCliConfigCache } = require('../main/cli-config-reader.cjs');

test('parseTopLevelTomlKeys: 최상위 키만 읽고 주석·하위 테이블·다른 키는 무시한다', () => {
  const toml = [
    '# Codex settings',
    'model = "gpt-5.4"',
    'model_reasoning_effort = \'xhigh\' # inline comment',
    'api_key = "secret-should-not-be-read"',
    '',
    '[profiles.fast]',
    'model = "gpt-5-mini"',
    'model_reasoning_effort = "low"'
  ].join('\n');

  assert.deepEqual(
    parseTopLevelTomlKeys(toml, new Set(['model', 'model_reasoning_effort'])),
    { model: 'gpt-5.4', model_reasoning_effort: 'xhigh' }
  );
});

test('readCliConfig: Claude settings.json의 model과 Codex config.toml의 model·effort만 읽기 전용으로 읽는다', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-cli-cfg-'));
  try {
    const claudeDir = path.join(tmp, '.claude');
    const codexDir = path.join(tmp, '.codex');
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.mkdirSync(codexDir, { recursive: true });

    fs.writeFileSync(path.join(claudeDir, 'settings.json'), JSON.stringify({
      model: 'opus',
      apiKeyHelper: 'should-not-leak',
      env: { SECRET: '123' }
    }), 'utf8');
    fs.writeFileSync(path.join(codexDir, 'config.toml'), [
      'model = "gpt-5.4"',
      'model_reasoning_effort = "high"'
    ].join('\n'), 'utf8');

    const claude = readCliConfig('claude', { homeDir: tmp, claudeConfigDir: claudeDir });
    assert.deepEqual(claude, { provider: 'claude', model: 'opus', effort: null, source: 'settings.json', found: true });
    assert.equal('apiKeyHelper' in claude, false);

    const codex = readCliConfig('codex', { homeDir: tmp, codexHomeDir: codexDir });
    assert.deepEqual(codex, { provider: 'codex', model: 'gpt-5.4', effort: 'high', source: 'config.toml', found: true });

    // 파일이 없으면 found: false로 안전하게 돌아온다.
    const missing = readCliConfig('claude', { homeDir: tmp, claudeConfigDir: path.join(tmp, 'missing') });
    assert.deepEqual(missing, { provider: 'claude', model: null, effort: null, source: 'settings.json', found: false });

    // 허용되지 않은 제공자 ID는 거절한다.
    const invalid = readCliConfig('../etc/passwd');
    assert.equal(invalid.found, false);
    assert.equal(invalid.model, null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('readCliConfig: 30초 캐시를 재사용하고 만료 후 다시 읽는다', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-cli-cache-'));
  const prevDir = process.env.CLAUDE_CONFIG_DIR;
  try {
    const claudeDir = path.join(tmp, '.claude');
    fs.mkdirSync(claudeDir, { recursive: true });
    process.env.CLAUDE_CONFIG_DIR = claudeDir;
    clearCliConfigCache();

    fs.writeFileSync(path.join(claudeDir, 'settings.json'), JSON.stringify({ model: 'opus' }), 'utf8');
    const first = readCliConfig('claude', { now: 1000 });
    assert.equal(first.model, 'opus');

    // 파일을 바꿔도 30초 이내에는 캐시된 값을 돌려준다.
    fs.writeFileSync(path.join(claudeDir, 'settings.json'), JSON.stringify({ model: 'sonnet' }), 'utf8');
    const cached = readCliConfig('claude', { now: 1000 + 15000 });
    assert.equal(cached.model, 'opus');

    // 30초 경과 후 새 값을 읽는다.
    const refreshed = readCliConfig('claude', { now: 1000 + 31000 });
    assert.equal(refreshed.model, 'sonnet');
  } finally {
    if (prevDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = prevDir;
    clearCliConfigCache();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
