// 체크포인트 복원 보호(P0): 되돌리기 전에 다시 쓸 파일·지울 파일을 보여 주고, 미리 본 뒤 파일이 바뀌면 되돌리지 않는다.
module.exports = async ({ evaluate, waitFor, assert, fs, path, fixtures }) => {
  const task = fixtures[1];
  const repo = task.cwd;
  const file = path.join(repo, 'restore-smoke.txt');
  const extra = path.join(repo, 'restore-smoke-new.txt');
  const toastHas = text => evaluate(`[...byId("toasts").querySelectorAll(".toast")].some(t => t.textContent.includes(${JSON.stringify(text)}))`);
  const start = ref => evaluate(`(() => { window.__revert = hermitAgentTurns.revertTurn(findTaskById(${JSON.stringify(task.id)}), { label: "시험 턴", ref: ${JSON.stringify(ref)} }); return true; })()`);

  fs.writeFileSync(file, 'before\n');
  try {
    const checkpoint = await evaluate(`api.checkpointCreate(${JSON.stringify(repo)}, ${JSON.stringify(task.id)}, "복원 시험")`);
    assert.ok(checkpoint?.ref);

    // 미리 본 뒤 파일이 바뀌면: 되돌리지 않고 알린다.
    fs.writeFileSync(file, 'agent edit\n');
    await start(checkpoint.ref);
    await waitFor(() => evaluate('byId("confirm-dialog").open && byId("confirm-details").textContent.includes("restore-smoke.txt")'), 'restore preview lists file');
    fs.writeFileSync(file, 'agent still writing\n');
    await evaluate('byId("confirm-accept").click(); 0');
    assert.equal(await evaluate('window.__revert'), false);
    assert.equal(fs.readFileSync(file, 'utf8'), 'agent still writing\n', '바뀐 파일을 덮어쓰지 않는다');
    await waitFor(() => toastHas('미리 본 뒤'), 'changed-since-preview toast');

    // 그대로면 되돌린다: 다시 쓸 파일과 지울 파일(그 뒤 새로 생김)을 보여 주고 복원한다.
    fs.writeFileSync(extra, 'new\n');
    await start(checkpoint.ref);
    await waitFor(() => evaluate('byId("confirm-dialog").open && byId("confirm-details").textContent.includes("restore-smoke-new.txt")'), 'restore preview lists new file');
    assert.match(await evaluate('byId("confirm-details").textContent'), /다시 쓸 파일1개 · restore-smoke\.txt/);
    await evaluate('byId("confirm-accept").click(); 0');
    assert.equal(await evaluate('window.__revert'), true);
    assert.equal(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), 'before\n', '체크포인트 내용으로(줄 끝은 core.autocrlf를 따른다)');
    assert.equal(fs.existsSync(extra), false);
    await waitFor(() => toastHas('이전 상태로 복원했습니다'), 'restored toast');
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmSync(extra, { force: true });
    await evaluate(`api.checkpointClear(${JSON.stringify(repo)}, ${JSON.stringify(task.id)}).then(() => true, () => true)`);
  }
};
