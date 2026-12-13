// H4 CLI 지연 측정(설계 6단계 §8·§11): 실제 powershell.exe로 hermit.ps1을 불러 예전 빠른 길(v1 상태 파이프, PowerShell만)과
// 새 길(Hermit.exe/electron.exe RunAsNode → hermit-cli.cjs)의 걸린 시간 p50·p95를 잰다. 창은 띄우지 않는다(임시 데이터 폴더).
// 사용: node scripts/cli-latency.cjs [--n 12] [--service]   --service: 실행 서비스를 켜고 새 길이 서비스로 가는 경우도 잰다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const repo = path.join(__dirname, '..');
const args = process.argv.slice(2);
const n = Math.max(3, Number(args[args.indexOf('--n') + 1]) || 12);
const withService = args.includes('--service');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-latency-'));
const env = { ...process.env, HERMIT_ROOT: root, HERMIT_STATUS_FILE: path.join(root, 'status', 'connection.json') };
delete env.ELECTRON_RUN_AS_NODE; delete env.HERMIT_TOKEN; delete env.HERMIT_CAP;

function time(argv) {
  const started = process.hrtime.bigint();
  try { execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(repo, 'hermit.ps1'), ...argv], { env, stdio: 'ignore', windowsHide: true, timeout: 60000 }); } catch {}
  return Number(process.hrtime.bigint() - started) / 1e6;
}
const pct = (list, p) => { const s = [...list].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]); };
function measure(label, argv) {
  time(argv);  // 첫 실행(디스크 캐시) 제외
  const list = Array.from({ length: n }, () => time(argv));
  return { label, p50: pct(list, 50), p95: pct(list, 95), min: Math.round(Math.min(...list)) };
}

(async () => {
  const rows = [
    measure('예전 길: hermit status -Json (v1, 창 없음 → 오프라인)', ['status', '-Json']),
    measure('예전 길: hermit pipelines -Json (v1, 창 없음)', ['pipelines', '-Json']),
    measure('새 길: hermit control -Json (RunAsNode, 파일)', ['control', '-Json']),
    measure('새 길: hermit runs -Json (RunAsNode, 파일 경로)', ['runs', '-Json']),
    measure('새 길: hermit doctor -Json (RunAsNode)', ['doctor', '-Json'])
  ];
  let info = null;
  if (withService) {
    const client = require('../main/service/client.cjs');
    ({ info } = await client.ensure({ root, appDir: repo, execPath: path.join(repo, 'node_modules', 'electron', 'dist', 'electron.exe'), appVersion: require('../package.json').version,
      env: { ...process.env, HERMIT_SERVICE_IDLE_MS: '600000', HERMIT_SERVICE_ATTENTION: '0', HERMIT_SERVICE_CHAT: '0', HERMIT_SERVICE_JOBS: '0' } }));
    rows.push(measure('새 길: hermit runs -Json (RunAsNode → 실행 서비스)', ['runs', '-Json']));
    const gui = await client.connect(info, { kind: 'gui', version: require('../package.json').version });
    await gui.request('shutdown', { mode: 'if-idle' }).catch(() => {});
    gui.close();
  }
  console.log(JSON.stringify({ n, at: new Date().toISOString(), node: process.version, rows }, null, 1));
  for (const r of rows) console.log(`${String(r.p50).padStart(6)} ms p50 ${String(r.p95).padStart(6)} ms p95  ${r.label}`);
  setTimeout(() => fs.rmSync(root, { recursive: true, force: true }), 1500);
})();
