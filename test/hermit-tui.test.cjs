const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSpawnSpec, parseAgyStreamEvent, parseCodexJsonEvent, chatProcessEnv } = require('../main/chat-runner.cjs');
const { permissionOptionsFor } = require('../renderer/core/composer-rules.mjs');
const { normalizeConversation } = require('../main/conversations.cjs');
const { normalizeTui } = require('../renderer/views/hermit-tui.mjs');
const { classifyToolStep } = require('../renderer/core/chat-workblock.mjs');
const sessionId = 'aa334455-1111-2222-3333-123456789abc';

test('Windows 독립 Codex만 Desktop 전용 환경에서 분리하고 읽기 전용 정책을 유지', () => {
  const base = Object.freeze({ CODEX_WINDOWS_REGISTERED_CORE: '1', CODEX_HOME: 'C:\\profile', CODEX_PERMISSION_PROFILE: 'read-only' });
  const child = chatProcessEnv('codex', null, base, 'win32');
  assert.equal(child.CODEX_WINDOWS_REGISTERED_CORE, undefined);
  assert.equal(child.CODEX_HOME, base.CODEX_HOME);
  assert.equal(child.CODEX_PERMISSION_PROFILE, base.CODEX_PERMISSION_PROFILE);
  assert.equal(chatProcessEnv('agy', null, base, 'win32').CODEX_WINDOWS_REGISTERED_CORE, '1');
  assert.equal(chatProcessEnv('codex', null, base, 'linux').CODEX_WINDOWS_REGISTERED_CORE, '1');
  const spec = buildSpawnSpec('codex', 'codex.exe', { prompt:'read', permissionMode:'plan' });
  assert.equal(spec.args[spec.args.indexOf('--sandbox') + 1], 'read-only');
});

test('Antigravity 권한 메뉴는 명시적으로 선택한 모드만 CLI로 전달', () => {
  const modes = permissionOptionsFor('agy', null, 'chat').map(o => o.value);
  assert.deepEqual(modes, ['plan', 'acceptEdits', 'auto']);
  for (const [permissionMode, expected] of [['plan','plan'], ['acceptEdits','accept-edits'], ['auto','auto'], ['unknown','plan']]) {
    const { args } = buildSpawnSpec('agy', 'agy.exe', { prompt:'edit', permissionMode, sessionId });
    assert.equal(args[args.indexOf('--mode') + 1], expected);
    assert.ok(!args.includes('--dangerously-skip-permissions'));
  }
});

test('Hermit TUI 설정 유효성 및 대화 복원', () => {
  const opts = normalizeTui({ input:'round', loading:'off', tools:'tree', messages:'box',
    banner:'가'.repeat(650), accent:'red;position:absolute', welcome:'unknown' });
  assert.equal(opts.input, 'round');
  assert.equal(opts.loading, 'off');
  assert.equal(opts.banner.length, 600);
  assert.equal(opts.accent, normalizeTui().accent);
  assert.equal(opts.welcome, 'banner');
  for (const provider of ['agy','codex','claude']) {
    const saved = normalizeConversation({ id:sessionId, provider, tui:true, turns:[] });
    assert.equal(saved.provider,provider);
    assert.equal(saved.tui,true);
  }
  assert.equal(normalizeConversation({id:sessionId,provider:'claude'}).tui,undefined);
});

test('Antigravity는 계획 모드에서 stdin 한 줄로 전송하고 올바른 대화 ID만 재사용', () => {
  const prompt = '첫 줄\n두 번째 "줄" --mode auto';
  const spec = buildSpawnSpec('agy','agy.exe',{prompt, sessionId});
  assert.deepEqual(spec.args,['--no-server','--mode','plan','--input-format','stream-json','--output-format','stream-json','--conversation',sessionId]);
  assert.equal(spec.stdin.trim().split('\n').length,1);
  assert.deepEqual(JSON.parse(spec.stdin),{event:'user', message:{content:prompt}});
  assert.ok(!buildSpawnSpec('agy','agy.exe',{prompt,sessionId:'--invalid'}).args.includes('--conversation'));
});

test('Antigravity의 세션, 도구, 텍스트, 성공 및 오류 사건을 채팅 형식으로 변환', () => {
  const parse = data => parseAgyStreamEvent(JSON.stringify(data));
  assert.deepEqual(parse({event:'init',conversation_id:sessionId}),[{type:'session',sessionId}]);
  const tool = {step_type:'tool',step_index:2,tool_name:'read_file',tool_info:{parameters:{Path:'probe.txt'},output:'1 line'}};
  const step = step_update => parse({event:'step_update',step_update});
  const [start] = step({...tool,state:'ACTIVE'});
  assert.equal(classifyToolStep(start).target,'probe.txt');
  assert.deepEqual(step({...tool,state:'DONE'}).at(-1),{type:'tool-result',id:start.id,isError:false,output:'1 line'});
  assert.equal(step({...tool,state:'ERROR'}).at(-1).isError,true);
  assert.deepEqual(step({step_type:'agent_response',text_delta:'답변'}),[{type:'delta',text:'답변'}]);
  assert.deepEqual(parse({event:'result',result:{status:'SUCCESS',response:'ok',conversation_id:sessionId,duration_seconds:2.456}}),
    [{type:'done',sessionId,resultText:'ok',durationMs:2456}]);
  assert.deepEqual(parse({event:'result',result:{status:'ERROR',error:'failed'}}),[{type:'error',message:'failed'}]);
  assert.deepEqual(parseAgyStreamEvent('invalid'),[]);
  assert.equal(parseCodexJsonEvent(JSON.stringify({type:'item.completed',item:{type:'command_execution',status:'declined'}}))[0].isError,true);
});
