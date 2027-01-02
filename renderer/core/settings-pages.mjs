// 설정 나누기(설계 G-12). 탭 일곱의 카드를 작은 화면으로 나눠 보인다. 카드가 있는 자리와 저장값은 그대로다.
// scope는 꾸미기가 어디까지 바꾸는지다. 화면 머리글에 따로 적는다.
// 카드에는 data-settings-page를 단다. 달지 않은 카드는 그 탭의 첫 화면(home)에 나온다.
export const settingsPages = [
  { id: 'look', group: '화면', label: '테마와 색', tab: 'appearance', home: true, hint: '앱 테마, 강조색, 터미널 색상표. 바꾸면 열린 터미널에도 바로 반영됩니다.', scope: 'Hermit 창과 그 안의 모든 터미널. CLI가 직접 칠하는 색은 ‘CLI 테마’에서 바꿉니다.' },
  { id: 'layout', group: '화면', label: '화면 구성', tab: 'appearance', hint: '여백·투명도 같은 꾸미기, 테마 주고받기, 직접 쓴 CSS.' },
  { id: 'statusbar', group: '화면', label: '상태바', tab: 'shortcuts', hint: '아래 줄에 보일 것과 순서를 고릅니다.' },
  { id: 'font', group: '터미널', label: '글꼴', tab: 'terminal', home: true, hint: '바꾸면 열린 모든 터미널에 바로 반영됩니다.' },
  { id: 'input', group: '터미널', label: '커서와 마우스', tab: 'terminal', hint: '커서, 화면, 복사·붙여넣기와 마우스.' },
  { id: 'shells', group: '터미널', label: '셸과 프로필', tab: 'profiles', home: true, hint: '+ 단추와 Ctrl+T는 기본 프로필을 엽니다.' },
  { id: 'rules', group: '에이전트', label: '지침과 규칙', tab: 'instructions', home: true, hint: 'CLI가 읽는 지침 파일입니다.' },
  { id: 'models', group: '에이전트', label: '모델과 권한', tab: 'instructions', hint: '새 작업에 쓸 모델과 권한입니다. 실행 중인 작업의 권한은 그대로입니다.' },
  { id: 'tools', group: '에이전트', label: 'MCP와 CLI', tab: 'instructions', hint: 'MCP 서버와 설치된 CLI의 상태.' },
  { id: 'loaded', group: '에이전트', label: '실리는 글과 훅', tab: 'instructions', hint: '이 폴더에서 에이전트를 띄우면 늘 실리는 글의 크기와, 걸려 있는 훅입니다. 읽기만 합니다.' },
  { id: 'cli-status', group: '에이전트', label: 'CLI 상태줄', tab: 'appearance', hint: 'CLI 입력창 아래 줄을 미리 보고 적용합니다. Hermit 사용량 바는 별도입니다.' },
  { id: 'cli-theme', group: '에이전트', label: 'CLI 테마', tab: 'appearance', hint: 'CLI가 화면에 직접 칠하는 색입니다.', scope: '고른 CLI 하나의 테마 파일. CLI에서 그 테마를 고르면 Hermit 밖에서 연 CLI에도 보입니다. ANSI 매핑만 Hermit 안에서 적용됩니다.' },
  { id: 'cli-tui', group: '에이전트', label: 'Hermit TUI', tab: 'appearance', hint: '대화 패널 메뉴 → 채팅 표시 → TUI에서 켭니다.', scope: '고른 에이전트의 대화를 TUI로 볼 때만. GUI 대화와 CLI 터미널은 그대로입니다.' },
  { id: 'work', group: '작업', label: '목록과 기록', tab: 'workspace', home: true, hint: '목록에서 보일 항목과 요청 본문을 보관할 범위를 각각 고릅니다.' },
  { id: 'connect', group: '작업', label: '연결', tab: 'workspace', hint: '외부 PowerShell, 웹 채팅, 원격 실행기, Git 계정.' },
  { id: 'notify', group: '작업', label: '알림과 업데이트', tab: 'notifications', home: true, hint: '알림 조건과 설치 버전, 업데이트 확인 결과를 봅니다.' },
  { id: 'service', group: '작업', label: '진단과 실행 서비스', tab: 'workspace', hint: '진단을 복사하기 전에 내용을 확인하세요. 실행 서비스의 등록과 연결 상태를 따로 봅니다.' },
  { id: 'keys', group: '단축키', label: '앱 단축키', tab: 'shortcuts', home: true, hint: '칸을 누르고 새 키를 누르면 바뀝니다. Backspace는 끄기, Esc는 취소.' },
  { id: 'keys-terminal', group: '단축키', label: '터미널 안의 키', tab: 'shortcuts', hint: '터미널에 포커스가 있을 때 쓰는 키입니다.' }
];
export const pageById = id => settingsPages.find(page => page.id === id) ?? null;
export const homeOf = tab => settingsPages.find(page => page.tab === tab && page.home) ?? null;
/** 카드가 나올 화면. 모르는 이름이 달려 있어도 숨지 않게 그 탭의 첫 화면으로 보낸다. */
export const pageOf = (tab, name) => (pageById(name)?.tab === tab ? pageById(name) : homeOf(tab));
export const pageGroups = () => [...new Set(settingsPages.map(page => page.group))].map(group => ({ group, pages: settingsPages.filter(page => page.group === group) }));
