// T24-a: 제어 설정 기준은 control.json. 창에서 켜면 파일에 남고, 창이 꺼진 동안 CLI가 바꾼 값을 창이 다시 켜져도 덮지 않는다.
module.exports = async ({ evaluate, waitFor, assert, fs, path, profile, restart }) => {
  const file = path.join(profile, 'control.json');
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  await waitFor(() => fs.existsSync(file) && read().pendingLegacy === false, 'legacy migrated to control.json', 15000);
  await evaluate('window.hermitStatusControl.set(true)');
  assert.equal(read().input, true);
  assert.equal(read().updatedBy, 'gui');
  // 창을 끈 채 CLI가 끈다(같은 저장소 모듈로 흉내).
  const { createControlStore } = require('../../main/control-store.cjs');
  await restart();
  createControlStore(profile, { env: {} }).set({ input: false, jobs: false }, 'cli');
  await restart();
  await waitFor(() => evaluate('window.hermitStatusControl.state()?.stored?.input === false'), 'gui mirrors cli value', 15000);
  assert.equal(read().input, false, '창이 예전 localStorage 값(켬)으로 덮지 않는다');
  assert.equal(read().jobs, false);
  assert.equal(await evaluate('window.hermitStatusControl.get()'), false);
  const info = await evaluate('api.statusInfo()');
  const hello = await new Promise(resolve => {
    const conn = JSON.parse(fs.readFileSync(info.file, 'utf8'));
    const socket = require('node:net').connect('\\\\.\\pipe\\' + conn.pipe);
    let data = '';
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(JSON.stringify({ op: 'hello', versions: [1], version: 1, token: conn.token }) + '\n'));
    socket.on('data', chunk => { data += chunk; if (data.includes('\n')) { socket.destroy(); resolve(JSON.parse(data)); } });
  });
  assert.equal(hello.control, false, '상태 파이프도 파일 값을 따른다');
  createControlStore(profile, { env: {} }).set({ jobs: true }, 'test');
};
