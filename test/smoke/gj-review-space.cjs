// 좁은 시작 화면의 가로 넘침과 변경 검토 중 알림의 클릭 가로채기를 함께 확인한다.
module.exports = async ({command,evaluate,waitFor,fixtures,assert,shot}) => {
  const id = JSON.stringify(fixtures[1].id);
  try {
    await command('Emulation.setDeviceMetricsOverride', {width:1024,height:620,deviceScaleFactor:1,mobile:false});
    await evaluate(`(() => {
      const tab = sessionTabs.get(${id});
      activateWorkAreaTab(tab, false);
      focusWorkspacePanel(tab.workArea.panel);
      openReview('changes');
      return true;
    })()`);
    await waitFor(() => evaluate('byId("commit-more").offsetWidth > 0'), '커밋 메뉴');
    await evaluate("toast('검토 중인 변경이 있습니다.',{kind:'warn',timeout:8000,action:{label:'확인',run:()=>{}}});0");
    await waitFor(() => evaluate(`(() => {
      const btn=byId('commit-more'), box=btn.getBoundingClientRect();
      const point=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
      const notices=byId('toasts').getBoundingClientRect();
      return notices.height>0 && notices.left>=0 && notices.right<box.left && btn.contains(point);
    })()`), '알림이 떠 있는 동안에도 커밋 메뉴를 누를 수 있음');
    await shot('gj-review-notice');
    const dimensions = await evaluate(`(async () => {
      const empty = document.createElement('div');
      empty.className = 'pane-empty';
      Object.assign(empty.style,{position:'fixed',left:'0',top:'0',height:'460px'});
      document.body.append(empty);
      try {
        renderWelcome({empty,tabs:new Set()});
        const sizes = [];
        for (const width of [350,240,360]) {
          empty.style.width = width+'px';
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
          const art = empty.querySelector('.welcome-ascii');
          sizes.push([empty.scrollWidth<=empty.clientWidth+1,art.scrollWidth<=art.clientWidth+1,art.textContent.split('\\n').length]);
        }
        return sizes;
      } finally { empty.remove(); }
    })()`);
    assert.deepEqual(dimensions,[[true,true,1],[true,true,1],[true,true,1]]);
  } finally {
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
