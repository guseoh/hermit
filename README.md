<div align="center">

<img src="assets/hermit-256.png" alt="Hermit 로고" width="88" height="88" />

# Hermit

**Git worktree 단위로 AI 에이전트와 Windows 터미널을 오케스트레이션하는 데스크톱 워크벤치**

소라게(*hermit crab*)가 껍데기(*shell*)를 바꿔 가며 살듯,<br />
작업마다 격리된 worktree와 셸을 오가며 **Claude Code · Codex · Antigravity**에 일을 맡기고, 코드 변경을 한곳에서 검토하세요.

<p>
  <a href="https://github.com/guseoh/hermit-releases/releases/latest">
    <img src="https://img.shields.io/github/v/release/guseoh/hermit-releases?label=release&style=flat-square&color=3f3f46" alt="Latest Release" />
  </a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-18181b?style=flat-square" alt="Platform Windows x64" />
  <img src="https://img.shields.io/badge/shell-PowerShell%205.1%20%7C%207%20%7C%20WSL%20%7C%20Bash-18181b?style=flat-square" alt="Supported Shells" />
  <img src="https://img.shields.io/badge/agents-Claude%20Code%20%7C%20Codex%20%7C%20agy-18181b?style=flat-square" alt="Supported Agents" />
  <img src="https://img.shields.io/badge/Electron-45-27272a?style=flat-square&logo=electron&logoColor=fafafa" alt="Electron 45" />
</p>

<p>
  <a href="#주요-기능">주요 기능</a> ·
  <a href="#시작하기">시작하기</a> ·
  <a href="#cli--mcp-연동">CLI &amp; MCP</a> ·
  <a href="#단축키">단축키</a> ·
  <a href="#아키텍처">아키텍처</a> ·
  <a href="#개발-및-빌드">개발 · 빌드</a>
</p>

<sub>예전 이름: Agent Workbench</sub>

</div>

<br />

![Hermit 워크스페이스 — 프로젝트·셸 목록, 나란히 분할한 PowerShell 터미널, 오른쪽 Git 변경 검토 패널](docs/images/workspace.png)

| 변경 Diff 검토 | 명령 팔레트 (`Ctrl+Shift+P`) |
| :---: | :---: |
| ![변경 파일을 연 한 줄 diff 탭](docs/images/diff.png) | ![명령 팔레트](docs/images/palette.png) |

<p align="center"><sub>화면은 v0.1.99(2026-12-21)에서 찍었고, 그 뒤 일부가 달라졌습니다.</sub></p>

---

## 왜 Hermit인가?

여러 AI 코딩 에이전트를 동시에 돌릴 때 생기는 **터미널 파편화**, **브랜치 충돌**, **승인 대기 누락**, **검토 컨텍스트 손실**을 하나의 Windows 네이티브 워크플로우로 정리합니다.

| 단계 | 기존 방식 | Hermit |
| --- | --- | --- |
| **격리 실행** | 여러 창을 열어 같은 폴더를 수정하다 충돌 | 프로젝트·작업별 **Git worktree**와 전용 셸/세션 관리 |
| **상태 파악** | 창을 일일이 눌러 승인 대기·실패 확인 | 사이드바 배지, 상태선, `Ctrl+Shift+J`로 **대기·실패 터미널 즉시 이동** |
| **코드 검토** | 터미널과 Git GUI·에디터를 왕복 | 우측 패널에서 **스테이징·작업 트리·새 파일 diff** 확인 후 변경 줄을 대화에 첨부 |
| **자동화·연동** | 셸 출력 긁기·수동 복사/붙여넣기 | 구조화된 **`hermit` CLI** 및 **stdio MCP 서버**로 실행 제어·감사 기록 |

---

## 주요 기능

### 🤖 멀티 에이전트 워크스페이스 & 채팅

