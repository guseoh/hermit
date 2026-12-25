// 화면 시험이 왼쪽 목록과 모델 단추를 찾는 자리 표. 시나리오는 ui로 받는다.
module.exports = ({ evaluate, waitFor }) => {
  const list = '#side-next .sn-list';
  const self = {
    list, main: '.sn-row-main',
    // 페이지 안에서 쓰는 식(문자열)이다.
    listEl: `document.querySelector(${JSON.stringify(list)})`,
    row: id => `document.querySelector(${JSON.stringify(list)} + ' [data-terminal-row="' + ${JSON.stringify(id)} + '"]')`,
    // 모델·추론 단추와 그 창은 패널 머리에 있다. host는 페이지 안의 패인 식을 받는다.
    model: { host: pane => `${pane}.tab.workArea.panel`, trigger: '.ph-model', pop: '.ph-popover', sync: pane => `hermitPaneHead.sync(${pane}.tab.workArea)` },
    // 칸이 많거나 창이 좁으면 목록이 48px 띠로 준다. 목록의 크기·포커스를 보는 시험은 먼저 편다.
    async showLeft() {
      if (await evaluate('document.body.dataset.left === "open" || document.body.dataset.overlay === "left"')) return;
      await evaluate('openPanelOverlay("workspaces-panel"); 0');
      await waitFor(() => evaluate(`document.querySelector('${list}').offsetWidth > 100`), '왼쪽 목록 펴기');
    },
    // 겹쳐 띄운 목록이 있으면 Esc는 그것부터 닫는다. 다른 것의 Esc를 볼 때 먼저 닫는다.
    hideLeft: () => evaluate('closePanelOverlay(); 0'),
    // 셸 기록은 '셸 기록 N건'으로 접혀 있다. 기록 줄을 보는 시험은 먼저 편다.
    showRecords: () => evaluate('renderResults(); document.querySelector("#commands .shell-records-toggle[aria-expanded=false]")?.click(); 0'),
    // 결과의 체크박스는 '선택'을 누른 동안에만 있다.
    selecting: on => evaluate(`setResultSelecting(${on}); 0`),
    // 시작 창에서 하나를 골라 시작한다(새 탭 창이면 'tab').
    async start(id, surface = 'task') {
      await evaluate(`hermitStart.open({ surface: ${JSON.stringify(surface)} }); 0`);
      const row = `document.querySelector('#start-dialog [data-id=${JSON.stringify(id)}]')`;
      await waitFor(() => evaluate(`!!${row}`), '시작 창의 ' + id);
      await evaluate(`${row}.click(); document.querySelector('#start-dialog .sd-start').click(); 0`);
    },
    // 줄 메뉴에서 이름으로 고른다.
    rowMenu: async (id, label) => { await self.showAll(); return evaluate(`(async () => { document.querySelector('${list} [data-terminal-row="' + ${JSON.stringify(id)} + '"] .sn-more').click(); await new Promise(done => setTimeout(done, 80));
      const item = [...document.querySelectorAll('.context-menu button')].find(node => node.textContent.startsWith(${JSON.stringify(label)})); item?.click(); return Boolean(item); })()`); },
    // 쉬는 줄은 '유휴 N'으로 접힌다. 모든 줄을 보는 시험은 먼저 편다.
    async showAll() {
      await evaluate('tasksSidebar(); 0');
      const closed = `[...document.querySelectorAll('#side-next .sn-fold[data-act=idle][aria-expanded=false], #side-next .sn-dormant[aria-expanded=false]')]`;
      await waitFor(async () => { const left = await evaluate(`(() => { const all = ${closed}; all[0]?.click(); return all.length; })()`); return left === 0; }, '쉬는 줄 펴기');
    }
  };
  return self;
};
