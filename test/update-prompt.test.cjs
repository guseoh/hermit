// 종료 시 업데이트 안내(main/update-prompt.cjs): 언제 묻는지, 어떤 선택지를 주는지.
const test = require('node:test');
const assert = require('node:assert/strict');
const { askOnQuit, quitDialog, choiceAt } = require('../main/update-prompt.cjs');

test('받아 둔 업데이트가 있고 아직 정하지 않았을 때만 종료를 묻는다', () => {
  assert.equal(askOnQuit({ pending: '0.1.9', available: true }), true);
  assert.equal(askOnQuit({ pending: '', available: true }), false, '받은 업데이트 없음');
  assert.equal(askOnQuit({ pending: '0.1.9', available: false }), false, 'updater 없음(개발 실행)');
  assert.equal(askOnQuit({ pending: '0.1.9', available: true, decided: true }), false, '이미 고름·지금 설치 중');
  assert.equal(askOnQuit({ pending: '0.1.9', available: true, systemEnding: true }), false, 'Windows 종료 중에는 막지 않는다');
  assert.equal(askOnQuit(), false);
});

test('종료 안내는 다시 시작을 기본으로, 창이 있을 때만 취소를 준다', () => {
  const dialog = quitDialog('0.1.9');
  assert.match(dialog.options.message, /v0\.1\.9/);
  assert.deepEqual(dialog.choices, ['restart', 'install', 'cancel']);
  assert.equal(dialog.options.buttons.length, 3);
  assert.equal(dialog.options.defaultId, 0);
  assert.equal(choiceAt(dialog, dialog.options.cancelId), 'cancel');
  assert.equal(choiceAt(dialog, 0), 'restart');
  assert.equal(choiceAt(dialog, 1), 'install');
  assert.equal(choiceAt(dialog, 9), 'cancel', '알 수 없는 응답은 취소로');

  const closed = quitDialog('', false);
  assert.deepEqual(closed.choices, ['restart', 'install']);
  assert.match(closed.options.message, /새 버전/);
  assert.equal(choiceAt(closed, closed.options.cancelId), 'install', '창이 없으면 Esc는 그냥 설치하고 종료');
  assert.equal(choiceAt(closed, 7), 'install');
});

