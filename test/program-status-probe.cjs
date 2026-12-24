// 셸에서 돌리는 작은 프로그램: 상태 신호를 지원하는지 묻고(OSC 7501), 답이 왔는지와 걸린 시간을 파일에 적는다.
exports.write = (fs, path, folder) => {
  const script = path.join(folder, 'program-status-probe.js'), out = path.join(folder, 'program-status-result-' + Date.now() + '.json');
  fs.writeFileSync(script, `
let got = ''; const at = Date.now();
const end = () => { require('node:fs').writeFileSync(process.argv[2], JSON.stringify({ answered: /\\x1b\\]7501;\\?(?:\\x07|\\x1b\\\\)/.test(got), ms: Date.now() - at, got: Buffer.from(got, 'latin1').toString('hex') })); process.stdin.setRawMode(false); process.exit(); };
process.stdin.setRawMode(true);
process.stdin.on('data', data => { got += data.toString('latin1'); if (/7501;\\?(?:\\x07|\\x1b\\\\)/.test(got)) end(); });
setTimeout(end, 3000);
process.stdout.write('\\x1b]7501;?\\x1b\\\\');
process.stdout.write('\\x1b]7501;state=working:app=probe\\x1b\\\\');
`);
  return { command: `& '${process.execPath}' '${script}' '${out}'`, result: () => { try { return JSON.parse(fs.readFileSync(out, 'utf8')); } catch { return null; } } };
};
