# Hermit 개발 지침

이 저장소를 고치는 사람과 AI 에이전트가 함께 지키는 규칙이다. **앱 안에서 도는 에이전트의 실행 정책은 여기에 적지 않는다**(아래 "실행 정책").
화면 규칙의 정본은 `docs/STYLEGUIDE.md`, 배포는 `docs/release.md`, 지난 결정은 `docs/handoff.md`다. 같은 내용을 여기에 되풀이하지 않는다.

## 제품

Hermit은 여러 AI 에이전트 CLI(Claude Code·Codex·Antigravity)와 터미널을 한곳에서 가볍게 굴리는 Windows용 개인 작업대다. 작업을 맡기고 돌아왔을 때 무엇이 바뀌었고, 무엇이 검증됐고, 어디에 판단이 필요한지 한 화면에서 알 수 있어야 한다. 셸 하나를 열 때는 그 절차를 시작하지 않는다.

- 쓰지 않는 기능은 프로세스도 주기 작업도 시작하지 않는다.
- 상태·이름·숫자는 한 곳에서 정하고 모든 화면이 그것을 읽는다.
- 에이전트의 완료 보고, 검사 결과, 리뷰 결과, 병합 가능 여부는 서로 다른 사실이다. **모르는 값과 빠진 부품을 성공으로 바꾸지 않는다.**
- 자체 모델 실행, 장기 기억 DB, 모델 자동 배정, 모바일·클라우드 실행, Monaco 편집기는 넣지 않는다.

## 구조

| 자리 | 책임 | 지킬 것 |
|---|---|---|
| `main.cjs`, `main/`, 루트 `*.cjs` | Electron 메인: PTY, Git, 파일, CLI 실행, IPC | CommonJS. 화면 판단을 넣지 않는다. IPC는 `preload.cjs`에 이름을 하나씩 연다 |
| `main/service/` | 창이 없어도 도는 실행 서비스 | Node 모드(`ELECTRON_RUN_AS_NODE`)로 돈다. Electron API를 쓰지 않는다 |
| `renderer/core/` | 순수 규칙(상태, DAG, PR 판단, 검증, 이름) | DOM·IPC 없음. `node --test`로 검사한다. main도 `import()`로 같은 파일을 쓴다 |
| `renderer/agents/` | 단계형 실행·DAG·인계 | 끝 판정은 `core/step-end.mjs`, DAG 판단은 `core/dag.mjs`만 쓴다. 스케줄러를 더 만들지 않는다 |
| `renderer/views/`, `renderer/git/`, `renderer/ui/` | 화면 | 판정을 다시 하지 않고 core의 결과를 그린다 |
| `renderer/workspace/`, `renderer.js`, `panels.js`, `workbench-tools.js` | 작업 목록·패널·터미널을 잇는 기존 스크립트 | 전역 스크립트다. 새 규칙은 core로 뺀다 |
| `renderer/styles/` | CSS | 색은 `tokens.css`의 토큰만. 앞 규칙을 통째로 덮는 파일을 만들지 않는다 |
| `vendor/renderer/` | `npm run build:renderer`의 결과 | 손으로 고치지 않는다. 렌더러를 고쳤으면 다시 만들어 함께 커밋한다 |

## 코드

- 고치기 전에 그 규칙이 이미 있는지 찾는다. 상태 이름은 `core/state-names.mjs`, PR·검사 집계는 `core/pull-model.mjs`, 검증은 `core/goal-verification.mjs`다.
- 결함은 재현하는 시험을 먼저 쓰고 고친다. 정상 경로와 실패 경로를 함께 시험한다.
- 오류를 삼키거나 성공으로 바꾸지 않는다. 기존 시험을 통과시키려고 검사를 약하게 만들지 않는다. 기대가 바뀌었으면 까닭을 커밋에 적는다.
- 비동기 일에는 시도 번호나 세대 확인을 두어 늦게 온 결과가 새 상태를 덮지 않게 한다. 타이머와 구독은 끝날 때 푼다.
- 저장 형식을 바꾸면 옛 저장본을 읽는 경로를 두고, 두 번 읽어도 결과가 같게 한다. 저장 키와 앱 데이터 경로는 바꾸지 않는다.
- 문구와 주석은 짧은 한국어로 쓴다.