const {
  hermitIdleSeconds, shouldIdleInstall, activeTurnRuns, shouldCheck, IDLE_INSTALL_SECONDS, CHECK_INTERVAL_MS, CHECK_MIN_GAP_MS,
  normalizeReleaseNotes, previewReleaseNotes, shouldShowWhatsNew, formatCheckError, MAX_NOTES_LENGTH
} = require('../main/update-prompt.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readUpdateNotes, writeUpdateNotes, markUpdateNotesSeen } = require('../main/update-notes-store.cjs');

test('Hermit 유휴 시간: 포커스가 있으면 PC 유휴, 없으면 마지막 사용부터', () => {
  const now = 1_000_000_000;
  assert.equal(hermitIdleSeconds({ focused: true, systemIdle: 30, lastUsedAt: now - 3_600_000, now }), 30);
  assert.equal(hermitIdleSeconds({ focused: false, systemIdle: 0, lastUsedAt: now - 700_000, now }), 700, '다른 앱을 쓰는 중이어도 Hermit 기준으로 센다');
  assert.equal(hermitIdleSeconds({ focused: false, lastUsedAt: now + 5000, now }), 0, '시계가 거꾸로 가도 음수가 아니다');
  assert.equal(hermitIdleSeconds({ focused: true, systemIdle: 'x' }), 0, '잘못된 값은 0');
});

test('유휴 자동 설치는 받은 버전이 있고 작업·대기가 없고 10분 지났을 때만', () => {
  const base = { pending: '0.1.16', idleSeconds: IDLE_INSTALL_SECONDS };
  assert.equal(shouldIdleInstall(base), true);
  assert.equal(shouldIdleInstall({ ...base, idleSeconds: IDLE_INSTALL_SECONDS - 1 }), false);
  assert.equal(shouldIdleInstall({ ...base, working: 1 }), false, '에이전트 작업 중');
  assert.equal(shouldIdleInstall({ ...base, waiting: 2 }), false, '승인·입력 대기');
  assert.equal(shouldIdleInstall({ ...base, busy: 1 }), false, '셸 명령·CLI 실행·진행 중인 파이프라인');
  assert.equal(shouldIdleInstall({ ...base, enabled: false }), false, '자동 업데이트 꺼짐');
  assert.equal(shouldIdleInstall({ ...base, pending: '' }), false);
  assert.equal(shouldIdleInstall(), false);
});

test('main 실행 기록: Hermit 터미널에서 턴이 돌거나 기다리는 실행만 센다', () => {
  const runs = [
    { paneId: 'p1', source: 'pty', status: 'working' },
    { paneId: 'p2', source: 'hook', status: 'waiting' },
    { paneId: 'p3', source: 'pty', status: 'done' },
    { paneId: 'p4', source: 'pty', status: 'ended' },
    { paneId: null, source: 'pty', status: 'working' },
    { paneId: 'x', source: 'shell', status: 'working' }
  ];
  assert.equal(activeTurnRuns(runs), 2, '완료·끝남, 터미널 없는 실행, 앱 밖 셸 실행은 빼고 센다');
  assert.equal(activeTurnRuns([]), 0);
  assert.equal(activeTurnRuns(null), 0);
  assert.equal(activeTurnRuns([null, {}]), 0);
});

test('업데이트 확인: 처음엔 항상, 그 뒤로는 15분 간격 이상, 수동 확인은 15분 제한 우회', () => {
  const now = 50_000_000;
  assert.equal(shouldCheck({ lastCheckAt: 0, now }), true);
  assert.equal(shouldCheck({ lastCheckAt: now - CHECK_INTERVAL_MS, now }), true);
  assert.equal(shouldCheck({ lastCheckAt: now - 60_000, now }), false, '포커스를 자주 바꿔도 몰아서 묻지 않는다');
  assert.equal(shouldCheck({ lastCheckAt: now - 60_000, now, manual: true }), true, '수동 확인은 15분 제한을 우회한다');
  assert.equal(shouldCheck({ lastCheckAt: now - CHECK_MIN_GAP_MS, now }), true);
  assert.ok(CHECK_INTERVAL_MS <= 60 * 60 * 1000 && CHECK_MIN_GAP_MS < CHECK_INTERVAL_MS);
});

test('releaseNotes 정규화: HTML 태그·스크립트·주석 제거 및 배열 형태 처리', () => {
  const html = '<!-- hermit-since: 2026-12-01T00:00:00Z --><script>alert(1)</script><style>body{color:red}</style>'
    + '<h2>Hermit 0.2.0</h2><ul><li>설정 &amp; 업데이트 화면 추가</li><li>&lt;안전한&gt; 텍스트 표시</li></ul><p>감사합니다.<br/>끝</p>';
  const normalized = normalizeReleaseNotes(html);
  assert.equal(normalized.includes('<script>'), false);
  assert.equal(normalized.includes('alert(1)'), false);
  assert.equal(normalized.includes('hermit-since'), false);
  assert.equal(normalized.includes('<li>'), false);
  assert.match(normalized, /Hermit 0\.2\.0/);
  assert.match(normalized, /- 설정 & 업데이트 화면 추가/);
  assert.match(normalized, /- <안전한> 텍스트 표시/);
  assert.match(normalized, /감사합니다\.\n끝/);

  const singleArr = normalizeReleaseNotes([{ version: '0.2.0', note: '<p>단일 <b>항목</b></p>' }]);
  assert.equal(singleArr, '단일 항목');

  const multiArr = normalizeReleaseNotes([
    { version: '0.2.1', note: '<p>둘째 변경</p>' },
    { version: 'v0.2.0', note: '<ul><li>첫째 변경</li></ul>' }
  ]);
  assert.equal(multiArr, 'v0.2.1\n둘째 변경\n\nv0.2.0\n- 첫째 변경');

  assert.equal(normalizeReleaseNotes(null), '');
  assert.equal(normalizeReleaseNotes([]), '');
});

test('releaseNotes 길이 제한과 미리보기 접기 판단', () => {
  const longText = '가'.repeat(MAX_NOTES_LENGTH + 500);
  const capped = normalizeReleaseNotes(longText);
  assert.equal(capped.length, MAX_NOTES_LENGTH);
  assert.equal(capped.endsWith('…'), true);

  const customCapped = normalizeReleaseNotes('a'.repeat(100), { maxLength: 20 });
  assert.equal(customCapped.length, 20);
  assert.equal(customCapped.endsWith('…'), true);

  const shortPreview = previewReleaseNotes('한 줄\n두 줄');
  assert.deepEqual(shortPreview, { preview: '한 줄\n두 줄', truncated: false });

  const longPreview = previewReleaseNotes(['1줄', '2줄', '3줄', '4줄', '5줄', '6줄'].join('\n'));
  assert.equal(longPreview.truncated, true);
  assert.equal(longPreview.preview.endsWith('…'), true);
  assert.equal(longPreview.preview.split('\n').length, 4);
});

test('업데이트 뒤 첫 실행 1회 표시 판단과 update-notes.json 저장·읽기', () => {
  assert.equal(shouldShowWhatsNew({ currentVersion: '0.2.0', record: { version: '0.2.0', notes: '패치 내용', shown: false } }), true);
  assert.equal(shouldShowWhatsNew({ currentVersion: '0.2.0', record: { version: '0.2.0', notes: '패치 내용', shown: true } }), false, '이미 본 버전은 다시 보이지 않는다');
  assert.equal(shouldShowWhatsNew({ currentVersion: '0.2.0', record: { version: '0.1.9', notes: '이전 내용', shown: false } }), false, '버전이 다르면 보이지 않는다');
  assert.equal(shouldShowWhatsNew({ currentVersion: '0.2.0', record: { version: '0.2.0', notes: '   ', shown: false } }), false, '내용이 비면 보이지 않는다');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-update-notes-'));
  const file = path.join(dir, 'update-notes.json');
  writeUpdateNotes(file, { version: 'v0.2.0', notes: '<p>새 기능</p>', shown: false });
  const saved = readUpdateNotes(file);
  assert.deepEqual(saved, { version: '0.2.0', notes: '새 기능', shown: false });
  assert.equal(shouldShowWhatsNew({ currentVersion: '0.2.0', record: saved }), true);

  markUpdateNotesSeen(file, '0.2.0');
  const afterSeen = readUpdateNotes(file);
  assert.deepEqual(afterSeen, { version: '0.2.0', notes: '새 기능', shown: true });
  assert.equal(shouldShowWhatsNew({ currentVersion: '0.2.0', record: afterSeen }), false);

  assert.match(formatCheckError(new Error('net::ERR_INTERNET_DISCONNECTED\nstack')), /^확인 실패: net::ERR_INTERNET_DISCONNECTED$/);
  fs.rmSync(dir, { recursive: true, force: true });
});
