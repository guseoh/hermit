// G4a(#35): diff 단어 단위 강조(한 줄·좌우·검토 패널), 공백 무시(-w, 탭 상태에 저장), 이름 변경 감지, 큰 diff 접기와 펼치기.
module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, profile }) => {
  const { execFileSync } = require('node:child_process');
  const repo = path.join(profile, 'g4a-repo');
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', ...args], { stdio: 'pipe' }).toString().trim();
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  const write = (name, text) => fs.writeFileSync(path.join(repo, name), text);
  write('words.js', ['// 사용자가 파일을 연다', 'const name = 한글문서;', 'function keep(value) {', '  return value + 1;', '}', ''].join('\n'));
  write('big.txt', Array.from({ length: 1200 }, (_, i) => 'line ' + i).join('\n') + '\n');
  write('old-name.txt', Array.from({ length: 20 }, (_, i) => 'rename body ' + i).join('\n') + '\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  write('words.js', ['// 사용자가 폴더를 연다', 'const title = 한글문서;', 'function keep(value) {', '    return value   + 1;', '}', ''].join('\n'));
  write('big.txt', Array.from({ length: 1200 }, (_, i) => 'row ' + i).join('\n') + '\n');
  git('mv', 'old-name.txt', 'new-name.txt');

  const id = await evaluate(`openWorkspace(${JSON.stringify(repo)}, 'shell', undefined, undefined, workAreaFor()).then(p => p.id)`);
  await waitFor(() => evaluate(`!!panes.get(${JSON.stringify(id)})?.prompt`), 'shell ready', 30000);
  await evaluate(`(() => { const p = panes.get(${JSON.stringify(id)}); activateWorkAreaTab(p.tab); focusWorkspacePanel(p.tab.workArea.panel); selectPane(p, true); window.hermitReviewScope.setScope('uncommitted'); openReview('changes'); return true; })()`);
  await waitFor(() => evaluate(`reviewCwd() === ${JSON.stringify(repo)}`), 'review cwd');
  const row = (name, kind) => `byId('changes-list').querySelector('.change-file[data-file="${name}"][data-kind="${kind}"]')`;
  await waitFor(async () => { await evaluate('refreshGit(); 0'); return evaluate(`!!${row('words.js', 'unstaged')} && !!${row('big.txt', 'unstaged')}`); }, 'change rows', 20000);
  const diffTab = name => `(orderedAreaTabs(workAreaFor()).find(tab => tab.diffEntry?.name === ${JSON.stringify(name)}))`;
  const marks = scope => evaluate(`[...${diffTab('words.js')}.host.querySelectorAll('${scope} mark.diff-word')].map(node => node.textContent)`);

  // 1) 한 줄 보기: 바뀐 단어만 강조하고(한글 단어도 통째로), 구문 강조 토큰 안에 얹힌다. 줄 전체가 바뀐 줄은 강조하지 않는다.
  await evaluate("localStorage.setItem('workbench.diff-mode', 'unified'); 0");
  await evaluate(`${row('words.js', 'unstaged')}.click(); 0`);
  await waitFor(() => evaluate(`!!${diffTab('words.js')}?.host.querySelector('mark.diff-word')`), 'word marks in diff tab', 20000);
  assert.deepEqual(await marks('.diff-line.remove'), ['파일을', 'name', '  ', ' ']);
  assert.deepEqual(await marks('.diff-line.add'), ['폴더를', 'title', '    ', '   ']);
  assert.equal(await evaluate(`${diffTab('words.js')}.host.querySelector('.diff-line.add .tok-keyword')?.textContent`), 'const', '구문 강조는 그대로');
  assert.equal(await evaluate(`[...${diffTab('words.js')}.host.querySelectorAll('.diff-line.add .diff-code')].map(node => node.textContent).join('|')`),
    '// 사용자가 폴더를 연다|const title = 한글문서;|    return value   + 1;', '강조해도 본문 글자는 그대로');
  await shot('fe-g4a-unified');

  // 2) 좌우 보기에서도 같은 강조가 양쪽에 붙는다.
  await evaluate(`${diffTab('words.js')}.host.querySelector('[data-diff-mode=split]').click(); 0`);
  assert.deepEqual(await marks('.diff-half.remove').then(list => list.slice(0, 2)), ['파일을', 'name']);
  assert.deepEqual(await marks('.diff-half.add').then(list => list.slice(0, 2)), ['폴더를', 'title']);
  await shot('fe-g4a-split');
  await evaluate(`${diffTab('words.js')}.host.querySelector('[data-diff-mode=unified]').click(); 0`);

  // 3) 공백 무시: 공백만 바뀐 return 줄이 빠지고, 탭 상태에 저장된다. 다시 끄면 돌아온다.
  const whitespace = `${diffTab('words.js')}.host.querySelector('.diff-whitespace')`;
  assert.equal(await evaluate(`${whitespace}.getAttribute('aria-pressed')`), 'false');
  await evaluate(`${whitespace}.click(); 0`);
  await waitFor(() => evaluate(`!/^\\+\\s*return value/m.test(${diffTab('words.js')}.diffContent)`), 'whitespace-only line hidden', 15000);
  assert.equal(await evaluate(`${whitespace}.getAttribute('aria-pressed')`), 'true');
  assert.equal(await evaluate(`describeWorkTab(${diffTab('words.js')}).ignoreWhitespace`), true, '배치 저장에 공백 무시가 들어간다');
  assert.deepEqual(await marks('.diff-line.add'), ['폴더를', 'title']);
  await shot('fe-g4a-whitespace');
  await evaluate(`${whitespace}.click(); 0`);
  await waitFor(() => evaluate(`/^\\+\\s*return value/m.test(${diffTab('words.js')}.diffContent)`), 'whitespace line back', 15000);
  assert.equal(await evaluate(`describeWorkTab(${diffTab('words.js')}).ignoreWhitespace ?? null`), null);

  // 4) 큰 diff(1,000줄 넘음)는 접어 두고 [펼치기]로 연다.
  await evaluate(`${row('big.txt', 'unstaged')}.click(); 0`);
  await waitFor(() => evaluate(`!!${diffTab('big.txt')}?.host.querySelector('.diff-folded')`), 'big diff folded', 20000);
  assert.match(await evaluate(`${diffTab('big.txt')}.host.querySelector('.diff-folded').textContent`), /큰 diff라 접어 두었습니다 · 2,400줄 바뀜펼치기/);
  assert.equal(await evaluate(`${diffTab('big.txt')}.host.querySelectorAll('.diff-line').length`), 0);
  await shot('fe-g4a-folded');
  await evaluate(`${diffTab('big.txt')}.host.querySelector('.diff-expand').click(); 0`);
  assert.ok(await evaluate(`${diffTab('big.txt')}.host.querySelectorAll('.diff-line').length`) > 1000, '펼치면 줄을 그린다');
  assert.equal(await evaluate(`${diffTab('big.txt')}.host.dataset.folded ?? null`), null);

  // 5) 이름 변경은 감지해서 보여 준다(-M).
  await waitFor(() => evaluate(`!!${row('new-name.txt', 'staged')}`), 'staged rename row', 15000);
  await evaluate(`${row('new-name.txt', 'staged')}.click(); 0`);
  await waitFor(() => evaluate(`typeof ${diffTab('new-name.txt')}?.diffContent === 'string'`), 'rename diff loaded', 15000);
  const renamed = await evaluate(`${diffTab('new-name.txt')}.diffContent`);
  assert.match(renamed, /rename from old-name\.txt/);
  assert.doesNotMatch(renamed, /^-rename body/m, '삭제+추가가 아니라 이름 변경');

  // 6) 검토 패널(줄 선택·노트) diff에도 단어 강조가 붙고, 줄 선택은 그대로 된다.
  await evaluate(`${row('words.js', 'unstaged')}.closest('.change-row').querySelector('.diff-preview').click(); 0`);
  await waitFor(() => evaluate(`!!byId('patch-lines').querySelector('mark.diff-word')`), 'review panel word marks', 15000);
  assert.deepEqual(await evaluate(`[...byId('patch-lines').querySelectorAll('.patch-row.remove mark.diff-word')].map(node => node.textContent)`), ['파일을', 'name', '  ', ' ']);
  assert.equal(await evaluate(`byId('patch-lines').querySelector('.patch-row.add .patch-code').textContent`), '+// 사용자가 폴더를 연다');
  await evaluate(`byId('patch-lines').querySelector('.patch-row.add').click(); 0`);
  assert.equal(await evaluate(`byId('patch-lines').querySelector('.patch-row.add').getAttribute('aria-pressed')`), 'true');
  await shot('fe-g4a-review-panel');
  await evaluate("byId('patch-float-clear').click(); 0");

  await evaluate(`closeWorkAreaItems(orderedAreaTabs(workAreaFor()).filter(tab => tab.diffEntry?.cwd === ${JSON.stringify(repo)} || tab.panes?.some?.(pane => pane.id === ${JSON.stringify(id)}))).then(() => 0)`);
};