## 화면

- `docs/STYLEGUIDE.md`를 따른다. 색은 상태에만, 강조색은 포커스와 현재 위치에만 쓴다. 아이콘은 `icons.js`(Lucide)만 쓴다.
- 글자 크기를 키우지 않는다. 위계는 굵기·색·간격으로 만든다(사용자 결정).
- 하단 사용량 바의 순서·표시 방향·크기·색·상세 창·저장 키를 바꾸지 않는다.
- 좁아져도 답할 단추, `+`, `⋯`는 남긴다. 아이콘만 있는 단추에는 `title`과 `aria-label`을 단다.
- CSS가 있다는 것으로 끝내지 않는다. 앱을 띄워 화면을 보고 확인한다.

## 실행 정책

앱이 에이전트에게 적용하는 규칙은 코드에 있다: 담당은 `core/agent-policy.mjs`, 승인은 `core/approval-rules.mjs`, 시작 권한은 `main/launch-permission.cjs`, 외부 제어는 `main/control-store.cjs`·`main/cap-tokens.cjs`, 앱이 설치하는 스킬은 `main/hermit-skill.cjs`다. 이 문서를 고쳐서 그 동작을 바꿀 수 없고, 그 스킬에 개발 규칙을 넣지 않는다.

- 실행을 지휘하는 주체는 하나다. 외부 하네스에 맡긴 단계를 Hermit이 다시 시도하지 않는다.
- 필요한 실행기·검사기가 없으면 시작 전에 막고 까닭을 보인다. 모의 실행은 따로 고른 때만 하고 그 결과를 근거로 쓰지 않는다.
- 자동 수정의 기본은 꺼짐이다. 사용자의 작업 폴더를 자동으로 되돌리지 않는다.

## 검증

```powershell
npm run build:renderer
```
```powershell
npm run lint
```
```powershell
npm run typecheck
```
```powershell
npm test
```

- 화면 시험은 바꾼 부분만 돌린다: `HERMIT_SMOKE_ONLY=접두어,...`와 `node test/ui-smoke.cjs`. 핵심 목록은 `HERMIT_SMOKE_ONLY=core`(CI와 같음)다. 전체(20분 넘음)는 먼저 묻는다.
- 성능은 `npm run perf`와 `npm run perf:regression`으로 잰다. 다른 Electron 시험과 동시에 돌리지 않는다.
- 개발 실행은 `AGENT_WORKBENCH_PROFILE`에 임시 폴더를 준다. 사용자의 실제 프로필로 시험하지 않는다.

## Git

- `main`에 바로 커밋하지 않는다. 병합·릴리스·푸시는 사용자가 말할 때만 한다. 강제 푸시와 이력을 지우는 명령을 쓰지 않는다.
- 커밋은 한 가지 일만 담고, 제목은 한국어로 무엇이 달라지는지 쓴다. 작성자 주소는 GitHub noreply 주소만 쓴다(저장소가 공개다).
- 사용자의 미커밋 변경과 추적하지 않는 파일을 건드리지 않는다. 비밀 값, 개인 경로, 대화 원문을 커밋하지 않는다.

## 끝났다고 말하는 기준

- **구현 완료**(코드와 시험을 썼다)와 **검증 완료**(빌드·린트·타입·시험을 돌렸고 화면이 있으면 눈으로 봤다)를 나눠 적는다. 돌리지 않은 검사는 "미실행"이라고 쓴다.
- 긴 작업은 `docs/design/hermit-redesign-progress.md`에 단계, 바꾼 파일, 시험 결과, 남은 문제, 다음 일을 적으며 진행한다. 맥락이 끊기면 이 파일과 `git log`를 읽고 이어 간다.
