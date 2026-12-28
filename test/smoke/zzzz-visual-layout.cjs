// 화면 결함 검사: 시작·채팅·변경 화면을 어둡게/밝게 × 넓게/좁게로 띄워, 눈으로만 보이던 결함을 자동으로 잡는다.
//   글자 대비 4.5:1, 가로 넘침, 단추 겹침, 선택 상자 글자 잘림, 명령 칩이 프롬프트 글자를 가리는지, 채팅 입력창 바탕이 테마를 따르는지.
// 픽셀 비교는 글꼴·PC마다 달라 하지 않는다. HERMIT_SMOKE_SHOTS=<폴더>면 화면마다 PNG를 남긴다.
// 열린 탭을 모두 닫으므로 마지막에 돈다.
const audit = selector => `(() => {
  const root = document.querySelector(${JSON.stringify(selector)});
  if (!root) return { missing: true };
  const seen = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }); };
  const name = e => (e.className?.baseVal ?? e.className ?? '').toString().split(' ').filter(Boolean).slice(0, 2).join('.') || e.id || e.tagName.toLowerCase();
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = color => { context.clearRect(0, 0, 1, 1); context.fillStyle = '#000'; context.fillStyle = color; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data]; };
  const over = (top, under) => { const a = top[3] / 255; return [0, 1, 2].map(i => top[i] * a + under[i] * (1 - a)).concat(255); };
  const light = color => { const [r, g, b] = color.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const ratio = (a, b) => { const x = light(a), y = light(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const behind = e => {
    const layers = [];
    for (let at = e; at; at = at.parentElement) { const c = rgba(getComputedStyle(at).backgroundColor); if (c[3]) layers.push(c); if (c[3] === 255) break; }
    return layers.reduceRight((under, top) => over(top, under), rgba(getComputedStyle(document.body).backgroundColor));
  };
  const contrast = [], clipped = [], outside = [], overlaps = [];
  for (const e of root.querySelectorAll('*')) {
    if (!seen(e) || e.closest('.xterm, [aria-hidden=true], :disabled')) continue;
    const text = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data.trim()).join('');
    const style = getComputedStyle(e);
    if (/[\\p{L}\\p{N}]/u.test(text) && style.webkitTextFillColor !== 'rgba(0, 0, 0, 0)' && style.color !== 'rgba(0, 0, 0, 0)') {
      const back = behind(e), value = ratio(over(rgba(style.color), back), back);
      if (value < 4.45) contrast.push(name(e) + ' "' + text.slice(0, 16) + '" ' + value.toFixed(2));
    }
    if (e.tagName === 'SELECT') {
      const room = e.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom), need = parseFloat(style.fontSize) * 1.15;
      if (room < need) clipped.push(name(e) + ' ' + room.toFixed(1) + '<' + need.toFixed(1));
    }
  }
  // 스크롤 영역 밖으로 나가 보이지 않는 부분은 빼고 겹침을 본다.
  const shown = e => {
    const r = e.getBoundingClientRect(), out = { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    for (let at = e.parentElement; at; at = at.parentElement) if (getComputedStyle(at).overflow !== 'visible') {
      const c = at.getBoundingClientRect();
      out.left = Math.max(out.left, c.left); out.right = Math.min(out.right, c.right); out.top = Math.max(out.top, c.top); out.bottom = Math.min(out.bottom, c.bottom);
    }
    return out;
  };
  const box = root.getBoundingClientRect();
  const parts = [...root.querySelectorAll('button, select, input, textarea, aside, pre')].filter(e => seen(e) && !e.closest('.xterm'));
  for (const e of parts) {
    const r = e.getBoundingClientRect();
    if ((r.right > box.right + 1 || r.left < box.left - 1)) outside.push(name(e) + ' ' + Math.round(r.right - box.right));
  }
  const rects = parts.map(shown);
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
    if (parts[i].contains(parts[j]) || parts[j].contains(parts[i])) continue;
    const a = rects[i], b = rects[j];
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlaps.push(name(parts[i]) + ' × ' + name(parts[j]));
  }
  const sideways = [root, ...root.querySelectorAll('.chat-timeline, .welcome-ascii, .welcome-ff-box, .welcome-key-list')]
    .filter(e => seen(e) && e.scrollWidth > e.clientWidth + 1).map(e => name(e) + ' ' + e.scrollWidth + '>' + e.clientWidth);
  return { contrast: [...new Set(contrast)], clipped, outside, overlaps, sideways };
})()`;