- **앱 안의 채팅**: Claude 채팅은 설치·로그인된 공식 Windows Claude Code 실행 파일로, Codex 채팅은 `codex exec`로 돕니다. 설정의 **일하는 중에 묻는 채팅(실험)**을 켜면 Codex와 Antigravity는 ACP(Agent Client Protocol)로 연결되어 승인과 질문에 대화 안에서 답합니다. 이때 Codex에는 일하는 중에도 글을 끼워 넣을 수 있습니다.
- **Antigravity (`agy`) 지원**: `agy` CLI를 터미널로 나란히 실행해 상태를 함께 추적하고, 훅이 알려 준 대화 번호로 같은 대화를 이어 엽니다. 이 설정을 켜지 않은 agy 채팅은 읽기 전용입니다.
- **세션 복원 및 승인 흐름**: 프로젝트·작업 이름·작업 폴더를 로컬에 저장합니다. Codex는 저장된 대화를 다시 연결해 최근 30턴을 불러오고, Claude 채팅은 최근 100개를 로컬에 저장한 뒤 같은 세션을 재개하며 도구 승인·거절을 채팅 안에서 처리할 수 있습니다.
- **오케스트레이션 & 파이프라인**: 갈라지고 합쳐지는 작업 흐름(DAG)을 단계마다 따로 둔 worktree에서 동시에 실행하고, 검사한 뒤 하나로 합칩니다. 둘 다 일시정지하고 이어 갈 수 있고, 작업 흐름에서는 도는 단계 하나만 멈추거나 그 단계만 다른 에이전트로 다시 돌릴 수 있습니다.
- **근거가 있는 완료**: 에이전트의 완료 보고, 검사 결과, 리뷰, 병합 가능 여부를 따로 보입니다. 검사한 뒤 코드가 바뀌면 `재검증 필요`로 돌리고, 확인하지 못한 값은 통과로 치지 않습니다.
- **작업 묶기 · 같은 파일 경고**: 구현·리뷰·셸 세션을 한 작업으로 묶어 보고, 두 세션이 10분 안에 같은 파일을 고치면 알립니다.
- **지침과 참고 자료**: 프로젝트 지침이 에이전트에게 전달됐는지 보이고, 받아 둔 위키 폴더에서 요청에 맞는 문서를 골라 경로를 함께 보냅니다(네트워크 접속 없음).
- **웹 미리보기와 인용**: 로컬 개발 서버를 탭에 띄우고, 고른 요소와 페이지의 오류를 초안에 넣습니다. 답·계획·Markdown 문서에서 고른 글은 출처와 함께 인용합니다. 보내는 것은 늘 직접 합니다.
- **대화 읽기**: 채팅에서 `Ctrl+F`로 찾습니다. 오른쪽 패널이 닫혀 있고 자리가 넉넉하면 할 일·바뀐 파일·검사·PR을 대화 옆에 작은 카드로 보입니다.
- **에이전트 살펴보기**: Claude 대화가 띄운 하위 에이전트를 실행 탭에서 보고, 늘 실리는 지침·스킬의 크기와 걸린 훅을 설정에서 봅니다. Antigravity 대화는 고른 답까지만 복사해 갈라낼 수 있습니다.
- **선택 기능**: 쉬는 세션 재우기, 한도 회복 알림은 꺼진 채 시작하며 **설정 → 목록과 기록**에서 켭니다. 에이전트는 PowerShell 없이 바로 띄우며, PowerShell 프로필의 환경 변수가 필요하면 **설정 → 터미널**에서 끕니다.
- **실시간 한도·토큰 상태바**: 하단 상태바에서 Codex 한도 사용률 및 리셋 시각, Claude가 제공하는 한도 정보와 최근 요청의 토큰 수를 한눈에 확인합니다.
- **기존 CLI 인증 존중**: 작업 폴더를 열 때 로컬에 이미 설정된 CLI 인증과 권한 정책을 그대로 따릅니다.

### 🖥️ Windows 멀티플렉스 터미널

