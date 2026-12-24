// 화면 시험이 두 화면(이전 classic · 새 next)에서 같은 것을 보게 하는 자리 표. 시나리오는 ui로 받는다.
// 왼쪽 목록의 줄은 두 화면 모두 data-terminal-row(터미널 id)·data-state·data-current를 단다. 다른 것은 자리와 접힘뿐이다.
module.exports = (next, { evaluate, waitFor }) => {
  const list = next ? '#side-next .sn-list' : '#terminal-rows';
  const main = next ? '.sn-row-main' : '.terminal-row-main';
  const self = {
    next, list, main,
    // 페이지 안에서 쓰는 식(문자열)이다.
    listEl: `document.querySelector(${JSON.stringify(list)})`,
    row: id => `document.querySelector(${JSON.stringify(list)} + ' [data-terminal-row="' + ${JSON.stringify(id)} + '"]')`,
    // 모델·추론 단추와 그 창: 이전 화면은 터미널 아래 실행 줄, 새 화면은 패널 머리에 있다. host는 페이지 안의 패인 식을 받는다.
    model: next ? { host: pane => `${pane}.tab.workArea.panel`, trigger: '.ph-model', pop: '.ph-popover', sync: pane => `hermitPaneHead.sync(${pane}.tab.workArea)` }
      : { host: pane => `${pane}.section`, trigger: '.agent-strip-model', pop: '.agent-strip-popover', sync: pane => `hermitAgentStrip.syncPane(${pane})` },
    // 새 화면은 칸이 많거나 창이 좁으면 목록을 48px 띠로 줄인다. 목록의 크기·포커스를 보는 시험은 먼저 편다.
    async showLeft() {
      if (!next || await evaluate('document.body.dataset.left === "open" || document.body.dataset.overlay === "left"')) return;
      await evaluate('openPanelOverlay("workspaces-panel"); 0');
      await waitFor(() => evaluate(`document.querySelector('${list}').offsetWidth > 100`), '왼쪽 목록 펴기');
    },
    // 겹쳐 띄운 목록이 있으면 Esc는 그것부터 닫는다. 다른 것의 Esc를 볼 때 먼저 닫는다.
    hideLeft: () => (next ? evaluate('closePanelOverlay(); 0') : null),
    // 새 화면은 셸 기록을 '셸 기록 N건'으로 접는다. 기록 줄을 보는 시험은 먼저 편다.
    showRecords: () => evaluate('renderResults(); document.querySelector("#commands .shell-records-toggle[aria-expanded=false]")?.click(); 0'),
    // 새 화면의 체크박스는 '선택'을 누른 동안에만 있다(이전 화면은 늘 있다).
    selecting: on => (next ? evaluate(`setResultSelecting(${on}); 0`) : null),
    // 줄 메뉴에서 이름으로 고른다(새 화면은 눈·닫기 아이콘 대신 메뉴에 있다).
    rowMenu: async (id, label) => { if (next) await self.showAll(); return evaluate(`(async () => { document.querySelector('${list} [data-terminal-row="' + ${JSON.stringify(id)} + '"] :is(.sn-more, .terminal-row-more)').click(); await new Promise(done => setTimeout(done, 80));
      const item = [...document.querySelectorAll('.context-menu button')].find(node => node.textContent.startsWith(${JSON.stringify(label)})); item?.click(); return Boolean(item); })()`); },
    // 새 화면은 쉬는 줄을 '유휴 N'으로 접는다. 모든 줄을 보는 시험은 먼저 편다.
    async showAll() {
      await evaluate('tasksSidebar(); 0');
      if (!next) return;
      const closed = `[...document.querySelectorAll('#side-next .sn-fold[data-act=idle][aria-expanded=false], #side-next .sn-dormant[aria-expanded=false]')]`;
      await waitFor(async () => { const left = await evaluate(`(() => { const all = ${closed}; all[0]?.click(); return all.length; })()`); return left === 0; }, '쉬는 줄 펴기');
    }
  };
  return self;
};
