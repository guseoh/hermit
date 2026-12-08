# 에이전트 공통 동작 표(E2) CLI 실측 체크리스트

CLI 버전이 바뀌어 진단 화면에 **"동작 표 확인 필요"**가 표시되면 아래 절차를 실제 설치된 CLI에서 확인한 뒤 `agents.js`의 `actions.<동작>.verified`(`{ date, cliVersion }`)를 갱신한다.

**원칙**: `verified`가 없는 `slash`와 `key` 방법은 Hermit이 실행하지 않는다(`next-start` 또는 비활성으로 대체).

## Claude Code (`claude`)

- [ ] `claude --version` 확인
- [ ] **모델 변경 (`slash /model {id}`)**: 유휴 상태에서 `/model sonnet` 입력 시 `"Set model to …"` 출력 및 세션 JSONL 기록 갱신 확인
- [ ] **추론 수준 (`restart-resume --effort {v}`)**: `claude --resume <uuid> --effort xhigh`로 대화 복원 및 추론 적용 확인
- [ ] **권한 모드 (`restart-resume --permission-mode {v}`)**: `claude --resume <uuid> --permission-mode plan` 실행 확인
- [ ] **중단 (`key Esc`)**: 응답 생성 중 `Esc` 전송 시 생성 중단 확인
- [ ] **대화 압축 (`slash /compact`)**: 유휴 프롬프트에서 `/compact` 정상 동작 확인
- [ ] **새 대화 (`slash /clear`)**: 유휴 프롬프트에서 `/clear` 정상 동작 확인
- [ ] **사용량 보기 (`ui session-popover`)**: Hermit 세션 팝오버 사용(CLI `/usage` 전송 금지)

## Codex (`codex`)

- [ ] `codex --version` 확인
- [ ] **모델 변경 (`restart-resume -m {id}`)**: `codex resume <uuid> -m gpt-5.4`로 대화 복원 및 세션 JSONL 모델 확인
- [ ] **추론 수준 (`restart-resume -c model_reasoning_effort={v}`)**: `codex resume <uuid> -c model_reasoning_effort=high` 확인
- [ ] **권한 모드 (`restart-resume --sandbox {v}`)**: `codex resume <uuid> --sandbox workspace-write` 확인
- [ ] **중단 (`key Esc`)**: 응답 생성 중 `Esc` 전송 시 생성 중단 확인
- [ ] **대화 압축 (`none` — 미확인)**: Codex CLI에 비대화형 압축 슬래시 명령이 생기면 실측 후 갱신
- [ ] **새 대화 (`slash /new` — 실측 필요)**: `verified: null` 상태. 유휴 프롬프트에서 `/new`가 대화형 확인 없이 즉시 새 대화를 여는지 실측 후 `verified` 채우기

## Antigravity (`agy`)

- [ ] `agy --version` 확인
- [ ] **모델·추론·권한 (`next-start` — 미확인)**: 실행 중 변경·재개 미지원, `verified: null` 유지
- [ ] **중단·대화 압축·새 대화 (`none` — 미확인)**: 실측 확인 전까지 실행 금지(`verified: null`)
- [ ] **재개 (`none` → 인계 E5)**: 대화 재개 미지원 확인