- **다양한 셸 자동 감지**: **Windows PowerShell 5.1**, **PowerShell 7 (`pwsh`)**, **WSL** 배포판(Docker 내부 배포판 제외), **Git Bash**, **cmd** 중 설치된 프로필을 자동 탐지합니다. Claude 실행 파일은 PATH와 기본 설치 위치를 확인하며, **실행 파일 선택**으로 직접 지정할 수도 있습니다.
- **xterm.js + WebGL 가속**: 부드러운 스크롤, 유니코드 11, 검색, 링크(OSC 8/WebLinks), Sixel/이미지 렌더링을 지원합니다.
- **자유로운 분할과 스크래치 셸**: 상단 터미널 아이콘 또는 <kbd>Ctrl</kbd>+<kbd>`</kbd> 로 하단 도크를 열고, 탭이나 제목을 가장자리로 끌어 분할하거나 방향키·분할선으로 크기를 조절합니다.
- **명령 블록 & 결과 보관**: PowerShell(5.1 / 7) 프롬프트 통합을 통해 명령 경계 이동, 실패 명령 점프, **최근 화면 미리보기·복사**를 지원합니다. 우측 **터미널 결과** 탭은 완료된 명령을 패널마다 최근 50개까지 메모리에 보관하며 복사·TXT 저장을 제공합니다.
- **프로세스 생명주기 관리**: 앱 종료 시 관리 중인 터미널 프로세스를 함께 정리합니다.
- **가벼운 복원**: 앱을 다시 켜면 보이는 셸만 띄우고, 가려진 셸은 처음 볼 때 엽니다.

### 🔍 코드 검토, Git & 내장 뷰어

- **오른쪽 6개 검토 탭**: `실행` · `결과` · `변경` · `파일` · `검색` · `PR` 탭과 개수 배지(0이면 숨김)를 제공합니다.
- **정밀 Diff 검토**: 스테이징된 변경, 작업 트리 변경, 새 파일을 한 줄 / 좌우 보기로 비교하고, diff 줄을 선택해 **대화에 첨부**할 수 있습니다. Git 변경사항은 선택 작업 폴더의 로컬 미커밋 변경 기준이므로 같은 폴더를 공유하는 여러 세션의 변경이 함께 표시됩니다.
- **PR & Worktree 관리**: Git 브랜치 메뉴, 커밋 박스, PR 탭, 작업 전 체크포인트와 worktree 정리를 지원합니다.
- **문서·미디어 내장 보기**:
  - **Markdown 노트**: TipTap 기반 서식(WYSIWYG) 모드와 원본 모드 전환, 플로팅 창 ↔ 메인 탭 최대화
  - **PDF & 이미지 뷰어**: `pdfjs-dist` 기반 문서 검색·쪽 이동, 이미지 확대·축소·맞춤 전환

### 🗂️ 5가지 레이아웃 모드

`Ctrl+Shift+L`로 작업 흐름에 맞는 레이아웃을 즉시 전환합니다.

| 모드 | 설명 |
| --- | --- |
| **Mux** | 분할 터미널 중심의 멀티플렉스 작업 화면 (기본) |
| **Board** | 답할 것, 최근 한 시간, 오늘, 쉬는 작업을 한 줄기로 보는 관제 |
| **Mission** | 상단 상태 요약 바와 그리드 배치로 다중 세션·파이프라인 감시 |
| **Review** | 변경 패널과 diff 탭을 넓게 펼친 코드 검토 집중 모드 |
| **Deck** | 가로 스크롤 카드형 패인 전환 |

### 🎨 라이싱 & 커스터마이징

단색·저소음 디자인 원칙([`docs/STYLEGUIDE.md`](docs/STYLEGUIDE.md))을 기본으로 하면서, 원하는 분위기로 폭넓게 꾸밀 수 있습니다.

- **화면 구성**: 왼쪽 작업 목록, 패널 머리, 오른쪽 실행 기록으로 이루어진 한 화면입니다. 예전 구성으로 되돌리는 설정은 없앴고, 저장된 작업과 설정은 그대로 이어집니다.
- **관제와 기록**: 관제는 칸 위에 겹쳐 열려 터미널 크기를 바꾸지 않고, 기록에서는 지난 요청·답·검사를 종류별로 찾습니다.
- **20종 내장 터미널 스킴**: Hermit 어둡게/밝게, Vesper, Tokyo Night, Catppuccin Mocha/Latte, Rosé Pine/Moon, Kanagawa Wave, Everforest Dark, Nord, Ayu Mirage, Poimandres, Dracula, One Dark, Gruvbox Dark, Solarized Dark/Light, Phosphor Green CRT, Amber CRT
- **9종 룩 프리셋**: 진주 · 그래파이트 · 오션 나이트 · 포레스트 · 선셋 레트로 · 로즈 · 콕핏 TUI · 사이버 CRT · 젠 모노 (진주·그래파이트를 앞에 두고 나머지는 접어 둡니다)
- **축 분리 커스터마이징**: 색 세트(7종), 면 세트(5종), 테두리 스타일(line · box · rounded · glow · tui-frame), 캔버스 텍스처, UI 밀도(컴팩트 · 기본 · 여유), 창 재질(Mica · Acrylic), 상태줄 스킨(pipe · powerline · bracket · capsule), PowerShell 프롬프트 테마, 시작 ASCII 배너
- **정본 글꼴 내장**: `Geist` + `Pretendard Variable` + `D2Coding` + `Symbols Nerd Font`가 앱에 포함되어 있어 별도 설치가 필요 없습니다.
- **Custom CSS (`user.css`)**: 주석·`@import`·외부 `url()`을 제거하고 64KB 상한으로 정화해 안전하게 적용합니다.

### 🔄 자동 업데이트

- 설치본은 공개 릴리스 저장소([`guseoh/hermit-releases`](https://github.com/guseoh/hermit-releases))를 주기적으로 확인해(시작 10초 뒤, 1시간마다, 복귀·절전 해제 시 최대 15분 간격) 새 버전을 백그라운드로 내려받습니다.
- 에이전트가 작업 중이거나 승인 대기 중이지 않고 실행 중인 명령·파이프라인이 없으며 **10분 이상 유휴 상태**일 때 조용히 설치 후 재시작합니다.
- 토스트의 **지금 설치**, 트레이 메뉴의 **업데이트 설치 후 다시 시작**, 또는 앱 종료 시에도 설치할 수 있습니다. 설정에서 자동 업데이트를 끌 수 있으며, `npm start` 개발 실행에서는 확인하지 않습니다.

---

## 시작하기

### 시스템 요구사항

| 항목 | 요구사항 |
| --- | --- |
| **OS** | Windows 10 / 11 (x64) |
| **기본 셸** | Windows PowerShell 5.1 (기본 내장) · PowerShell 7 / WSL / Git Bash (선택) |
| **에이전트 CLI** | 사용하려는 도구가 로컬에 설치·로그인되어 있어야 함 (Claude Code, Codex, `agy`) |
| **소스 실행 시** | Node.js 22+ 및 npm |

### 방법 1: 설치 파일로 설치 (권장)

1. [**최신 릴리스 (`guseoh/hermit-releases`)**](https://github.com/guseoh/hermit-releases/releases/latest)에서 `Hermit-Setup-<버전>.exe`를 내려받아 실행합니다.
   - 사용자 단위 설치라 관리자 권한이 필요 없으며, 설치 경로 변경과 바탕 화면 바로 가기 생성을 지원합니다.
   > [!NOTE]
   > 현재 설치 파일에는 코드 서명이 적용되어 있지 않습니다. 처음 실행할 때 Windows SmartScreen이 "알 수 없는 게시자" 경고를 띄우면 **추가 정보 → 실행**을 눌러 진행하세요. 자동 업데이트는 서명 없이도 동작합니다.
2. 앱이 열리면 **새 작업**에서 에이전트와 폴더(또는 기존 Git worktree)를 선택합니다.
3. 오른쪽 **변경사항** 탭에서 변경 파일을 열고, 필요한 diff 줄을 선택해 **대화에 첨부**합니다.

### 방법 2: 소스에서 실행

```powershell
npm ci
npm start
```

1. **새 작업**에서 에이전트와 프로젝트 폴더 또는 Git worktree를 선택합니다.
2. 상단 터미널 아이콘 또는 <kbd>Ctrl</kbd>+<kbd>`</kbd> 로 하단 터미널을 열고 **+** 버튼에서 셸·에이전트와 배치 위치를 고릅니다.
3. 오른쪽 **변경사항** 탭에서 스테이징·작업 트리·새 파일을 검토하고 바로 대화에 첨부합니다.

