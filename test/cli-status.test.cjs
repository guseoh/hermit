const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { normalize, segments, ansi } = require('../main/status-format.cjs');
const { createStudio } = require('../main/status-studio.cjs');
const { dataFor } = require('../main/cli-status.cjs');
const { codexValues, claudeParts } = require('../renderer/views/cli-status.mjs');

test('Claude 첫 응답 대기 중에는 훅과 계정 한도를 반영하고 실제 응답 값은 보존', async () => {
  const { Terminal } = require('@xterm/xterm');
  const term = new Terminal({cols:120,rows:3,allowProposedApi:true});
  const cfg = normalize({order:['state','limit','weekly']});
  try {
    const initial = ansi(segments(cfg,{state:'완료'}));
    const latest = ansi(segments(cfg,{state:'완료',limit:97,weekly:91}));
    await new Promise(resolve=>term.write(initial+'\r\n'+latest+'\r\n완료 · 5h –',resolve));
    const render = i => claudeParts(term.buffer.active.getLine(i),cfg,'작업 중',{fiveHourPct:2,weeklyPct:9})
      ?.map(p=>p.text).join('');
    assert.equal(render(0),'작업 중 · 5h 98% · 7d 91%');
    assert.equal(render(1),'작업 중 · 5h 97% · 7d 91%');
    const fresh = claudeParts(term.buffer.active.getLine(1),cfg,null,{fiveHourPct:4,weeklyPct:10},true);
    assert.equal(fresh.map(p=>p.text).join(''),'완료 · 5h 96% · 7d 90%');
    assert.equal(render(2),undefined);
  } finally { term.dispose(); }
});

test('Antigravity의 작은 컨텍스트 및 한도 변화도 표시', () => {
  const cfg = normalize({order:['context','limit','weekly'],size:5,gauge:'dots'});
  const parts = segments(cfg,{context:4.18125,limit:98.00627,weekly:26.41476});
  assert.deepEqual(parts.map(p=>p.text),['ctx ●○○○○ 4.2%','5h 98.01%','7d 26.41%']);
});

test('CLI 상태줄 순서·색·폭·제어문자 제한', () => {
  const cfg = normalize({ order:['state','context','model','model','unknown'], separator:' | ',
    colors:{state:'#aabbcc',model:'invalid'}, gauge:'dots',size:4 });
  const sample = {state:'대기',context:50,model:'X\x1b\nY'};
  const parts = segments(cfg,sample);
  assert.deepEqual(parts.map(s=>s.text), ['대기','ctx ●●○○ 50%','XY']);
  assert.ok(ansi(parts).startsWith('\x1b[38;2;170;187;204m대기\x1b[0m | '));
  assert.equal(normalize({separator:'\x1b[2J'}).separator,' · ');
  assert.equal(segments(cfg,sample,8).length,1);
  assert.deepEqual(segments(normalize({order:['context']}),{}).map(x=>x.text),['ctx –']);
  for (const gauge of ['blocks','line','ascii','percent']) {
    assert.match(segments(normalize({order:['context'],gauge}),{context:130})[0].text,/100%$/);
  }
});

test('Claude와 Antigravity는 실제 할당량 단위와 컨텍스트 구분', () => {
  const cfg = normalize();
  const claude = dataFor('claude',{model:{display_name:'Opus'},rate_limits:{five_hour:{used_percentage:25}}},cfg);
  assert.equal(claude.limit,75);
  assert.equal(claude.weekly,null);
  const agy = dataFor('agy',{model:{display_name:'Gemini Helium'},agent_state:'tool_use',
    context_window:{used_percentage:16,total_input_tokens:2100,total_output_tokens:120},
    quota:{'3p-5h':{remaining_fraction:.19},'gemini-5h':{remaining_fraction:.8}}},cfg);
  assert.equal(agy.limit,80);
  assert.equal(agy.state,'도구 실행');
  assert.equal(agy.context,16);
  assert.equal(agy.input,2100);
});

test('Codex 0.179.0 기본 상태줄의 토큰·한도 인식 및 일반 출력 제외', () => {
  const footer = codexValues('  GPT-6.3-Astra high · Context 0% used · 0 in · 0 out · 5h 12% left · weekly 40% left ');
  assert.equal(footer.model,'GPT-6.3-Astra');
  assert.equal(footer.effort,'high');
  assert.equal(footer.limit,12);
  assert.equal(footer.weekly,40);
  assert.equal(footer.branch,undefined);
  assert.equal(codexValues('mock default · Context 42% used · 13.5k in · 892 out · test-tui').branch,'test-tui');
  assert.equal(codexValues('Read 3 files · Context 0% used'),null);
});

test('각 CLI별 설정 저장 및 독립 프로세스에서 상태줄 출력', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'hermit status '));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const studio = createStudio(dir);
  studio.initialize();
  const cfg = studio.save('agy',{order:['model','state'],separator:' / '});
  assert.deepEqual(studio.read('agy'),cfg);
  assert.notDeepEqual(studio.read('claude').order,cfg.order);
  assert.throws(()=>studio.save('../outside',{}));
  const wheel = JSON.parse(fs.readFileSync(path.join(dir,'claude-settings-wheel.json'),'utf8'));
  assert.equal(wheel.wheelScrollAccelerationEnabled,false);
  assert.ok(wheel.hooks.Stop);
  assert.equal(wheel.statusLine.type,'command');
  const run = () => execFileSync(process.execPath,[require.resolve('../main/cli-status.cjs'),'agy'],{
    input:JSON.stringify({model:{display_name:'Gemini'},agent_state:'working'}),
    encoding:'utf8',env:{...process.env,HERMIT_STATUS_DIR:dir}
  }).replace(/\x1b\[[\d;]+m/g,'').trim();
  assert.equal(run(),'Gemini / 작업 중');
  studio.save('agy',{enabled:false});
  assert.equal(run(),'');
});
