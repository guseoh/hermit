// C8 파일 끌어다 놓기(고도화 #27): 탐색기 파일을 PowerShell 터미널에 놓으면 작은따옴표로 감싼 경로를 입력만 한다(Enter 없음).
// Git Bash·WSL 변환은 test/drop-path.test.cjs가 본다. 끌기는 CDP Input.dispatchDragEvent의 files(실제 경로)로 한다.
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fs, path, profile }) => {
  const file = path.join(profile, "it's a file.txt");
  fs.writeFileSync(file, 'c8');
  const id = await evaluate('newShellTab().then(pane => pane.id)');
  const pane = `panes.get(${JSON.stringify(id)})`;
  await waitFor(() => evaluate(`${pane}?.atPrompt === true`), 'shell prompt', 30000);
  await waitFor(() => evaluate(`${pane}.section.getBoundingClientRect().width > 0`), 'pane visible');
  const [x, y] = await evaluate(`(() => { const r = ${pane}.host.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`);
  const records = await evaluate(`${pane}.records.length`);
  const data = { items: [], files: [file], dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver']) await command('Input.dispatchDragEvent', { type, x, y, data });
  assert.equal(await evaluate(`${pane}.section.dataset.dropFiles`), 'true', '놓을 수 있다는 표시');
  await shot('9ze-drop-hover');
  await command('Input.dispatchDragEvent', { type: 'drop', x, y, data });
  const expected = "'" + file.replace(/'/g, "''") + "'";
  const cursorLine = `(() => { const b = ${pane}.terminal.buffer.active; let row = b.baseY + b.cursorY; let text = b.getLine(row).translateToString(true); while (row > 0 && b.getLine(row).isWrapped) text = b.getLine(--row).translateToString(true) + text; return text; })()`;
  await waitFor(async () => (await evaluate(cursorLine)).includes(expected), 'quoted path typed: ' + expected, 15000);
  await sleep(500);
  assert.equal(await evaluate(`${pane}.records.length`), records, '입력만 하고 보내지 않는다');
  assert.equal(await evaluate(`${pane}.section.dataset.dropFiles ?? null`), null);
  await shot('9ze-drop-typed');
  // 실제로 셸이 읽는 경로인지: 입력된 경로 앞에 Get-Content를 붙여 실행한다.
  await evaluate(`api.input(${JSON.stringify(id)}, '\\x1b[HGet-Content \\r').then(() => 0)`);
  await waitFor(() => evaluate(`${pane}.records.length > ${records}`), 'command ran', 30000);
  await waitFor(() => evaluate(`(() => { const b = ${pane}.terminal.buffer.active; for (let i = 0; i < b.length; i++) if (b.getLine(i).translateToString(true).trim() === 'c8') return true; return false; })()`), 'file content printed', 15000);
  await evaluate(`closeTab(${pane}.tab, { confirm: false }).then(() => 0)`);
};
