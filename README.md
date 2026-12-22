# Hermit

<img src="assets/hermit-256.png" alt="" width="64">

소라게(hermit crab)가 껍데기(shell)를 바꿔 가며 살듯, 작업마다 worktree를 바꿔 가며 Codex·Claude Code에 일을 맡기는 Windows PowerShell 작업공간이다. (예전 이름: Agent Workbench)

Windows에서 Codex 또는 Claude Code 작업을 시작하고 코드 변경을 나란히 검토하는 Electron 작업공간이다. 하단 터미널에서는 Windows PowerShell 5.1, Codex CLI, 공식 Claude Code CLI를 실행할 수 있다.

![프로젝트·셸 목록, 나란히 분할한 PowerShell 두 개, 오른쪽 변경 패널](docs/images/workspace.png)

| 변경 diff | 명령 팔레트 |
| --- | --- |
| ![변경 파일을 연 한 줄 diff 탭](docs/images/diff.png) | ![명령 팔레트](docs/images/palette.png) |

<sub>화면: v0.1.99, 2026-12-21</sub>

## 실행

1. 프로젝트 폴더에서 npm ci를 실행한다.
2. npm start로 앱을 연다.
3. **새 작업**에서 에이전트와 폴더 또는 기존 Git worktree를 선택한다. Codex는 로컬 App Server를 사용하고 Claude 채팅은 설치·로그인된 공식 Windows Claude Code 실행 파일을 사용한다.
4. 오른쪽 **변경사항**에서 스테이징된 변경, 작업 트리 변경, 새 파일을 열어본다. diff 줄을 선택해 **대화에 첨부**하고 검토 내용을 직접 전송한다.

명령 팔레트(`Ctrl+Shift+P`)의 **지난 대화 보기**나 프로젝트 우클릭 메뉴에서 Claude Code·Codex가 이 PC에 남긴 대화를 찾아 읽고, 그 대화를 원래 폴더에서 이어 열 수 있다. 기록은 읽기만 한다.

프로젝트·작업 이름·작업 폴더는 로컬에 저장한다. Codex에 첫 요청을 보내기 전에도 작업은 다시 열 수 있다. 요청을 시작한 세션은 Codex가 저장한 대화를 다시 연결하며 최근 30턴을 불러온다. Git 변경사항은 선택 작업 폴더의 로컬 미커밋 변경 기준이다. 여러 세션이 같은 폴더를 쓰면 변경 목록에 함께 나타난다.

Claude 채팅은 최근 항목 100개를 로컬에 저장하고 이후 요청에서 같은 Claude Code 세션을 재개한다. Claude Code가 도구 승인을 요청하면 채팅에서 이번 실행을 승인하거나 거절할 수 있다. 하단 상태 바는 Codex 한도 사용률과 리셋 시각, Claude가 제공하는 한도 정보와 최근 요청의 토큰 수를 표시한다.

## 터미널

- 상단 터미널 아이콘으로 하단을 열고 **+**에서 셸, Codex 또는 Claude와 배치 위치를 선택한다. Claude는 PATH와 Windows 기본 설치 위치를 확인한다. 다른 위치에는 **실행 파일 선택**을 사용한다.
- 탭이나 패널 제목을 가장자리로 끌면 분할할 수 있다. 분할선을 끌거나 방향키로 크기를 조절한다.
- 터미널 헤더의 **최근 화면** 아이콘에서 활성 화면을 미리 보고 복사한다.
- 오른쪽 **터미널 결과**에서 완료된 PowerShell 명령을 선택해 복사하거나 TXT로 저장한다. 명령 결과는 패널마다 최근 50개를 메모리에 보관한다.
- 앱 종료 시 관리 중인 터미널 프로세스가 종료된다. 작업 폴더를 열 때 기존 CLI 인증과 권한 정책이 적용된다.
