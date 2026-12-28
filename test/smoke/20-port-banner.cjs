// 터미널 localhost:포트 자동 감지 배너(renderer/views/port-banner.mjs) 스모크 시나리오.
module.exports = async ({ evaluate, waitFor, assert, shot }) => {
  assert.equal(await evaluate('typeof window.hermitPortBanner?.feed'), 'function');
  const id = await evaluate('newShellTab().then(pane => pane.id)');
  await waitFor(() => evaluate(`panes.get(${JSON.stringify(id)})?.running === true`), 'shell for port banner');

  // ANSI 이스케이프가 섞인 Vite 출력 주입
  await evaluate(`hermitPortBanner.feed(panes.get(${JSON.stringify(id)}), '\\x1b[32m➜\\x1b[0m Local: http://localhost:5173/\\r\\n'); 0`);
  const banner = await evaluate(`(()=>{
    const b = panes.get(${JSON.stringify(id)}).section.querySelector('.pane-port-banner');
    return b && {
      url: b.dataset.portUrl,
      preview: b.querySelector('.pane-port-preview')?.textContent,
      browser: b.querySelector('.pane-port-browser')?.textContent
    };
  })()`);
  assert.deepEqual(banner, { url: 'http://localhost:5173', preview: '미리보기', browser: '외부 브라우저' });
  await shot('20-port-banner');

  // 주소가 둘이면 +1 메뉴로 고를 수 있고, 미리보기는 열린 미리보기 탭을 다시 쓴다.
  await evaluate(`hermitPortBanner.feed(panes.get(${JSON.stringify(id)}), 'Server on http://127.0.0.1:3000\\r\\n'); 0`);
  const section = `panes.get(${JSON.stringify(id)}).section`;
  assert.equal(await evaluate(`${section}.querySelector('.pane-port-banner').dataset.portUrl`), 'http://127.0.0.1:3000');
  assert.ok(await evaluate(`${section}.querySelector('.pane-port-count').offsetHeight >= 24`), '다른 포트 선택 영역');
  await evaluate(`${section}.querySelector('.pane-port-count').click(); 0`);
  await evaluate(`[...document.querySelectorAll('[role=menuitem]')].find(node => node.textContent.includes('localhost:5173')).click(); 0`);
  assert.equal(await evaluate(`${section}.querySelector('.pane-port-banner').dataset.portUrl`), 'http://localhost:5173');
  const previewCount = 'document.querySelectorAll(".preview-panel").length';
  const before = await evaluate(previewCount);
  await evaluate('window.previousPreviews = [...document.querySelectorAll(".preview-panel")].map(node => [node, node.querySelector("iframe").src])');
  await evaluate(`${section}.querySelector('.pane-port-preview').click(); 0`);
  assert.equal(await evaluate(previewCount), before + 1, '새 셸은 다른 작업의 미리보기를 덮지 않는다');
  await evaluate(`${section}.querySelector('.pane-port-preview').click(); 0`);
  assert.equal(await evaluate(previewCount), before + 1, '같은 셸의 미리보기 탭은 하나만 쓴다');
  assert.ok(await evaluate('previousPreviews.every(([node, src]) => node.isConnected && node.querySelector("iframe").src === src)'));
  await evaluate(`(()=>{ for (const node of [...document.querySelectorAll('.preview-panel')]) { const tab = [...panelTree.querySelectorAll('.workspace-panel')].flatMap(p => [...(workArea(p)?.tabs ?? [])]).find(t => t.host === node); if (tab) closeWorkAreaItem(tab); } return 0; })()`);
  // 고른 주소(5173)를 닫으면 남은 주소(3000)가 보인다.
  await evaluate(`${section}.querySelector('.pane-port-dismiss').click(); 0`);
  assert.equal(await evaluate(`${section}.querySelector('.pane-port-banner').dataset.portUrl`), 'http://127.0.0.1:3000');

  // 닫기 버튼으로 배너를 닫을 수 있다.
  await evaluate(`panes.get(${JSON.stringify(id)}).section.querySelector('.pane-port-dismiss').click(); 0`);
  assert.equal(await evaluate(`!!panes.get(${JSON.stringify(id)}).section.querySelector('.pane-port-banner')`), false);

  await evaluate(`(()=>{const p=panes.get(${JSON.stringify(id)}); if (p) closeTab(p.tab); return 0;})()`);
};