module.exports = async ({ command, evaluate, waitFor, sleep, shot, assert, fixtures, fs, path }) => {
  const cwd = JSON.stringify(fixtures[1].cwd);
  const problems = [];
  const theme = await evaluate('hermitTheme.get?.() ?? document.documentElement.dataset.theme');
  const size = async (width, height) => { await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(500); };
  const sweep = async (screen, selector, extra) => {
    for (const mode of ['dark', 'light']) {
      await evaluate(`Promise.resolve(hermitTheme.set('${mode}')).then(() => true)`);
      for (const [width, height] of [[1320, 820], [900, 700]]) {
        await size(width, height);
        const found = await evaluate(audit(selector));
        for (const [kind, list] of Object.entries(found)) if (list === true || list.length) problems.push([screen, mode, width, kind, list]);
        const more = await extra?.(mode, width);
        if (more) problems.push([screen, mode, width, ...more]);
        await shot('visual-' + screen + '-' + mode + '-' + width);
      }
    }
  };
  try {
    // 시작 화면: 열린 탭이 하나도 없을 때.
    await evaluate('closeWorkAreaItems(workAreaTabList()); setDrawer(false); 0');
    await waitFor(async () => {
      await evaluate('byId("confirm-dialog").open && byId("confirm-accept").click(); 0');
      // fixture-note: 본 흐름이 만든 가짜 메모 탭이라 저장·닫기를 거치지 않고 떼어 낸다.
      await evaluate('(()=>{const t=noteTabs.get("fixture-note");if(t?.workArea&&workAreaTabList().length===1){const area=t.workArea;removeWorkAreaTab(t);noteTabs.delete(t.id);renderWorkArea(area);}})()');
      return evaluate('workAreaTabList().length === 0');
    }, 'all tabs closed');
    await waitFor(() => evaluate('!!document.querySelector(".welcome-environment")'), '시스템 요약');
    await evaluate('document.querySelector(".welcome-environment").open = true; 0');
    await waitFor(() => evaluate('!!document.querySelector(".welcome-tui") && !/확인 중/.test(document.querySelector(".welcome-cli-line").textContent)'), 'welcome screen', 60000);
    // 프로젝트 수는 왼쪽 목록에 있는 프로젝트를 센다(예전에는 늘 0이었다).
    const counted = await evaluate(`(() => {
      const folder = 'C:\\\\hermit-smoke-project', before = countProjects();
      projectFolders.add(folder); renderWelcome(workAreaFor());
      const result = { before, after: countProjects(), text: document.querySelector('.welcome-tui').textContent };
      projectFolders.delete(folder);
      return result;
    })()`);
    assert.equal(counted.after, counted.before + 1);
    assert.ok(counted.text.includes('프로젝트 ' + counted.after + ' ·'), '시작 화면의 프로젝트 수: ' + JSON.stringify(counted));
    await sweep('welcome', '.workspace-panel');

    // 채팅 빈 화면 + 터미널 나누기.
    await evaluate(`(async () => {
      const pane = await newShellTab(${cwd}, workAreaFor());
      const split = await newSplitTerminal(pane.tab.workArea.panel, 'right', ${cwd});
      window.__visual = { pane, area: split?.tab?.workArea ?? workAreaFor() };
      await openAgentChatTab({ provider: 'claude', cwd: ${cwd}, area: __visual.area });
      return true;
    })()`);
    await waitFor(() => evaluate('!!document.querySelector(".agent-chat-tab .chat-starters button")'), 'chat start screen');
    await sweep('chat', '.agent-chat-tab', async mode => {
      // 패인 번호·탭 줄·터미널 상태 줄의 글자 대비(채팅 탭 바깥).
      const around = (await evaluate(audit('#panel-tree'))).contrast;
      if (around.length) return ['panel-contrast', around];
      const lightness = await evaluate(`(() => { const probe = document.createElement('canvas').getContext('2d');
        const image = getComputedStyle(document.querySelector('.agent-chat-tab .composer-bar'), ':before').backgroundImage;
        return [...image.matchAll(/rgba?\\([^)]*\\)|color\\([^)]*\\)/g)].map(m => { probe.fillStyle = m[0]; probe.fillRect(0, 0, 1, 1); const d = probe.getImageData(0, 0, 1, 1).data; return Math.round((d[0] + d[1] + d[2]) / 3); }); })()`);
      return lightness.some(v => mode === 'light' ? v < 200 : v > 90) ? ['composer-surface', lightness] : null;
    });

    // 변경 화면.
    fs.writeFileSync(path.join(fixtures[1].cwd, 'visual.txt'), 'visual\n');
    await evaluate(`(async () => { selectTab(__visual.pane.tab); openReview('changes'); return true; })()`);
    await sleep(1500);
    await sweep('changes', '#changes-view');

    // 명령 칩: 프롬프트 줄이 끝까지 찼으면 글자를 가리지 않고, 비었으면 보인다.
    await size(1320, 820);
    const chips = await evaluate(`(async () => {
      const pane = __visual.pane, t = pane.terminal, write = text => new Promise(resolve => t.write(text, resolve));
      const out = [];
      for (const length of [t.cols, 10]) {
        await write('\\r\\n' + 'x'.repeat(length));
        const record = { marker: t.registerMarker(0), ok: true, duration: 15900, label: 'visual', selected: false };
        decorateRecord(pane, record);
        await write('\\r\\n');
        await new Promise(resolve => setTimeout(resolve, 400));
        const element = record.decoration?.element;
        out.push(element ? getComputedStyle(element).opacity : null);
        record.decoration?.dispose();
      }
      return out;
    })()`);
    if (!(chips[0] === '0' && Number(chips[1]) > 0)) problems.push(['terminal', 'command-chip', chips]);
  } finally {
    await command('Emulation.clearDeviceMetricsOverride', {});
    await evaluate(`Promise.resolve(hermitTheme.set(${JSON.stringify(theme)})).then(() => { delete window.__visual; return true; })`).catch(() => {});
  }
  if (problems.length) console.log(problems.map(item => 'VISUAL ' + JSON.stringify(item)).join('\n'));
  assert.equal(problems.length, 0, '화면 결함 ' + problems.length + '건');
};