---

## CLI & MCP 연동

Hermit은 `ELECTRON_RUN_AS_NODE=1` 모드로 내장 실행되므로 **사용자 PC에 별도 Node.js가 없어도** `hermit` CLI와 stdio MCP 서버를 사용할 수 있습니다. `--json` 옵션을 붙이면 로컬 API 응답을 한 줄 JSON으로 출력합니다.

### 주요 `hermit` CLI 명령

```powershell
# 연결·실행 서비스·제어 설정 진단
hermit doctor

# 실행 목록 조회 / 상세 / 출력 스트림 / 대기 / 입력 / 시작 / 취소
hermit runs
hermit run <ID>
hermit run output <ID> --follow
hermit run wait <ID>
hermit run input <ID> "npm test"
hermit run start claude --cwd C:\path\to\repo
hermit run cancel <ID>

# 사건 구독 · 파이프라인 제어 · 창 포커스
hermit events --kinds pty,chat --output
hermit pipeline approve <ID> --node <노드>
hermit focus <대상> --open

# 권한 제어 · 범위 토큰 · 감사 로그 · 스키마
hermit control show
hermit control set mcp on
hermit token create --name ci-helper --project C:\path\to\repo --allow read,input --expires 1h
hermit token list
hermit audit --last 20 --origin mcp
hermit api schema
```

