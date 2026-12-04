// 설정의 앱 버전·업데이트 내역과 업데이트 후 1회 안내(P1) 스모크 시나리오.
// 실제 업데이트 서버에는 접속하지 않고 개발 실행 전용 주입 IPC(setUpdateTestState)로 검증한다.
module.exports = async ({ evaluate, waitFor, assert, shot, fs, path, profile }) => {
  // 1) 설정 → 알림 & 업데이트 탭에서 현재 버전·마지막 확인·개발 실행 시 비활성화된 수동 확인 단추를 확인한다.
  await evaluate('openAppSettings(); hermitSettingsHub.selectTab("notifications"); 0');
  await waitFor(() => evaluate('!!byId("settings-update-card") && byId("settings-update-card").querySelector(".update-meta-value")?.textContent.startsWith("v")'), 'update card rendered');

  const initialCard = await evaluate(`(() => {
    const card = byId('settings-update-card');
    const btn = card.querySelector('.update-check-btn');
    return {
      text: card.textContent,
      disabled: btn.disabled,
      btnText: btn.textContent
    };
  })()`);
  assert.match(initialCard.text, /현재 버전/);
  assert.match(initialCard.text, /v\d+\.\d+\.\d+/);
  assert.match(initialCard.text, /개발 실행 모드/);
  assert.equal(initialCard.disabled, true, '개발 실행에서는 수동 업데이트 확인 단추를 비활성화한다');
  assert.equal(initialCard.btnText, '지금 확인');

  // 2) HTML 태그·스크립트가 섞인 가짜 패치 내역과 새 버전을 주입했을 때 안전한 텍스트로 보이고 접기/펼치기가 동작한다.
  const longHtmlNotes = '<script>window.__xss=1</script><ul>'
    + '<li>설정 화면에 앱 버전과 마지막 확인 시각 표시</li>'
    + '<li>&lt;안전한&gt; 일반 텍스트 패치 내역 렌더링</li>'
    + '<li>업데이트 뒤 첫 실행 1회 변경 내역 안내</li>'
    + '<li>릴리스 본문을 병합된 PR 제목 목록으로 자동 구성</li>'
    + '<li>다섯 번째 줄: 접기·전체 보기 전환 확인용 문장</li>'
    + '<li>여섯 번째 줄: 전체 보기 클릭 시 노출</li>'
    + '</ul>';
  await evaluate(`workbench.setUpdateTestState(${JSON.stringify({
    pendingVersion: '0.9.9',
    pendingNotes: longHtmlNotes,
    lastCheckAt: Date.now() - 60000,
    checkStatus: 'downloaded',
    checkMessage: 'v0.9.9 업데이트가 준비되었습니다.'
  })})`);

  await waitFor(() => evaluate('byId("settings-update-card").textContent.includes("v0.9.9") && !byId("settings-update-card").querySelector(".update-notes-box").hidden'), 'mock pending update shown');
  const notesCheck = await evaluate(`(() => {
    const box = byId('settings-update-card').querySelector('.update-notes-box');
    const body = box.querySelector('.update-notes-body');
    const toggle = box.querySelector('.update-notes-toggle');
    return {
      hasScriptTag: !!box.querySelector('script'),
      xssRan: !!window.__xss,
      collapsedText: body.textContent,
      toggleVisible: !toggle.hidden,
      toggleLabel: toggle.textContent
    };
  })()`);
  assert.equal(notesCheck.hasScriptTag, false, 'innerHTML을 쓰지 않아 script 태그가 생성되지 않는다');
  assert.equal(notesCheck.xssRan, false);
  assert.equal(notesCheck.collapsedText.includes('alert'), false);
  assert.match(notesCheck.collapsedText, /<안전한> 일반 텍스트 패치 내역 렌더링/);
  assert.equal(notesCheck.toggleVisible, true, '긴 패치 내역은 기본으로 접힌다');
  assert.equal(notesCheck.toggleLabel, '전체 보기');

  await evaluate('byId("settings-update-card").querySelector(".update-notes-toggle").click(); 0');
  const expanded = await evaluate(`(() => {
    const box = byId('settings-update-card').querySelector('.update-notes-box');
    return {
      text: box.querySelector('.update-notes-body').textContent,
      toggleLabel: box.querySelector('.update-notes-toggle').textContent
    };
  })()`);
  assert.match(expanded.text, /여섯 번째 줄: 전체 보기 클릭 시 노출/);
  assert.equal(expanded.toggleLabel, '접기');
  await evaluate('byId("settings-update-card").scrollIntoView({ block: "end" }); 0');
  await shot('9h-update-settings');

  // 설정 닫기
  await evaluate('byId("app-settings").close(); 0');

  // 3) 업데이트 뒤 한 번만 보이기: update-notes.json에 현재 버전과 내역을 넣고 첫 표시 후 shown=true가 기록돼 재실행 시 다시 뜨지 않는다.
  const countBefore = await evaluate('hermitUpdateNotice.whatsNewShownCount');
  await evaluate(`workbench.setUpdateTestState(${JSON.stringify({
    storedNotes: {
      version: 'current',
      notes: '<h3>새 버전 요약</h3><ul><li>설정에서 현재 버전과 패치 내역 확인</li><li>업데이트 뒤 첫 실행 1회 안내</li></ul>',
      shown: false
    }
  })})`);
  const shownFirst = await evaluate('hermitUpdateNotice.checkWhatsNew()');
  assert.equal(shownFirst, true, '업데이트 뒤 첫 실행에서 1회 표시된다');
  await waitFor(() => evaluate('!!byId("update-whats-new")'), 'whats-new card visible');
  const whatsNewText = await evaluate('byId("update-whats-new").querySelector(".update-whats-new-body").textContent');
  assert.match(whatsNewText, /설정에서 현재 버전과 패치 내역 확인/);
  assert.equal(await evaluate('!!byId("update-whats-new").querySelector("li, h3")'), false, 'HTML 태그 없이 텍스트로만 표시된다');
  await shot('9h-update-whats-new');

  // update-notes.json에 shown=true가 기록되었는지 확인하고, 다시 불러와도 두 번째는 표시되지 않음을 검증한다.
  const notesFile = path.join(profile, 'update-notes.json');
  await waitFor(() => {
    if (!fs.existsSync(notesFile)) return false;
    try { return JSON.parse(fs.readFileSync(notesFile, 'utf8')).shown === true; } catch { return false; }
  }, 'update-notes.json marked shown=true');
  await evaluate('hermitUpdateNotice.closeWhatsNew(); 0');
  await evaluate('workbench.setUpdateTestState({ reloadStoredNotes: true })');
  const shownSecond = await evaluate('hermitUpdateNotice.checkWhatsNew()');
  assert.equal(shownSecond, false, '이미 본 버전은 다시 표시하지 않는다');
  assert.equal(await evaluate('hermitUpdateNotice.whatsNewShownCount'), countBefore + 1);
  assert.equal(await evaluate('!!byId("update-whats-new")'), false);

  // 정리
  await evaluate('workbench.setUpdateTestState({ reset: true })');
  try { fs.rmSync(notesFile, { force: true }); } catch {}
};
