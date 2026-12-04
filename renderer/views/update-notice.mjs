// 업데이트 안내: 새 버전을 받아 두면 상태 표시줄에 "업데이트 준비됨 · 다시 시작"을 남기고 토스트로 한 번 알린다.
// 누르면 바로 설치하고 새 버전으로 다시 연다(main.cjs installUpdateNow). 누르지 않아도 종료할 때 설치 여부를 묻는다.
// 또한 업데이트 뒤 첫 실행에서 저장된 패치 내역이 있으면 "새 버전에서 바뀐 것"을 한 번만 보여 준다.
let readyVersion = '';
let segment = null;
let whatsNewCard = null;
let whatsNewShownCount = 0;

function restartNow() {
  return api.installUpdate().then(started => {
    if (!started) status('설치할 업데이트가 없습니다. 설치한 앱에서만 업데이트를 받습니다.', 'warn');
  });
}

function ensureSegment() {
  if (segment?.isConnected) return segment;
  const host = document.querySelector('#agent-usage .system-segments');
  if (!host) return null;
  segment = document.createElement('button');
  segment.type = 'button';
  segment.id = 'update-ready-button';
  segment.className = 'update-ready-segment';
  const icon = document.createElement('span');
  icon.className = 'update-ready-icon';
  setPanelIcon(icon, 'download');
  const label = document.createElement('span');
  label.className = 'update-ready-label';
  segment.append(icon, label);
  segment.onclick = () => restartNow().catch(report);
  host.prepend(segment);
  return segment;
}

function showUpdateReady(version, { announce = true } = {}) {
  readyVersion = String(version ?? '');
  const node = ensureSegment();
  if (node) {
    node.querySelector('.update-ready-label').textContent = '업데이트 준비됨 · 다시 시작';
    node.title = (readyVersion ? 'v' + readyVersion + ' ' : '') + '업데이트를 설치하고 Hermit을 다시 엽니다. 누르지 않으면 종료할 때 설치 여부를 묻습니다.';
    node.setAttribute('aria-label', node.title);
  }
  if (announce) {
    toast('업데이트 준비됨' + (readyVersion ? ' · v' + readyVersion : '') + '. 지금 다시 시작하거나, 종료할 때 설치할 수 있습니다.', {
      kind: 'success', timeout: 60000, action: { label: '지금 다시 시작', run: restartNow }
    });
  }
}

function closeWhatsNew() {
  whatsNewCard?.remove();
  whatsNewCard = null;
}

// 업데이트 뒤 첫 실행에서 한 번만 보여 주는 "새 버전에서 바뀐 것" 카드(텍스트 전용, innerHTML 미사용).
function showWhatsNew(whatsNew) {
  const version = String(whatsNew?.version ?? '').trim().replace(/^v/i, '');
  const notes = typeof whatsNew?.notes === 'string' ? whatsNew.notes.trim() : '';
  if (!version || !notes) return false;
  closeWhatsNew();

  const card = document.createElement('aside');
  card.id = 'update-whats-new';
  card.className = 'update-whats-new';
  card.setAttribute('role', 'region');
  card.setAttribute('aria-label', `Hermit v${version} 업데이트 내역`);

  const head = document.createElement('div');
  head.className = 'update-whats-new-head';
  const titleWrap = document.createElement('div');
  titleWrap.className = 'update-whats-new-title';
  const heading = document.createElement('strong');
  heading.textContent = `Hermit v${version}으로 업데이트됨`;
  const sub = document.createElement('small');
  sub.textContent = '새 버전에서 바뀐 것';
  titleWrap.append(heading, sub);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ghost';
  closeBtn.setAttribute('aria-label', '업데이트 내역 닫기');
  closeBtn.textContent = '닫기';
  closeBtn.onclick = closeWhatsNew;
  head.append(titleWrap, closeBtn);

  const body = document.createElement('div');
  body.className = 'update-whats-new-body';
  body.textContent = notes;

  const foot = document.createElement('div');
  foot.className = 'update-whats-new-foot';
  const okBtn = document.createElement('button');
  okBtn.type = 'button';
  okBtn.className = 'primary';
  okBtn.textContent = '확인';
  okBtn.onclick = closeWhatsNew;
  foot.append(okBtn);

  card.append(head, body, foot);
  document.body.append(card);
  whatsNewCard = card;
  whatsNewShownCount++;
  api.markUpdateNotesSeen?.(version).catch(() => {});
  return true;
}

async function checkWhatsNew() {
  try {
    const info = await api.updateInfo?.();
    if (info?.whatsNew?.version && info?.whatsNew?.notes) {
      return showWhatsNew(info.whatsNew);
    }
  } catch {}
  return false;
}

api.onUpdateReady(version => showUpdateReady(version));
// F5로 다시 불러온 경우: 이미 받아 둔 업데이트가 있으면 표시줄 버튼만 되살린다(토스트는 다시 띄우지 않는다).
api.updateState?.().then(state => { if (state?.version) showUpdateReady(state.version, { announce: false }); }).catch(() => {});
checkWhatsNew();

// 스모크 시나리오용: 설치본이 아니어도 표시와 1회 안내를 확인할 수 있게 연다.
window.hermitUpdateNotice = {
  show: showUpdateReady,
  checkWhatsNew,
  closeWhatsNew,
  get version() { return readyVersion; },
  get whatsNewShownCount() { return whatsNewShownCount; }
};
