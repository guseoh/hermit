# Hermit V4 검수 기록

## 0 기준선
Hermit 0.1.2 · Electron 45.3.3 · Node 22.17.1 · Windows. origin/main 5a13dc43a649af61899b942d18ecb302b1f87f0f와 설계 기준 동일. AGENT_WORKBENCH_PROFILE 격리. 설계서 §08의 node --test 10개 파일 63/63.
키맵은 keybindings.js와 renderer/core/keymap.mjs에서 Alt+1/2, Ctrl+Shift+F/G, Ctrl+B o 확인 대상. 설정은 앱 설정과 Local Storage, 결과는 renderer.js, 파일·검색·PR·메모는 workspace.js 및 기존 뷰, 분할·복원은 panels.js, 사용량은 #agent-usage에서 전후 비교한다. 단계 번호가 같은 PNG는 Electron capturePage 원본이다.
## 1 공통 스타일
저장 폭 우선, 기본 폭과 버튼·탭·상태 스타일 조정. panels.js 문법과 런처 Esc 확인. 1.png.
## 2 도크
2.png. Windows Electron에서 접힘 레일을 통해 실행·활동·결과·변경·파일·검색·PR을 각각 열어 실제 요소 높이 확인. 작업 메모는 별도. 저장값이 없으면 자동 모드.
## 3 실행과 활동
3.png. 실제 taskId·lane 연결과 실행 모델, turn 및 PowerShell 기록 사용. node --test test/review-progress.test.cjs 3/3. 승인 전송은 추가하지 않고 터미널과 기존 상세로 연결. 도구별 파일 이벤트와 개별 패치 발췌는 미완.
## 4 변경 검토
4.png. 별도 Git 폴더에서 스테이징과 추가 수정, Codex 네이티브 채팅 첨부, 재수정 뒤 기존 초안 보존 및 최신 변경 버튼 확인. 기존 노트는 생성 시점 해시가 없어 게시 확인 전후만 비교한다.
## 5 결과와 도구
5.png, 5-busy.png. node --test test/review-links.test.cjs 1/1. 전체 필터는 열린 패널 기록을 합산한다. 실패 위치는 filesRead로 경계·줄 수 확인 후 원본 탭을 연다. 기본 PowerShell 프롬프트에서만 재입력 가능하며 나머지는 복사로 제한한다.
## 6 입력과 모델
6.png. node --test test/model-switch.test.cjs test/selection.test.cjs test/pty-bridge.test.cjs 14/14. Codex 채팅 시작 제안 두 개를 연속 눌러도 첫 초안 보존, 턴 0. 확인창 취소 후 초안 유지. 문서와 채팅에서 이전 PTY 자동 선택 차단.
