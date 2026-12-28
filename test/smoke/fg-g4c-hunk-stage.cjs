// G4c(#38): 검토 패널 diff에서 헝크 스테이지·줄 스테이지·헝크 버리기(자동 백업과 되돌리기)·스테이지 취소. 결과를 git으로 확인한다.
module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, profile }) => {
  const { execFileSync } = require('node:child_process');
  const repo = path.join(profile, 'g4c-repo');
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', '-c', 'core.autocrlf=false', ...args], { stdio: 'pipe' }).toString();
  const lines = Array.from({ length: 30 }, (_, i) => 'line ' + (i + 1));
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  fs.writeFileSync(path.join(repo, 'a.txt'), lines.join('\n') + '\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  const edited = [...lines];
  edited[2] = 'line 3 changed';
  edited.splice(12, 0, 'inserted A', 'inserted B');
  edited[26] = 'line 25 changed';
  fs.writeFileSync(path.join(repo, 'a.txt'), edited.join('\n') + '\n');

  const id = await evaluate(`openWorkspace(${JSON.stringify(repo)}, 'shell', undefined, undefined, workAreaFor()).then(p => p.id)`);
  await waitFor(() => evaluate(`!!panes.get(${JSON.stringify(id)})?.prompt`), 'shell ready', 30000);
  await evaluate(`(() => { const p = panes.get(${JSON.stringify(id)}); activateWorkAreaTab(p.tab); focusWorkspacePanel(p.tab.workArea.panel); selectPane(p, true); window.hermitReviewScope.setScope('uncommitted'); openReview('changes'); return true; })()`);
  await waitFor(() => evaluate(`reviewCwd() === ${JSON.stringify(repo)}`), 'review cwd');
  const row = kind => `byId('changes-list').querySelector('.change-file[data-file="a.txt"][data-kind="${kind}"]')`;
  const openPreview = async kind => {
    await waitFor(async () => { await evaluate('refreshGit(); 0'); return evaluate(`!!${row(kind)}`); }, 'a.txt ' + kind + ' row', 20000);
    await evaluate(`${row(kind)}.closest('.change-row').querySelector('.diff-preview').click(); 0`);
    await waitFor(() => evaluate(`chosenPatch?.kind === ${JSON.stringify(kind)} && !!byId('patch-lines').querySelector('.patch-row.hunk .hunk-actions')`), 'patch panel ' + kind, 15000);
  };
  const hunkButtons = () => evaluate(`[...byId('patch-lines').querySelectorAll('.patch-row.hunk')].map(row => [...row.querySelectorAll('.hunk-action')].map(item => item.dataset.stageAction).join('+'))`);
  const hunkAction = (hunk, action) => evaluate(`byId('patch-lines').querySelectorAll('.patch-row.hunk')[${hunk}].querySelector('.hunk-action[data-stage-action=${action}]').click(); 0`);
  const staged = () => git('diff', '--cached', '--', 'a.txt');
  const unstaged = () => git('diff', '--', 'a.txt');

  // 1) 작업 트리 diff: 헝크 셋, 헝크마다 [스테이지][버리기].
  await openPreview('unstaged');
  assert.deepEqual(await hunkButtons(), ['stage+discard', 'stage+discard', 'stage+discard']);
  assert.ok(await evaluate("byId('patch-lines').querySelector('.hunk-action').offsetHeight >= 24"), '변경 묶음 동작의 클릭 높이');
  await shot('fg-g4c-hunk-actions');

  // 2) 가운데 헝크(두 줄 넣음)만 스테이지 → git diff --cached가 그 헝크와 같고, 패널은 남은 두 헝크로 다시 그려진다.
  await hunkAction(1, 'stage');
  assert.equal(await evaluate('byId("patch-lines").getAttribute("aria-busy")'), 'true', '스테이지 중 이전 diff를 잠근다');
  await waitFor(() => /inserted A/.test(staged()), 'hunk staged', 15000);
  assert.match(staged(), /^\+inserted A\n\+inserted B$/m);
  assert.doesNotMatch(staged(), /changed/);
  assert.doesNotMatch(unstaged(), /inserted/);
  await waitFor(async () => (await hunkButtons()).length === 2 && await evaluate('!byId("patch-lines").hasAttribute("aria-busy")'), 'panel reloaded with two hunks', 15000);

  // 3) 줄 단위: '+line 25 changed' 한 줄만 골라 떠 있는 막대의 [스테이지]. 스테이지 취소 단추는 숨는다.
  await evaluate(`[...byId('patch-lines').querySelectorAll('.patch-row.add')].find(item => item.querySelector('.patch-code').textContent === '+line 25 changed').click(); 0`);
  assert.deepEqual(await evaluate(`[...byId('patch-float').querySelectorAll('.patch-float-stage')].filter(item => !item.hidden).map(item => item.textContent)`), ['스테이지', '1줄 버리기…']);
  await shot('fg-g4c-line-select');
  await evaluate(`byId('patch-float').querySelector('[data-stage-action=stage]').click(); 0`);
  await waitFor(() => /line 25 changed/.test(staged()), 'line staged', 15000);
  const index = git('show', ':a.txt').split('\n');
  assert.deepEqual(index.slice(26, 29), ['line 25', 'line 25 changed', 'line 26'], '삭제 줄은 고르지 않아 옛 줄이 남는다');
  assert.equal(await evaluate("byId('patch-float').hidden"), true, '적용 뒤 선택은 비워진다');

  // 4) 첫 헝크(3번 줄 변경) 버리기 → 작업 트리에서 되돌아가고 [되돌리기]로 복원된다.
  // Windows에서 git apply가 파일을 교체하는 찰나에 readFileSync가 ENOENT를 낼 수 있으므로 재시도한다.
  const readLine3 = () => { try { return fs.readFileSync(path.join(repo, 'a.txt'), 'utf8').split('\n')[2]; } catch { return null; } };
  // 이전 diff에도 line 3이 있다. 방금 스테이지한 추가 줄이 사라진 최신 diff를 기다린다.
  await waitFor(async () => (await hunkButtons()).length >= 1 && await evaluate(`/line 3 changed/.test(byId('patch-lines').textContent) && ![...byId('patch-lines').querySelectorAll('.patch-row.add .patch-code')].some(n => n.textContent === '+line 25 changed')`), 'panel shows refreshed unstaged hunk', 15000);
  await waitFor(() => evaluate('!byId("patch-lines").hasAttribute("aria-busy")'), 'diff 갱신 완료');
  await hunkAction(0, 'discard');
  await waitFor(() => evaluate('byId("confirm-dialog").open'), '선택한 변경 확인');
  await shot('fg-discard-confirm');
  await evaluate('byId("confirm-accept").click(); 0');
  await waitFor(() => readLine3() === 'line 3', 'hunk discarded', 15000);
  assert.match(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), /inserted A/, '다른 변경은 그대로');
  const undo = `[...document.querySelectorAll('button')].find(item => item.textContent === '이 파일 복구' && item.offsetParent !== null)`;
  await waitFor(() => evaluate(`!!${undo}`), 'undo toast', 10000);
  const other = path.join(repo, 'other.txt');
  fs.writeFileSync(other, '다음 편집');
  await shot('fg-g4c-discard-undo');
  await evaluate(`${undo}.click(); 0`);
  await waitFor(() => readLine3() === 'line 3 changed', 'discard undone', 15000);

  assert.equal(fs.readFileSync(other, 'utf8'), '다음 편집');
  fs.rmSync(other);

  // 5) 스테이징됨 diff: 헝크마다 [스테이지 취소]만. 넣은 두 줄 헝크를 취소하면 인덱스에서 빠진다.
  await openPreview('staged');
  const stagedHunks = await hunkButtons();
  assert.ok(stagedHunks.length >= 1 && stagedHunks.every(item => item === 'unstage'), JSON.stringify(stagedHunks));
  const insertedHunk = await evaluate(`[...byId('patch-lines').querySelectorAll('.patch-row.hunk')].findIndex(row => { for (let next = row.nextElementSibling; next && !next.classList.contains('hunk'); next = next.nextElementSibling) if (/inserted A/.test(next.textContent)) return true; return false; })`);
  assert.ok(insertedHunk >= 0);
  await hunkAction(insertedHunk, 'unstage');
  await waitFor(() => !/inserted/.test(staged()), 'hunk unstaged', 15000);
  assert.match(staged(), /line 25 changed/, '다른 스테이지는 그대로');
  assert.match(unstaged(), /^\+inserted A$/m, '취소한 줄은 작업 트리 변경으로 남는다');

  await evaluate(`closeWorkAreaItems(orderedAreaTabs(workAreaFor()).filter(tab => tab.panes?.some?.(pane => pane.id === ${JSON.stringify(id)}))).then(() => 0)`);
};
