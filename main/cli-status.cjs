// Claude Code와 Antigravity가 호출하는 읽기 전용 상태줄 명령.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { normalize, segments, ansi } = require('./status-format.cjs');

function branchAt(cwd) {
  if (!cwd) return '';
  try {
    return execFileSync('git', ['branch','--show-current'], { cwd, windowsHide:true, timeout:700,
      encoding:'utf8', stdio:['ignore','pipe','ignore'] }).trim();
  } catch { return ''; }
}

function claudeState(file) {
  if (!file || !file.endsWith('.jsonl')) return '대기';
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const tail = Buffer.alloc(Math.min(32768,size));
    fs.readSync(fd,tail,0,tail.length,size-tail.length);
    for (const line of tail.toString('utf8').trim().split('\n').reverse()) {
      let item;
      try { item = JSON.parse(line); } catch { continue; }
      if (item.type === 'user') return '작업 중';
      if (item.type === 'assistant') {
        const tool = Array.isArray(item.message?.content) && item.message.content.findLast(c=>c.type==='tool_use');
        return tool ? '실행 '+tool.name : item.message?.stop_reason === 'end_turn' ? '완료' : '응답';
      }
    }
  } catch { /* 아직 기록이 없는 세션 */ }
  finally { if (fd !== undefined) fs.closeSync(fd); }
  return '대기';
}

function dataFor(id, info, cfg) {
  const cwd = info.workspace?.current_dir || info.cwd;
  const ctx = info.context_window || {};
  const model = info.model?.display_name || info.model?.id;
  const states = { idle:'대기', working:'작업 중', tool_use:'도구 실행', reviewing:'검토 중',
    authenticating:'인증 중', initializing:'준비 중', error:'오류' };
  function remaining(bucket,period) {
    const used = info.rate_limits?.[bucket]?.used_percentage;
    if (Number.isFinite(used)) return 100-used;
    if (!model) return null;
    const group = /gemini/i.test(model) ? 'gemini' : '3p';
    const fraction = info.quota?.[group+'-'+period]?.remaining_fraction;
    return Number.isFinite(fraction) ? fraction*100 : null;
  }
  return {
    model, effort:info.model?.effort || info.effort?.level, folder:cwd && path.basename(cwd),
    branch:cfg.order.includes('branch') ? info.worktree?.branch || branchAt(cwd) : '',
    state:states[info.agent_state] || (id === 'claude' && cfg.order.includes('state') ? claudeState(info.transcript_path) : info.agent_state),
    context:ctx.used_percentage ?? (ctx.total_input_tokens === 0 && ctx.total_output_tokens === 0 ? 0 : null),
    input:ctx.total_input_tokens, output:ctx.total_output_tokens, limit:remaining('five_hour','5h'), weekly:remaining('seven_day','weekly')
  };
}

if (require.main === module) {
  const id = process.argv[2];
  try {
    const cfg = normalize(JSON.parse(fs.readFileSync(path.join(process.env.HERMIT_STATUS_DIR, id+'.json'),'utf8')));
    const info = JSON.parse(fs.readFileSync(0,'utf8'));
    if (cfg.enabled) console.log(ansi(segments(cfg, dataFor(id,info,cfg), info.terminal_width || 96)));
  } catch { /* 상태줄 오류로 대화 출력을 방해하지 않는다. */ }
}
module.exports = { dataFor };
