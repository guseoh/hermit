// 작업 메모는 노트다(설계 §3.6): 옛 플래너 값은 노트 폴더가 있으면 '<작업 이름> 메모.md'로 옮겨 작업에 연결하고,
// 노트 폴더가 없으면 값을 두었다가 폴더를 고르면 옮긴다. 메모가 없던 작업은 '작업 메모'를 누르면 빈 메모 노트를 만든다.
// 이어받기 재료에는 옛 값이 아니라 연결한 노트로 들어간다.
module.exports = async ({ evaluate, waitFor, assert, fs, path, fixtures }) => {
  const os = require('node:os');
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-task-memo-'));
  const task = id => 'tasks.find(t => t.id === ' + JSON.stringify(id) + ')';
  const [a, b] = [task(fixtures[0].id), task(fixtures[1].id)];
  const saved = await evaluate(`JSON.stringify([${a}, ${b}].map(t => ({ planner: t.planner, memoNote: t.memoNote, noteRefs: t.noteRefs })))`);
  const folder = await evaluate('window.hermitNotes.getFolder()');
  try {
    // 노트 폴더가 없으면 옮기지 않고 옛 화면을 연다.
    await evaluate(`(async () => { 
      for (const t of [${a}, ${b}]) { delete t.memoNote; delete t.noteRefs; }
      ${a}.planner = "- [ ] 남은 일 하나\\n- [x] 끝난 일"; ${b}.planner = ""; persist(); return true; })()`);
    const legacy = await evaluate(`(async () => { const keep = window.hermitNotes.getFolder; window.hermitNotes.getFolder = () => "";
      try { await openTaskMemo(${a}); } finally { window.hermitNotes.getFolder = keep; }
      return [${a}.memoNote ?? ""]; })()`);
    assert.equal(legacy[0], '', '폴더가 없으면 옮기지 않는다');

    // 폴더를 고르면 옮긴다(hermit-notes-folder-change).
    await evaluate('window.hermitNotes.setFolder(' + JSON.stringify(vault) + ').then(() => true)');
    await waitFor(() => evaluate(`!!${a}.memoNote`), 'planner exported on folder change', 15000);
    const memo = await evaluate(`${a}.memoNote`);
    assert.equal(path.dirname(memo).toLowerCase(), vault.toLowerCase());
    assert.match(path.basename(memo), / 메모\.md$/);
    assert.equal(fs.readFileSync(memo, 'utf8'), '- [ ] 남은 일 하나\n- [x] 끝난 일');
    assert.ok(await evaluate(`${a}.noteRefs.some(r => r.file === ${a}.memoNote)`), '연결한 노트에 들어간다');
    assert.equal(await evaluate(`${a}.planner.length > 0`), true, '옛 값은 지우지 않는다');
    // 이어받기: 옛 값은 비우고, 노트로 들어간다.
    const inputs = await evaluate(`collectHandoffInputs({ task: ${a}, pane: null, provider: "codex", cwd: ${a}.cwd, name: ${a}.name }).then(x => [x.planner, x.notes.map(n => n.text)])`);
    assert.equal(inputs[0], '');
    assert.ok(inputs[1].some(text => text.includes('남은 일 하나')), JSON.stringify(inputs[1]));
    // 두 번 옮기지 않는다.
    assert.equal(await evaluate('exportPlanners()'), 0);

    // 메모가 없던 작업: '작업 메모'를 누르면 빈 메모 노트를 만들어 연다.
    const before = await evaluate('noteTabs.size');
    await evaluate(`openTaskMemo(${b}).then(() => true)`);
    const memoB = await evaluate(`${b}.memoNote`);
    assert.ok(memoB && fs.existsSync(memoB), memoB);
    assert.match(fs.readFileSync(memoB, 'utf8'), /^# .+ 메모/);
    await waitFor(async () => (await evaluate('noteTabs.size')) > before, 'memo note opened');
    // 다시 누르면 같은 노트(새로 만들지 않는다).
    await evaluate(`openTaskMemo(${b}).then(() => true)`);
    assert.equal(await evaluate(`${b}.memoNote`), memoB);
    assert.equal(fs.readdirSync(vault).filter(name => name.endsWith('.md')).length, 2);
  } finally {
    await evaluate(`(async () => { for (const tab of [...noteTabs.values()]) await closeDocumentTab(tab).catch(() => {});
      const old = JSON.parse(${JSON.stringify(saved)});
      [${a}, ${b}].forEach((t, i) => { for (const key of ["planner", "memoNote", "noteRefs"]) { if (old[i][key] === undefined) delete t[key]; else t[key] = old[i][key]; } });
      persist(); if (${JSON.stringify(folder ?? '')}) await window.hermitNotes.setFolder(${JSON.stringify(folder ?? '')}); return true; })()`).catch(() => {});
  }
};
