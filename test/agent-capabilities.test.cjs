// U3-B CLI 지원 표(main/agent-diagnose.cjs capabilities) 단위 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseCapabilitiesFromHelp, capabilities } = require('../main/agent-diagnose.cjs');

test('agy 모델과 추론은 실제 도움말의 선택지만 노출한다', () => {
  const caps = parseCapabilitiesFromHelp('agy','Usage: agy [flags]\n--model Model\n--effort Reasoning (none|low|medium|high|xhigh|max)');
  assert.equal(caps.model.supported,true);
  assert.deepEqual(caps.effort.values,['none','low','medium','high','xhigh','max']);
});

test('parseCapabilitiesFromHelp: Claude --help에서 모델·effort·권한 모드 선택지를 정확히 파싱한다', () => {
  const help = `
Usage: claude [options] [prompt]
Options:
  --effort <level>                      Effort level (low, medium, high, xhigh, max)
  --model <model>                       Model for the current session
  --permission-mode <mode>              Permission mode (choices: "acceptEdits", "auto", "plan")
`;
  const caps = parseCapabilitiesFromHelp('claude', help);
  assert.deepEqual(caps.model, { supported: true, flag: '--model' });
  assert.deepEqual(caps.effort, { supported: true, flag: '--effort', key: null, values: ['low', 'medium', 'high', 'xhigh', 'max'] });
  assert.equal(caps.permissionModes.supported, true);
  assert.deepEqual(caps.permissionModes.values, ['acceptEdits', 'auto', 'plan']);
});

test('parseCapabilitiesFromHelp: Codex --help에서 -m, model_reasoning_effort, --sandbox, --full-auto를 판정한다', () => {
  const help = `
Usage: codex exec [OPTIONS] [PROMPT]
Options:
  -c, --config <key=value>              Override config
      --remote <ADDR>                   Explicit --model and -c model_reasoning_effort overrides
  -m, --model <MODEL>                   Model the agent should use
  -s, --sandbox <SANDBOX_MODE>          Select sandbox
                                        [possible values: read-only, workspace-write, danger-full-access]
      --approve-for-me                  Auto review
`;
  const caps = parseCapabilitiesFromHelp('codex', '', help);
  assert.deepEqual(caps.model, { supported: true, flag: '-m' });
  assert.equal(caps.effort.supported, true);
  assert.equal(caps.effort.flag, '-c');
  assert.equal(caps.effort.key, 'model_reasoning_effort');
  assert.deepEqual(caps.permissionModes.values, ['read-only', 'workspace-write', 'danger-full-access']);
  assert.equal(caps.permissionModes.fullAuto, false);
  assert.equal(caps.permissionModes.approveForMe, true);
});

test('parseCapabilitiesFromHelp: --help 형식을 못 읽으면 unknown, 없는 옵션은 false로 판정한다(추측 금지)', () => {
  const unknown = parseCapabilitiesFromHelp('claude', 'unexpected error output');
  assert.equal(unknown.model.supported, 'unknown');
  assert.equal(unknown.effort.supported, 'unknown');
  assert.equal(unknown.permissionModes.supported, 'unknown');

  const minimal = parseCapabilitiesFromHelp('claude', 'Usage: claude [options]\nOptions:\n  -h, --help  Display help\n');
  assert.equal(minimal.model.supported, false);
  assert.equal(minimal.effort.supported, false);
  assert.equal(minimal.permissionModes.supported, false);
});

test('capabilities: 버전별 캐시를 재사용하고 버전이 바뀌면 다시 읽는다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-caps-'));
  const cacheFile = path.join(dir, 'agent-capabilities.json');
  try {
    let execCalls = 0;
    let ver = '2.1.100';
    const probe = async () => ({ file: 'C:\\bin\\claude.exe', version: ver });
    const execHelp = async () => {
      execCalls++;
      return 'Usage: claude [options]\nOptions:\n  --model <model>  Model\n';
    };

    const first = await capabilities('claude', { probe, cacheFile, execHelp });
    assert.equal(first.cached, false);
    assert.equal(first.model.supported, true);
    assert.equal(execCalls, 1);

    const second = await capabilities('claude', { probe, cacheFile, execHelp });
    assert.equal(second.cached, true);
    assert.equal(execCalls, 1, '같은 버전이면 --help를 다시 부르지 않는다');

    ver = '2.1.101';
    const third = await capabilities('claude', { probe, cacheFile, execHelp });
    assert.equal(third.cached, false);
    assert.equal(execCalls, 2, '버전이 바뀌면 다시 읽는다');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI 도움말 시간 초과와 실행 오류는 캐시하지 않는다',async()=>{
  for (const [code,status] of [['ETIMEDOUT','unknown'],['ENOENT','failed']]){
    const result=await capabilities('claude',{probe:async()=>({file:'cli'}),execHelp:async()=>{throw Object.assign(Error('private'),{code})}});
    assert.equal(result.status,status);
    assert.ok(!JSON.stringify(result).includes('private'));
  }
});
