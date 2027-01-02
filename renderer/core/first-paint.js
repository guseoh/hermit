// 첫 화면을 빨리 그리기 위한 준비. 스타일시트 바로 뒤, 다른 스크립트보다 먼저 읽는다.
(() => {
  // 글꼴은 글자를 배치할 때에야 요청된다. 미리 요청해 두면 대체 글꼴로 한 번 배치했다가 다시 하는 일이 준다.
  for (const [font, text] of [["13px 'Pretendard Variable'", '가'], ["14px 'D2Coding'", '가'], ["14px 'Symbols Nerd Font Mono'", '\ue0a0']]) {
    document.fonts?.load?.(font, text).catch(() => {});
  }
  // xterm은 읽히면서 queryCommandSupported('copy')를 한 번 묻는다. Chromium은 답하기 전에 화면 전체를 배치하므로(약 50ms),
  // 그 첫 물음에만 배치 없이 답하고 원래 함수로 돌려놓는다.
  document.queryCommandSupported = command => {
    delete document.queryCommandSupported;
    return command === 'copy' || document.queryCommandSupported(command);
  };
})();