> **종료 코드**: `0` 성공 · `1` 실패 · `2` 사용법 · `3` 결과 미확인 · `4` 연결 없음 · `5` 거절 · `6` 충돌 · `124` 시간 초과

### MCP 서버 (`hermit mcp`)

stdio(포트 없음, 줄 단위 JSON-RPC 2.0)로 동작하며 Claude Code·Codex 같은 에이전트가 형제 터미널을 구조화된 도구로 다룰 수 있게 합니다. **기본값은 꺼짐**이며, Hermit 설정 또는 `hermit control set mcp on`으로 켤 때만 도구 호출이 허용됩니다.

| MCP 도구 | 설명 |
| --- | --- |
| `hermit_runs` | 터미널·채팅·독립 작업의 실행 목록 조회 |
| `hermit_inspect` | 특정 실행의 상태 및 종료 코드 확인 |
| `hermit_output` | 위치 기반(`after`, `limit`) 실행 출력 읽기 |
| `hermit_wait` | `exit` · `done` · `idle` · `waiting` · `failed` 상태까지 대기 (최대 120초) |
| `hermit_input` | 실행 중인 터미널에 텍스트 전송 (`input`·`agentPanes` 권한 필요, 자기 자신 제외) |
| `hermit_start` | 새 `shell` · `claude` · `codex` · `agy` 터미널 열기 (`start` 권한 필요) |
| `hermit_cancel` | 실행 종료 (자기 자신 제외) |
| `hermit_events` | 최대 30초 동안 시작·상태·종료·출력 사건 수집 |
| `hermit_doctor` | 연결·실행 서비스·제어 설정 진단 |

---

## 단축키

모든 단축키는 `keybindings.js`를 단일 소스로 사용하며, **설정 → 단축키 & 상태바**에서 재지정할 수 있습니다. 한글 IME 조합 중이거나 대화상자가 열려 있을 때는 앱 단축키를 가로채지 않습니다.

### 자주 쓰는 단축키

