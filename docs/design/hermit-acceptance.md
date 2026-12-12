# Hermit 실행·화면 검증 기록

기준은 v0.1.66이다. 시험에서 직접 관측한 결과와 미확인 항목을 분리한다. 시험 프로필은 test/ui-smoke.cjs가 임시 폴더에 만든다. 파일·CLI 시험은 이 프로필 또는 별도 임시 작업 폴더에서만 실행한다.

## T01 호출 경로와 소유권

|제보|진입 → 기록 책임 → 읽는 화면|정리 조건|시험|
|---|---|---|---|
|알림|run-update → workspace.notifyTask → notify IPC 또는 renderer.toast → 최근 알림|같은 사건 억제, 이력 최대 50개, 창 종료|9g-delivery, Windows 실제 확인|
|인계·스크롤|executeHandoff → turns-queue / deliveries → ptyBridge → xterm|수락 전 보류, 실행 교체 시 자동 전송 금지, PTY detach|9f, 9g, 9q, queue-journal|
|현재 탭|selectTab / 패널 포커스 → syncSelectedTerminal → sidebar-row|비터미널 선택 시 입력 대상 해제|선택 100회|
|링크|OSC 8 / WebLinks → activateWeb → open-link → 기본 앱|클릭 이벤트별 한 번, 취소 시 호출 없음|링크·외부 앱|
|모델 목록|agent-capabilities / codex-models / agy-models → composer-bar|메뉴 닫기와 공급자 변경 시 늦은 응답 폐기|agent-capabilities, 9z1|
|모델 적용|agent-strip / composer-dock → model-switch → spawn → WorkbenchLaunchArgs|실행 교체·취소·탭 종료 시 예약 폐기|9z8, model-switch|
|Git|changes-view → workspace 높이 배분 → patch-review|사라진 경로 선택 해제|대량 파일·작은 화면|
|스크래치|메뉴 / 팔레트 → scratchNotes / dockTabs → 편집기 또는 셸|접기 시 유지, 저장 후 닫기, 셸 종료 시 PTY 정리|86, 97, 9l, zz|

실행 기록은 main/runs.cjs에서 정규화한다. paneId는 화면 위치, executionId는 run.id와 같은 실행, turnId는 실행 안의 요청을 식별한다. 대기열은 hermit-agent-queue-v2의 단일 스냅샷에 ID·본문·보류·일시 정지·미확인 발송을 함께 기록한다. 본문은 별도의 인계 프롬프트나 진단으로 복제하지 않는다.
