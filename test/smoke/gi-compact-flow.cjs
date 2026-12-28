// 좁은 채팅에서도 실행 권한과 작업 위치를 확인하고 예시를 펼칠 수 있다.
module.exports = async ({ evaluate, waitFor, fixtures, assert, shot }) => {
  const id = await evaluate(`openAgentChatTab({provider:'codex',cwd:${JSON.stringify(fixtures[0].cwd)},tui:false}).chatId`);
  const tab = `hermitAgentChat.activeChats.get(${JSON.stringify(id)}).tab`;
  const host = tab + '.host';
  try {
    await waitFor(() => evaluate(`!!${host}.querySelector('.chat-starter-card')`), '채팅 시작 카드');
    await evaluate(`activateWorkAreaTab(${tab}); 0`);
    const state = action => evaluate(`(() => {
      const host = ${host};
      const find = s => host.querySelector(s);
      ${action}
      return [[...host.querySelectorAll('.chat-starter-card')].filter(b => b.offsetWidth).length,
        !!find('.composer-run-group').offsetWidth, !!find('.composer-loc-group').offsetWidth,
        !!find('.composer-compact').offsetWidth, host.scrollWidth <= host.clientWidth + 1];
    })()`);
    assert.deepEqual(await state("host.style.maxWidth='350px'"), [2,false,true,true,true]);
    assert.equal(await evaluate(`[...${host}.querySelectorAll('.composer-loc-group .composer-chip-text')].filter(b => b.offsetWidth && b.textContent).length`), 2);
    await shot('gi-compact-folded');
    assert.deepEqual(await state("find('.chat-more').click();find('.composer-compact').click()"), [4,true,true,true,true]);
    await shot('gi-compact-chat');
    const draft = action => evaluate(`(() => {
      const root = ${host}, field = root.querySelector('.composer-textarea'), card = root.querySelector('.chat-starter-card');
      ${action}
      return [document.activeElement === field, !!card.offsetWidth, field.value, ${tab}.host.querySelectorAll('.chat-turn').length];
    })()`);
    const filled = await draft('card.click()');
    assert.deepEqual(filled.slice(0, 2), [true, false]);
    assert.match(filled[2], /변경을 검토/);
    assert.equal(filled[3], 0, '예시 선택으로 바로 전송하지 않는다');
    await shot('gi-compact-draft');
    assert.deepEqual(await draft("field.value='내 초안'; field.dispatchEvent(new Event('input')); card.click()"), [true,false,'내 초안',0]);
    const switchDisplay = () => evaluate(`(() => {
      const root = ${host}, field = root.querySelector('.composer-textarea');
      root.querySelector('.run-ctx').click();
      hermitSessionPopover.el.querySelector('[data-switch-display]').click();
      return [${tab}.hermitTui, field.value, document.activeElement === field, hermitSessionPopover.isOpen()];
    })()`);
    assert.deepEqual(await switchDisplay(), [true, '내 초안', true, false]);
    assert.deepEqual(await switchDisplay(), [false, '내 초안', true, false]);
    assert.deepEqual(await draft("field.value=''; field.dispatchEvent(new Event('input'))"), [true,true,'',0]);
    assert.deepEqual(await state("find('.chat-more').click();find('.composer-compact').click();host.style.maxWidth='';host.style.minWidth='760px'"), [4,true,true,false,true]);
  } finally {
    await evaluate(`closeTab(${tab},{confirm:false}).then(()=>true)`);
  }
};