| 단축키 | 동작 | 문맥 |
| --- | --- | --- |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> / <kbd>F1</kbd> | 명령 팔레트 | 항상 |
| <kbd>Ctrl</kbd>+<kbd>K</kbd> | 작업으로 이동 | 터미널 외 |
| <kbd>Ctrl</kbd>+<kbd>T</kbd> | 새 터미널 탭 | 에이전트 CLI 외 |
| <kbd>Ctrl</kbd>+<kbd>`</kbd> | 스크래치 셸 탭으로 가기·돌아오기 | 항상 |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd> / <kbd>E</kbd> | 오른쪽으로 / 아래로 분할 | 항상 |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>J</kbd> / <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>J</kbd> | 다음 / 이전 실패·입력 대기 터미널 | 항상 |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Y</kbd> | 입력 대기 중인 작업으로 이동 | 항상 |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>M</kbd> | 지금 터미널·노트·diff를 채팅으로 보내기 | 항상 |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> | 레이아웃 모드 전환 | 항상 |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd> / <kbd>B</kbd> | Git 변경사항 탭 / 브랜치 메뉴 | 터미널 외 / 항상 |
| <kbd>Ctrl</kbd>+<kbd>,</kbd> | 설정 허브 열기 | 항상 |

<details>
<summary><b>더 많은 단축키 보기</b> (탭 이동 · 검토 · 스크롤 · 컨텍스트 키)</summary>

<br />

| 단축키 | 동작 | 문맥 |
| --- | --- | --- |
| <kbd>Ctrl</kbd>+<kbd>W</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>W</kbd> | 현재 탭 닫기 (터미널 안에서는 Shift 포함) | 터미널 외 / 항상 |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>T</kbd> | 닫은 탭 다시 열기 | 항상 |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>A</kbd> | 열린 탭 검색 | 항상 |
| <kbd>Ctrl</kbd>+<kbd>Tab</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Tab</kbd> | 최근 탭 순환 (MRU) | 항상 |
| <kbd>Ctrl</kbd>+<kbd>1</kbd>~<kbd>9</kbd> | 1~8번째 탭 / 마지막 탭 | 항상 |
| <kbd>Ctrl</kbd>+<kbd>PageUp</kbd> / <kbd>PageDown</kbd> | 왼쪽 / 오른쪽 탭 (`Shift`로 순서 이동) | 항상 |
| <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>←</kbd> / <kbd>→</kbd> / <kbd>↑</kbd> / <kbd>↓</kbd> | 그 방향의 패널로 이동 | 항상 |
| <kbd>Ctrl</kbd>+<kbd>P</kbd> | 파일 빠른 열기 | 터미널 외 |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> | 작업 폴더 내용 검색 (터미널 안에서는 찾기) | 터미널 외 |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> | 스니펫 팔레트 (`@`로 파일 경로) | 항상 |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Space</kbd> | 스마트 컴포저 열기·닫기 | 항상 |
| <kbd>Alt</kbd>+<kbd>1</kbd> / <kbd>Alt</kbd>+<kbd>2</kbd> | 왼쪽 / 오른쪽 패널 접기·펼치기 | 항상 |
| <kbd>Ctrl</kbd>+<kbd>↑</kbd> / <kbd>↓</kbd> | 이전 / 다음 명령으로 스크롤 (`Shift`로 실패 명령) | 셸 터미널 |
| <kbd>F7</kbd> / <kbd>Shift</kbd>+<kbd>F7</kbd> | diff 탭 다음 / 이전 변경 묶음 | diff 탭 |
| <kbd>Alt</kbd>+<kbd>←</kbd> | 실행 알림·카드로 이동하기 전 자리로 돌아가기 | 이동 직후 |

</details>

---

## 아키텍처

```mermaid
flowchart LR
  subgraph UI["Renderer (Vanilla JS + CSS + xterm.js)"]
    WS["Workspace · Panels · Review"]
    CORE["renderer/core (State · Ricing · Keymap)"]
    VIEWS["renderer/views (Chat · Diff · DAG · PDF)"]
  end

  subgraph MAIN["Electron Main Process"]
    IPC["main.cjs · preload.cjs"]
    RT["execution-runtime · agent-hub"]
    PTY["node-pty · pty-pump · shells"]
    GIT["git-worktrees · changes · PR"]
    API["local-api · control-store · audit"]
  end

  subgraph EXT["Local Tools & External"]
    SH["PowerShell 5.1/7 · WSL · Git Bash · cmd"]
    AG["Claude Code · Codex · agy"]
    CLI["hermit-cli.cjs · mcp-server.cjs"]
  end

  UI <-->|IPC| MAIN
  PTY <--> SH
  RT <--> AG
  CLI <-->|"Local API / stdio JSON-RPC"| API
  API <--> RT
