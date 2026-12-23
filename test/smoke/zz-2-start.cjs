// 새 작업·새 탭 창(재설계 6.9, U17~U21): 고르기와 시작하기가 나뉘고, 낮은 창에서도 제목과 시작 단추가 남고, 실패해도 고른 것이 남는다.
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fixtures }) => {
  const was = await evaluate('hermitUi.get()');
  const before = await evaluate('[...tabs.keys()]');
  const cwd = JSON.stringify(fixtures[0].cwd);
  const size = (width, height) => command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const press = (key, extra = '') => evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true ${extra} })); 0`);
  const view = () => evaluate(`(() => { const dialog = document.getElementById('start-dialog'), box = dialog.getBoundingClientRect(), text = node => node?.textContent ?? null;
    const inside = selector => { const r = dialog.querySelector(selector).getBoundingClientRect(); return r.height > 0 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.left >= box.left - 1 && r.right <= box.right + 1; };
    return { open: dialog.open, title: text(dialog.querySelector('h2')), start: text(dialog.querySelector('.sd-start')), width: Math.round(box.width), height: Math.round(box.height), fits: box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth,
      kept: ['h2', '.sd-head button', '.sd-search', '.sd-start', '.sd-foot button'].map(inside), chosen: [...dialog.querySelectorAll('[role=radio][aria-checked=true]')].map(node => node.dataset.id),
      rows: [...dialog.querySelectorAll('[role=radio]')].map(node => node.dataset.id), groups: [...dialog.querySelectorAll('h3')].map(text), problem: dialog.querySelector('.sd-problem').hidden ? '' : text(dialog.querySelector('.sd-problem')),
      options: dialog.querySelectorAll('.sd-options').length, scroll: dialog.scrollWidth > dialog.clientWidth }; })()`);
  const pick = id => evaluate(`document.querySelector('#start-dialog [data-id="${id}"]').click(); 0`);
  const tabCount = () => evaluate('tabs.size');
  try {
    await size(1440, 900);
    await evaluate(`hermitUi.set('next'); localStorage.removeItem('hermit-start-v1'); 0`);
    await evaluate(`newShellTab(${cwd}).then(() => 0)`);

    // 왼쪽 위 새 작업: 워크플로가 있고, 행을 눌러도 시작하지 않는다.
    const count = await tabCount();
    await evaluate(`byId('nav-new-terminal').click(); 0`);
    let now = await view();
    assert.deepEqual([now.open, now.title, now.start, now.chosen], [true, '새 작업', 'Claude Code로 시작', ['agent:claude']]);
    assert.deepEqual(now.groups.slice(0, 3), ['에이전트', '셸', '워크플로'], JSON.stringify(now));
    assert.ok(now.width >= 520 && now.width <= 600 && now.height <= 900 * 0.85 + 1, JSON.stringify(now));
    await pick('agent:codex');
    now = await view();
    assert.deepEqual([now.start, now.chosen, now.options], ['Codex로 시작', ['agent:codex'], 1]);
    await evaluate(`document.querySelector('#start-dialog [data-view=chat]').click(); 0`);
    assert.equal((await view()).start, 'Codex 채팅 열기');
    assert.equal(await tabCount(), count, '고르기만 했다');
    await shot('zz-2-start-task');
    assert.ok(now.rows.includes('flow:review') && now.rows.includes('flow:test') && now.rows.includes('todo'), now.rows.join());

    // 검색: 없으면 까닭과 지우기, 지우면 고른 것이 하나 있다.
    const search = text => evaluate(`(() => { const input = document.querySelector('#start-dialog .sd-search'); input.value = ${JSON.stringify(text)}; input.dispatchEvent(new Event('input')); input.focus(); return 0; })()`);
    await search('없는것zz');
    assert.deepEqual(await evaluate(`[document.querySelector('#start-dialog .sd-empty').textContent.includes('맞는 것이 없습니다'), document.querySelector('#start-dialog .sd-start').disabled]`), [true, true]);
    await press('Enter');
    assert.equal((await view()).open, true);
    await evaluate(`document.querySelector('#start-dialog [data-act=clear]').click(); 0`);
    await search('리뷰');
    assert.deepEqual((await view()).start, '계획 검토');
    await search('');

    // 폴더가 없어졌으면 시작하지 않고 고른 것을 둔 채 고칠 길을 보인다.
    await evaluate(`document.getElementById('start-dialog').close(); hermitStart.open({ surface: 'tab', folder: 'C:\\\\hermit-no-such-folder' }); 0`);
    const shells = (await view()).rows.filter(id => id.startsWith('shell:'));
    await pick(shells[0]);
    await evaluate(`document.querySelector('#start-dialog .sd-start').click(); 0`);
    await waitFor(async () => (await view()).problem.includes('폴더를 열 수 없습니다'), 'missing folder');
    now = await view();
    assert.deepEqual([now.open, now.chosen, now.start, now.title], [true, [shells[0]], '셸 열기', '새 탭']);
    assert.ok(now.groups.includes('도구') && !now.groups.includes('워크플로'), now.groups.join());
    assert.equal(await tabCount(), count);
    await shot('zz-2-start-problem');

    // 낮고 좁은 창에서도 제목·닫기·찾기·시작·취소가 남는다.
    for (const [width, height] of [[768, 559], [360, 320]]) {
      await size(width, height); await sleep(150);
      now = await view();
      assert.deepEqual([now.fits, now.kept, now.scroll], [true, [true, true, true, true, true], false], width + 'x' + height + JSON.stringify(now));
      await shot('zz-2-start-' + height);
    }
    await size(1440, 900);

    // Enter를 거듭 눌러도 셸은 하나만 열린다. 연 칸의 터미널로 초점이 간다.
    await evaluate(`document.getElementById('start-dialog').close(); hermitStart.open({ surface: 'tab', folder: ${cwd} }); 0`);
    await pick('shell:' + await evaluate('hermitProfiles.defaultId'));
    await press('Enter'); await press('Enter'); await press('Enter', ', repeat: true');
    await waitFor(async () => (await tabCount()) > count, 'one shell');
    await sleep(700);
    assert.equal(await tabCount(), count + 1, '중복 실행 없음');
    assert.equal(await evaluate(`document.getElementById('start-dialog').open`), false);
    assert.equal(await evaluate(`document.activeElement?.className.includes('xterm') && currentPane().host?.contains(document.activeElement) !== false`), true);

    // Ctrl+T 표식이 붙은 행이 실제로 열리는 셸이다.
    await evaluate(`hermitStart.open({ surface: 'tab', folder: ${cwd} }); 0`);
    await press('t', ', ctrlKey: true');
    await waitFor(async () => (await tabCount()) === count + 2, 'ctrl+t opens default shell');
    // 한글 조합 중 Enter는 실행이 아니다.
    await evaluate(`hermitStart.open({ surface: 'tab', folder: ${cwd} }); 0`);
    await press('Enter', ', isComposing: true');
    await sleep(300);
    assert.deepEqual([(await view()).open, await tabCount()], [true, count + 2]);
  } finally {
    await evaluate(`document.getElementById('start-dialog')?.close(); 0`);
    await evaluate(`Promise.all([...tabs.values()].filter(tab => !${JSON.stringify(before)}.includes(tab.id)).map(tab => closeTab(tab, { confirm: false }))).then(() => { localStorage.removeItem('hermit-start-v1'); hermitUi.set(${JSON.stringify(was)}); return 0; })`);
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
