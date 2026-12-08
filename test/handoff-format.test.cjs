const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function loadHandoffFormat() {
  return import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'agents', 'handoff-format.mjs')).href);
}

test('E5: 세션 기준점이 있으면 untracked 문서가 많아도 기준점 이후 변경 파일만 출력한다', async () => {
  const { formatHandoffV2 } = await loadHandoffFormat();
  const untrackedNoise = Array.from({ length: 20 }, (_, i) => ({ name: `docs/design/doc-${i}.md` }));

  const withBaseline = formatHandoffV2({
    taskName: 'E5 구현',
    fromProvider: 'claude',
    fromModel: 'Opus 5.5',
    toProvider: 'codex',
    cwd: 'C:\\repo\\hermit',
    branch: 'feat/hermit-upgrade',
    baseline: {
      sha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
      files: ['renderer/agents/handoff-format.mjs', 'workspace.js']
    },
    gitSnapshot: {
      branch: 'feat/hermit-upgrade',
      files: [...untrackedNoise, { name: 'renderer/agents/handoff-format.mjs' }]
    }
  });

  assert.match(withBaseline, /^\[Hermit 인계\] E5 구현 · Claude \(Opus 5\.5\) → Codex/);
  assert.match(withBaseline, /## 바꾼 파일 \(기준: a1b2c3d\)/);
  assert.match(withBaseline, /- renderer\/agents\/handoff-format\.mjs/);
  assert.match(withBaseline, /- workspace\.js/);
  assert.doesNotMatch(withBaseline, /docs\/design\/doc-0\.md/);
  assert.doesNotMatch(withBaseline, /다른 작업의 변경이 섞일 수 있음/);

  // 기준점이 없으면 폴더 전체 + 섞일 수 있음 안내 + 최대 30개 상한
  const manyFiles = Array.from({ length: 35 }, (_, i) => ({ name: `src/file-${i}.js` }));
  const withoutBaseline = formatHandoffV2({
    taskName: '전체 비교',
    fromProvider: 'claude',
    toProvider: 'codex',
    cwd: 'C:\\repo\\hermit',
    gitSnapshot: { branch: 'main', files: manyFiles }
  });
  assert.match(withoutBaseline, /## 바꾼 파일 \(기준: 폴더 전체\)/);
  assert.match(withoutBaseline, /다른 작업의 변경이 섞일 수 있음/);
  assert.match(withoutBaseline, /외 5개/);
  assert.doesNotMatch(withoutBaseline, /src\/file-34\.js/);
});

test('E5: /usage, /model, "ㅇㅇ", "진행" 등 관리 명령과 짧은 응답은 목표에 들어가지 않는다', async () => {
  const { formatHandoffV2, isShortReply, isNoiseGoalMessage } = await loadHandoffFormat();
  assert.equal(isShortReply('ㅇㅇ'), true);
  assert.equal(isShortReply('진행'), true);
  assert.equal(isShortReply('ok!'), true);
  assert.equal(isNoiseGoalMessage('/usage'), true);
  assert.equal(isNoiseGoalMessage('/model'), true);
  assert.equal(isNoiseGoalMessage('/usage 팝오버 스크롤 고쳐줘'), false);

  const text = formatHandoffV2({
    taskName: '필터 시험',
    fromProvider: 'claude',
    toProvider: 'codex',
    cwd: 'C:\\repo',
    context: {
      initialGoal: '/usage',
      recentUserMessages: ['/model', 'ㅇㅇ', '진행', '로그인 타임아웃 버그를 수정해 주세요', '네']
    }
  });
  assert.match(text, /## 목표\n로그인 타임아웃 버그를 수정해 주세요/);
  assert.doesNotMatch(text, /## 목표[\s\S]*?(?:\/usage|\/model|\bㅇㅇ\b|\b진행\b)/);
});

test('E5: 기본 출력은 6,000자를 넘지 않으며 초과 시 참고 → 지금까지 한 일 순으로 줄인다', async () => {
  const { formatHandoffV2, DEFAULT_MAX_CHARS, estimateTokens, formatLengthBadge } = await loadHandoffFormat();
  const longTerminal = Array.from({ length: 200 }, (_, i) => `log-line-${i}: ${'x'.repeat(40)}`).join('\n');
  const longNote = '노트내용 '.repeat(600);
  const longSummary = '진행요약 '.repeat(400);
  const longGoal = Array.from({ length: 12 }, (_, i) => `요청 줄 ${i + 1}: 세부 요구사항을 설명합니다.`).join('\n');

  const text = formatHandoffV2({
    taskName: '예산 시험',
    fromProvider: 'claude',
    toProvider: 'codex',
    cwd: 'C:\\repo',
    context: {
      initialGoal: longGoal,
      lastAssistantSummary: longSummary,
      git: {
        branch: 'main',
        commits: Array.from({ length: 10 }, (_, i) => `abc000${i} commit ${i}`)
      }
    },
    planner: '플래너 '.repeat(400),
    notes: [
      { name: '노트1', text: longNote },
      { name: '노트2', text: longNote }
    ],
    recentTerminal: longTerminal
  });

  assert.ok(text.length <= DEFAULT_MAX_CHARS, `길이 ${text.length} <= ${DEFAULT_MAX_CHARS}`);
  assert.match(text, /## 목표/);
  assert.match(text, /## 지금까지 한 일/);

  // 빡빡한 예산(900자): 참고가 먼저 빠지고, 그다음 지금까지 한 일이 줄어든다.
  const tight = formatHandoffV2({
    taskName: '빡빡한 예산',
    fromProvider: 'claude',
    toProvider: 'codex',
    cwd: 'C:\\repo',
    context: {
      initialGoal: '인증 리팩터링',
      lastAssistantSummary: '진행내역-'.repeat(150)
    },
    notes: [{ name: '참고노트', text: '참고내용-'.repeat(100) }],
    recentTerminal: '터미널출력-'.repeat(100),
    maxChars: 700
  });
  assert.ok(tight.length <= 700, `tight 길이 ${tight.length} <= 700`);
  assert.doesNotMatch(tight, /## 참고/);
  assert.match(tight, /## 목표\n인증 리팩터링/);
  assert.ok(estimateTokens(tight) > 0);
  assert.match(formatLengthBadge(tight), /^예상 길이 [\d,]+자 \(≈ [\d,]+ 토큰\)$/);
});

test('E5 (T-D12): 수동·채팅 인계에는 끝낼 때 요청이 없고, DAG·파이프라인 인계에는 포함된다', async () => {
  const { formatHandoffV2 } = await loadHandoffFormat();
  const base = {
    taskName: '계약 확인',
    fromProvider: 'claude',
    toProvider: 'codex',
    cwd: 'C:\\repo',
    context: {
      initialGoal: '테스트 보강',
      lastAssistantSummary: '구현 완료했습니다.\n\n### 남은 일\n- 단위 시험 추가\n- 문서 갱신\n### 주의\n인코딩 유지'
    },
    verification: { skippedReason: 'no-profile' }
  };

  const manual = formatHandoffV2({ ...base, reason: 'manual' });
  const chat = formatHandoffV2({ ...base, reason: 'chat', chatExcerpt: 'User: 테스트 보강\nAssistant: 구현 완료' });
  const dag = formatHandoffV2({ ...base, reason: 'dag' });
  const pipeline = formatHandoffV2({ ...base, reason: 'pipeline' });

  assert.doesNotMatch(manual, /## 끝낼 때/);
  assert.doesNotMatch(chat, /## 끝낼 때/);
  assert.match(dag, /## 끝낼 때/);
  assert.match(pipeline, /## 끝낼 때/);

  // 체크리스트, 검증 건너뜀, 주의, 마무리 문구 확인
  assert.match(manual, /## 검증\n건너뜀\(프로필 없음\)/);
  assert.match(manual, /## 남은 일\n- \[ \] 단위 시험 추가\n- \[ \] 문서 갱신/);
  assert.match(manual, /## 주의\n인코딩 유지/);
  assert.match(manual, /먼저 '남은 일'의 첫 항목부터 진행하세요/);
  assert.match(chat, /### 최근 대화 발췌/);
});