```

### 저장소 구조

```text
.
├── main.cjs, preload.cjs       # Electron 메인 프로세스 및 IPC 브리지
├── main/                       # 실행 런타임, 에이전트 허브, Git/worktree, 원격·MCP·로컬 API
├── renderer/
│   ├── core/                   # 순수 상태·규칙 로직 (DOM 없이 node --test로 검증)
│   ├── views/                  # 채팅, diff, PR, PDF, 설정 허브, 레이아웃 모드 등 화면 모듈
│   └── styles/                 # 토큰·셸·사이드바·라이싱 등 영역별 스타일시트
├── hermit-cli.cjs, hermit.ps1  # 외부 CLI 및 PowerShell 진입점
├── prompt.ps1, agent-hook.ps1  # PowerShell 프롬프트 통합 및 에이전트 훅
├── vendor-src/ → vendor/       # TipTap 리치 에디터 esbuild 번들
├── assets/                     # 앱 아이콘 및 내장 글꼴(Geist, Pretendard, D2Coding, Nerd)
├── test/                       # 단위 시험 및 Electron UI 스모크
├── scripts/                    # 아이콘 빌드, 호출 지도, 릴리스 검증·노트 생성 스크립트
└── docs/                       # 스타일 가이드, 릴리스 문서, 설계·검증 기록
```

---

## 개발 및 빌드

### npm 스크립트

| 명령 | 설명 |
| --- | --- |
| `npm start` | Electron 개발 실행 (`npm ci` 후 사용) |
| `npm test` | `node --test` 기반 단위 시험 실행 (`test/*.test.cjs`) |
| `npm run pack` | 설치 파일 없이 `dist/win-unpacked/`에 풀린 형태로 빌드 |
| `npm run dist` | `dist/Hermit-Setup-<버전>.exe` 설치 파일과 `latest.yml` 생성 |
| `npm run build:vendor` | `vendor-src/rich-editor.mjs`를 `vendor/rich-editor.js`로 번들링 |
| `npm run build:icon` | 앱 아이콘 재생성 |
| `npm run perf` / `perf:regression` | 성능 프로브 및 회귀 점검 |
| `npm run call-map` | 모듈 호출 지도 갱신 |

### CI & 릴리스 파이프라인

- **PR 검증** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)): `windows-latest` / Node 22 환경에서 `npm ci` → `npm test` 자동 실행
- **자동 릴리스** ([`.github/workflows/release.yml`](.github/workflows/release.yml)): `main` 푸시 시 단위 시험 → 핵심 Electron 스모크 → 버전 자동 증가(`0.1.<run_number + 2>`) → NSIS 설치 파일 빌드·검증 → 공개 저장소 `guseoh/hermit-releases` 배포 (`docs/`, `*.md`, `profile/`만 바뀐 푸시는 제외)
- **전체 스모크** ([`.github/workflows/smoke-full.yml`](.github/workflows/smoke-full.yml)): 수동 실행용 전체 시나리오 검증

자세한 패키징·자동 업데이트·코드 서명 절차는 [`docs/release.md`](docs/release.md)를 참고하세요.

---

## 데이터 저장 및 보안

- **로컬 데이터 경로**: 앱 데이터와 상태 파일은 `%APPDATA%\powershell-workbench`에 저장됩니다.
- **권한 기본값**: 외부 제어(`mcp` 포함)는 기본적으로 비활성화되어 있으며, 필요할 때만 설정 또는 `hermit control set`으로 켭니다. 범위 토큰(`HERMIT_TOKEN`)으로 허용 작업·프로젝트·만료 시각을 제한할 수 있고 모든 제어 내역은 `hermit audit`에 기록됩니다.
- **설치 방식**: `node-pty` 출력 워커와 PowerShell 스크립트(`.ps1`) 호환을 위해 `asar: false`로 패키징하며, `npmRebuild: false`로 prebuild 바이너리를 사용합니다.

---

## 문서 및 고지

- UI 디자인 토큰·컴포넌트·UX 규칙: [`docs/STYLEGUIDE.md`](docs/STYLEGUIDE.md)
- 패키징·자동 업데이트·코드 서명 가이드: [`docs/release.md`](docs/release.md)
- 서드파티 라이선스 고지: [`THIRD_PARTY_NOTICES.txt`](THIRD_PARTY_NOTICES.txt) (Orca 디자인 체계 MIT · Lucide icons ISC · Geist / Pretendard SIL OFL 1.1)

<br />

<div align="center">
  <sub>Source: <a href="https://github.com/guseoh/hermit">guseoh/hermit</a> · Public releases via <a href="https://github.com/guseoh/hermit-releases">guseoh/hermit-releases</a></sub>
</div>
