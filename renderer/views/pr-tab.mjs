// PR 상세를 가운데 작업 탭으로 연다(모달 대신). 같은 저장소·같은 번호면 열린 탭으로 옮겨 가고,
// 저장소가 다르면 번호가 같아도 다른 탭이다. 배치 저장에 남기지 않는 임시 탭이다(describeWorkTab이 null).
// 외부 데이터(제목·본문·리뷰·파일 이름·diff)는 textContent로만 넣는다.

// 통합 diff(gh pr diff)를 파일 단위로 나눈다. 경로는 +++ b/… (지운 파일은 --- a/…), 없으면 diff --git 머리줄의 b/….
export function splitCombinedDiff(text) {
  const sections = [];
  const source = String(text ?? '');
  const starts = [...source.matchAll(/^diff --git /gm)].map(match => match.index);
  for (let index = 0; index < starts.length; index++) {
    const chunk = source.slice(starts[index], starts[index + 1] ?? source.length).replace(/\r?\n$/, '');
    const lines = chunk.split(/\r?\n/);
    const after = lines.find(line => line.startsWith('+++ '));
    const before = lines.find(line => line.startsWith('--- '));
    const clean = value => value.replace(/^"|"$/g, '').replace(/^[ab]\//, '').replace(/\t.*$/, '');
    let file = null;
    if (after && !/^\+\+\+ \/dev\/null/.test(after)) file = clean(after.slice(4));
    else if (before && !/^--- \/dev\/null/.test(before)) file = clean(before.slice(4));
    else {
      const head = / b\/(.+)$/.exec(lines[0]);
      file = head ? head[1].replace(/"$/, '') : lines[0].slice('diff --git '.length);
    }
    sections.push({ file, lines });
  }
  return sections;
}

export const prTabKey = (repository, number) => String(repository ?? '').toLowerCase() + '#' + number;

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const api = window.workbench;
  const prTabs = new Map();
  const MAX_FILE_LINES = 4000;
  let testData = null;

  const el = (tag, className = '', text = '') => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };

  async function fetchDetail(cwd, repository, number, mode) {
    if (testData) return typeof testData === 'function' ? testData({ cwd, repository, number, mode }) : testData[mode === false ? 'detail' : 'diff'];
    return api.githubDetails(cwd, number, mode, repository);
  }

  const stateLabel = detail => detail.isDraft && detail.state === 'OPEN' ? '초안' : ({ OPEN: '열림', CLOSED: '닫힘', MERGED: '병합' })[detail.state] ?? detail.state;
  const reviewLabel = value => ({ APPROVED: '승인됨', CHANGES_REQUESTED: '수정 요청', REVIEW_REQUIRED: '검토 대기', COMMENTED: '의견', DISMISSED: '무효', PENDING: '작성 중' })[value] ?? value;
  const checkState = check => String(check.conclusion || check.state || check.status || '').toUpperCase();
  const checkTone = value => /^(SUCCESS|NEUTRAL|SKIPPED)$/.test(value) ? 'ok' : /^(FAILURE|ERROR|TIMED_OUT|CANCELLED|ACTION_REQUIRED|STARTUP_FAILURE)$/.test(value) ? 'fail' : 'wait';

  function section(title, count) {
    const box = el('section', 'pr-tab-section');
    const head = el('h3', 'pr-tab-section-title');
    head.append(document.createTextNode(title), el('span', 'pr-tab-count', String(count)));
    box.append(head);
    return box;
  }

  function renderDiffInto(tab, text) {
    const target = tab.diffBody;
    tab.diffSections = new Map();
    const sections = splitCombinedDiff(text);
    if (!sections.length) {
      target.replaceChildren(el('p', 'pr-tab-muted', String(text ?? '').trim() ? '파일 단위로 나눌 수 없는 diff입니다.' : '변경 내용 없음'));
      return;
    }
    const nodes = sections.map(({ file, lines }) => {
      const box = el('section', 'pr-diff-file');
      box.dataset.file = file;
      const head = el('header', 'pr-diff-file-head', file);
      const pre = el('pre', 'pr-diff-body');
      const shown = lines.slice(0, MAX_FILE_LINES);
      for (const line of shown) {
        const row = el('span', 'pr-diff-line', line || ' ');
        if (line.startsWith('@@')) row.dataset.kind = 'hunk';
        else if (/^(diff --git|index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode|Binary files)/.test(line)) row.dataset.kind = 'meta';
        else if (line.startsWith('+')) row.dataset.kind = 'add';
        else if (line.startsWith('-')) row.dataset.kind = 'remove';
        pre.append(row, '\n');
      }
      box.append(head, pre);
      if (lines.length > shown.length) box.append(el('p', 'pr-tab-muted', `${(lines.length - shown.length).toLocaleString()}줄이 더 있습니다. 전체는 GitHub에서 확인하세요.`));
      if (!tab.diffSections.has(file)) tab.diffSections.set(file, box);
      return box;
    });
    target.replaceChildren(...nodes);
  }

  function loadDiff(tab) {
    if (tab.diffPromise) return tab.diffPromise;
    tab.diffButton.disabled = true;
    tab.diffBody.hidden = false;
    tab.diffBody.replaceChildren(el('p', 'pr-tab-muted', 'diff를 불러오는 중…'));
    tab.diffPromise = Promise.resolve(fetchDetail(tab.cwd, tab.repository, tab.number, 'combined')).then(text => {
      renderDiffInto(tab, text);
      tab.diffButton.textContent = 'diff 다시 불러오기';
    }, error => {
      tab.diffBody.replaceChildren(el('p', 'pr-tab-error', error?.message || String(error)));
      tab.diffPromise = null;
    }).finally(() => { tab.diffButton.disabled = false; });
    return tab.diffPromise;
  }

  async function revealFile(tab, file) {
    await loadDiff(tab);
    const box = tab.diffSections?.get(file);
    if (!box) { window.toast?.('diff에서 이 파일을 찾지 못했습니다.', { kind: 'warn' }); return; }
    box.scrollIntoView({ block: 'start' });
    for (const other of tab.diffBody.querySelectorAll('.pr-diff-file[data-current]')) delete other.dataset.current;
    box.dataset.current = 'true';
  }

  function classifyPrError(error) {
    const msg = String(error?.message || error || '');
    if (/401|auth|login|token|인증|만료/i.test(msg)) return { kind: 'auth', text: 'GitHub 인증이 만료되었습니다. 다시 로그인한 뒤 새로고침하세요.' };
    if (/403|forbidden|permission|권한/i.test(msg)) return { kind: 'permission', text: '이 저장소의 PR을 조회할 권한이 부족합니다.' };
    if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network|offline|연결/i.test(msg)) return { kind: 'offline', text: '네트워크 연결을 확인할 수 없습니다. 연결 복구 후 다시 시도하세요.' };
    return { kind: 'error', text: msg || 'PR 정보를 불러오지 못했습니다.' };
  }

  function renderDetail(tab, detail) {
    const syncStamp = new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    tab.headSha = detail.headRefOid || detail.headSha || null;
    tab.titleNode.textContent = `#${tab.number} ${detail.title ?? tab.titleText ?? ''}`.trim();
    tab.titleNode.title = tab.repository + '\n' + tab.titleNode.textContent;
    const meta = [stateLabel(detail), detail.author?.login, `${detail.headRefName} → ${detail.baseRefName}`,
      reviewLabel(detail.reviewDecision), Number.isFinite(detail.additions) ? `+${detail.additions} −${detail.deletions}` : null, `마지막 확인 ${syncStamp}`].filter(Boolean);
    tab.metaNode.textContent = meta.join(' · ');
    if (detail.state) tab.host.dataset.state = detail.isDraft && detail.state === 'OPEN' ? 'DRAFT' : detail.state;

    const parts = [];
    parts.push(el('div', 'pr-tab-description', detail.body?.trim() || '설명 없음'));
    if (!detail.body?.trim()) parts.at(-1).dataset.empty = 'true';

    const files = detail.files ?? [];
    const filesBox = section('변경 파일', files.length);
    const fileList = el('div', 'pr-tab-files');
    for (const file of files) {
      const row = button('', () => revealFile(tab, file.path));
      row.className = 'pr-tab-file';
      row.title = file.path + '\n전체 diff에서 이 파일로 이동';
      row.append(el('span', 'pr-tab-file-path', file.path), el('span', 'pr-tab-add', `+${file.additions ?? 0}`), el('span', 'pr-tab-del', `−${file.deletions ?? 0}`));
      fileList.append(row);
    }
    if (!files.length) fileList.append(el('p', 'pr-tab-muted', '항목 없음'));
    filesBox.append(fileList);
    parts.push(filesBox);

    const reviews = (detail.reviews ?? []).filter(review => review.body?.trim() || review.state !== 'COMMENTED');
    const reviewsBox = section('리뷰', reviews.length);
    for (const review of reviews) {
      const row = el('article', 'pr-tab-review');
      row.append(el('div', 'pr-tab-review-head', `${review.author?.login ?? '알 수 없음'} · ${reviewLabel(review.state)}${review.submittedAt ? ' · ' + review.submittedAt.slice(0, 10) : ''}`));
      if (review.body?.trim()) row.append(el('div', 'pr-tab-review-body', review.body.trim()));
      reviewsBox.append(row);
    }
    if (!reviews.length) reviewsBox.append(el('p', 'pr-tab-muted', '항목 없음'));
    parts.push(reviewsBox);

    const checks = detail.statusCheckRollup ?? [];
    const checksBox = section('체크', checks.length);
    for (const check of checks) {
      const value = checkState(check);
      const row = el('div', 'pr-tab-check');
      row.dataset.tone = checkTone(value);
      row.append(el('span', 'pr-tab-check-dot'), el('span', 'pr-tab-check-name', check.name ?? check.context ?? '이름 없음'), el('span', 'pr-tab-check-state', value.toLowerCase() || '대기'));
      checksBox.append(row);
    }
    if (!checks.length) checksBox.append(el('p', 'pr-tab-muted', '항목 없음'));
    parts.push(checksBox);

    const diffBox = section('전체 diff', files.length);
    diffBox.querySelector('.pr-tab-count').hidden = true;
    diffBox.append(tab.diffButton, tab.diffBody);
    parts.push(diffBox);
    tab.contentNode.replaceChildren(...parts);
    if (tab.workArea) window.renderWorkArea?.(tab.workArea);
  }

  async function loadTab(tab) {
    const epoch = ++tab.epoch;
    tab.refreshButton.disabled = true;
    tab.metaNode.textContent = 'PR 상세 정보를 불러오는 중…';
    tab.contentNode.querySelector('.pr-refresh-error')?.remove();
    try {
      const detail = await fetchDetail(tab.cwd, tab.repository, tab.number, false);
      if (epoch !== tab.epoch) return;
      tab.diffPromise = null;
      tab.diffSections = null;
      tab.diffBody.hidden = true;
      tab.diffBody.replaceChildren();
      tab.diffButton.textContent = '전체 diff 보기';
      renderDetail(tab, detail);
      tab.lastSuccess = Date.now();
    } catch (error) {
      if (epoch !== tab.epoch) return;
      const errInfo = classifyPrError(error);
      tab.metaNode.textContent = tab.repository + ' #' + tab.number + ' · 조회 실패 · ' +
        (tab.lastSuccess ? '마지막 성공 ' + new Date(tab.lastSuccess).toLocaleString('ko-KR') + ' 기준' : '성공 기록 없음');
      const errEl = el('p', 'pr-tab-error', errInfo.text);
      errEl.dataset.errorKind = errInfo.kind;
      errEl.classList.add('pr-refresh-error');
      errEl.append(button('다시 확인', () => loadTab(tab)));
      if (!tab.lastSuccess) tab.contentNode.replaceChildren();
      tab.contentNode.prepend(errEl);
    } finally {
      if (epoch === tab.epoch) tab.refreshButton.disabled = false;
    }
  }

  // 같은 번호의 다른 저장소 PR이 이미 열려 있으면 탭 이름에 저장소 이름을 붙여 구별한다.
  function tabName(repository, number) {
    const clash = [...prTabs.values()].some(other => other.number === number && other.workArea);
    return clash ? `${repository.split('/').at(-1)} #${number}` : `PR #${number}`;
  }

  // { cwd, repository, number, title }. cwd는 gh를 부를 작업 폴더(그 origin이 repository여야 한다).
  function openPullRequestTab({ cwd, repository, number, title = '', area } = {}) {
    if (!cwd || typeof repository !== 'string' || !Number.isSafeInteger(number) || number < 1) throw new Error('PR을 열 정보가 부족합니다.');
    const key = prTabKey(repository, number);
    const existing = prTabs.get(key);
    if (existing?.workArea) {
      activateWorkAreaTab(existing);
      return existing;
    }
    const host = el('section', 'work-document pr-tab');
    host.tabIndex = -1;
    const header = el('header', 'source-header pr-tab-header');
    const titleNode = el('span', 'pr-tab-title', `#${number} ${title}`.trim());
    const meta = el('p', 'pr-tab-meta', '');
    const refresh = button('', () => loadTab(tab));
    refresh.className = 'icon-button';
    refresh.title = refresh.ariaLabel = '새로고침';
    setPanelIcon(refresh, 'refresh');
    const external = button('GitHub에서 열기', () => api.githubOpen(repository, number));
    external.className = 'ghost pr-tab-external';
    header.append(titleNode, refresh, external);
    const scroller = el('div', 'pr-tab-body');
    const repo = el('p', 'pr-tab-repo', repository);
    const content = el('div', 'pr-tab-content');
    scroller.append(meta, repo, content);
    host.append(header, scroller);
    const diffButton = button('전체 diff 보기', () => { tab.diffPromise = null; return loadDiff(tab); });
    diffButton.className = 'pr-tab-diff-button';
    const diffBody = el('div', 'pr-tab-diff');
    diffBody.hidden = true;
    const tab = {
      name: tabName(repository, number), icon: 'pull-request', host, pullRequestTab: key, cwd, repository, number, titleText: title,
      titleNode, metaNode: meta, refreshButton: refresh, contentNode: content, diffButton, diffBody, epoch: 0, diffPromise: null, diffSections: null
    };
    tab.onClose = () => { if (prTabs.get(key) === tab) prTabs.delete(key); };
    prTabs.set(key, tab);
    attachWorkAreaTab(tab, area ?? workAreaFor(), true);
    activateWorkAreaTab(tab);
    loadTab(tab);
    return tab;
  }

  // 다른 화면이 부르는 진입점: 탭을 못 열면(작업 폴더가 없거나 모듈 오류) 브라우저로 넘긴다.
  function openPullRequest(target) {
    try { return openPullRequestTab(target); }
    catch (error) {
      if (target?.repository && Number.isSafeInteger(target?.number)) return api.githubOpen(target.repository, target.number).catch(window.report);
      window.report?.(error);
    }
  }

  window.openPullRequestTab = openPullRequest;
  window.hermitPrTab = { open: openPullRequestTab, tabs: prTabs, setDataForTest: data => { testData = data ?? null; } };
}
