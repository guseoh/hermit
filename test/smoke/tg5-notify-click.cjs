// G2 U1(사람 확인): 서로 다른 작업의 같은 오류가 Windows 알림 두 개로 뜨고, 각 알림을 누르면 제 터미널로 가는지.
// 옵트인: HERMIT_NOTIFY_CLICK=1. 앱 창을 최소화한 뒤 서로 다른 폴더의 셸 둘에서 같은 명령을 실패시킨다(긴 명령 알림 기준을 1초로 낮춤).
// 사람이 알림 두 개를 누르면(최대 HERMIT_NOTIFY_WAIT초, 기본 180) 클릭마다 이동한 터미널을 기록한다. 프롬프트·에이전트 요청 없음.
module.exports = async ({ evaluate, waitFor, sleep, assert, fixtures }) => {
  if (process.env.HERMIT_NOTIFY_CLICK !== '1') return;
  const { execFileSync } = require('node:child_process');
  const waitSec = Number(process.env.HERMIT_NOTIFY_WAIT) || 180;
  await evaluate(`(async()=>{
    localStorage.setItem('hermit-long-cmd-v1', JSON.stringify({ enabled: true, thresholdSec: 1 }));
    if (typeof appPreferences !== 'undefined') appPreferences.notifications = true;
    const a=await newShellTab(${JSON.stringify(fixtures[0].cwd)},workAreaFor());
    const b=await newShellTab(${JSON.stringify(fixtures[1].cwd)},workAreaFor());
    window.__u1={a,b,sent:[],clicks:[]};
    const orig=window.notifyEvent;
    window.notifyEvent=async opts=>{const r=await orig(opts);__u1.sent.push({title:opts.title,paneId:opts.target?.paneId,native:r.native,toast:r.toast});return r;};
    api.onNotificationOpen((taskId,eventKey,paneId)=>paneId&&(paneId===__u1.a.id||paneId===__u1.b.id)&&setTimeout(()=>__u1.clicks.push({paneId,current:currentPane()?.id,at:Date.now()}),600));
    return true;
  })()`);
  await waitFor(() => evaluate('__u1.a.running&&__u1.a.atPrompt&&__u1.b.running&&__u1.b.atPrompt'), 'two shells ready', 60000);
  const ids = await evaluate('({a:__u1.a.id,b:__u1.b.id})');
  // 이 시험이 띄운 창만 최소화한다: 창 제목을 고유하게 바꾼 뒤 그 제목으로 찾는다(실행 중인 설치본 Hermit은 건드리지 않음).
  const title = 'HERMIT-U1-' + Date.now();
  await evaluate(`document.title=${JSON.stringify(title)};true`);
  await sleep(500);
  // Get-Process의 MainWindowHandle은 이 창을 못 잡는 때가 있어 최상위 창을 직접 훑는다.
  const script = `
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class U1Win {
  delegate bool Cb(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Cb cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  public static int Minimize(string title) {
    int n = 0;
    EnumWindows((h, l) => { var s = new StringBuilder(256); GetWindowText(h, s, 256); if (s.ToString() == title) { ShowWindow(h, 6); n++; } return true; }, IntPtr.Zero);
    return n;
  }
}
'@
$n = 0
for ($i = 0; $i -lt 20 -and $n -eq 0; $i++) { $n = [U1Win]::Minimize('${title}'); if ($n -eq 0) { Start-Sleep -Milliseconds 250 } }
[string]$n`;
  const found = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim();
  console.log('U1 window search', found, await evaluate('document.title'));
  const minimized = Number(found.split(' ')[0]);
  await sleep(800);
  const away = await evaluate('({focused:document.hasFocus(),hidden:document.hidden})');
  console.log('U1 minimized windows', minimized, JSON.stringify(away));
  assert.ok(minimized === 1 && !away.focused, '시험 창을 최소화하지 못했다: ' + JSON.stringify({ minimized, away }));
  for (const id of [ids.a, ids.b]) await evaluate(`api.input(${JSON.stringify(id)}, "Start-Sleep 2; cmd /c exit 3\\r").then(()=>true)`);
  const mine = `__u1.sent.filter(s=>s.paneId===${JSON.stringify(ids.a)}||s.paneId===${JSON.stringify(ids.b)})`;
  await waitFor(() => evaluate(mine + '.length>=2'), 'two notifications sent', 30000);
  const sent = await evaluate(mine);
  console.log('U1 sent', JSON.stringify(sent));
  assert.ok(sent.every(s => s.native), 'Windows 알림 요청이 실제로 나갔다: ' + JSON.stringify(sent));
  console.log(`U1 >>> 지금 Windows 알림 두 개를 차례로 누르세요(최대 ${waitSec}초). 두 번째는 알림 센터에서 눌러도 됩니다.`);
  const deadline = Date.now() + waitSec * 1000;
  let clicks = [];
  while (Date.now() < deadline) {
    clicks = await evaluate('__u1.clicks');
    if (new Set(clicks.map(c => c.paneId)).size >= 2) break;
    await sleep(1000);
  }
  console.log('U1 clicks', JSON.stringify(clicks.map(c => ({ target: c.paneId === ids.a ? 'A' : c.paneId === ids.b ? 'B' : c.paneId, landed: c.current === ids.a ? 'A' : c.current === ids.b ? 'B' : c.current }))));
  await evaluate('(async()=>{for(const p of [__u1.a,__u1.b]) await closePane(p,{confirm:false}); return true;})()').catch(() => {});
  assert.ok(clicks.length > 0, '알림 클릭이 앱에 도착하지 않았다');
  for (const c of clicks) assert.equal(c.current, c.paneId, '누른 알림의 터미널로 이동');
  assert.equal(new Set(clicks.map(c => c.paneId)).size, 2, '두 알림 모두 눌러 각자 다른 터미널로');
};
