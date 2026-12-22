// 셸·에이전트 프로필(renderer/core/profiles.mjs) 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'profiles.mjs')).href);
const detected = [
  { launcher: 'pwsh', name: 'PowerShell 7', detail: '7.5.0' },
  { launcher: 'wsl', name: 'WSL · Ubuntu', detail: 'Ubuntu', option: 'Ubuntu' },
  { launcher: 'gitbash', name: 'Git Bash', detail: 'Git for Windows' },
  { launcher: 'cmd', name: '명령 프롬프트', detail: 'cmd.exe' }
];

test('내장 프로필: 5.1은 늘, 설치된 셸과 에이전트 CLI 3종', async () => {
  const { builtInProfiles } = await load();
  assert.deepEqual(builtInProfiles(detected).map(profile => profile.id),
    ['powershell', 'pwsh', 'wsl:Ubuntu', 'gitbash', 'cmd', 'claude', 'codex', 'agy']);
  assert.deepEqual(builtInProfiles([]).map(profile => profile.id), ['powershell', 'claude', 'codex', 'agy']);
});

test('사용자 정의 프로필 확인: id 형식, 이름, 실행 파일, 인자·환경 변수, 색·스킴', async () => {
  const { normalizeProfile } = await load();
  assert.equal(normalizeProfile({ id: 'bad', name: 'x' }), null);
  assert.equal(normalizeProfile({ id: 'custom-a', name: '' }), null);
  assert.equal(normalizeProfile({ id: 'custom-a', name: 'Nu', launcher: 'custom' }), null, '사용자 정의 실행은 실행 파일이 있어야 한다');
  assert.deepEqual(normalizeProfile({ id: 'custom-a', name: ' Nu ', launcher: 'custom', executable: 'C:\\nu.exe', args: ['--x', 'a\nb'], env: { A: '1', 'B C': '2' },
    accent: '#ABCDEF', scheme: 'dracula', cwd: 'C:\\work', extra: 1 }),
    { id: 'custom-a', name: 'Nu', launcher: 'custom', executable: 'C:\\nu.exe', args: ['--x'], env: { A: '1' }, cwd: 'C:\\work', accent: '#abcdef', scheme: 'dracula' });
  assert.deepEqual(normalizeProfile({ id: 'custom-b', name: 'Ubuntu dev', launcher: 'wsl', option: 'Ubuntu', accent: 'red', scheme: 'none', cwd: 'relative' }),
    { id: 'custom-b', name: 'Ubuntu dev', launcher: 'wsl', option: 'Ubuntu' });
  assert.equal(normalizeProfile({ id: 'custom-c', name: 'Aider', launcher: 'custom', executable: 'C:\\aider.exe', track: true }).track, true);
  assert.equal(normalizeProfile({ id: 'custom-d', name: 'W', launcher: 'wsl', track: true }).track, undefined, '실행 기록 표시는 사용자 정의 실행만');
});

test('프로필 고르기: 없는 id·쓸 수 없는 프로필·에이전트 기본값은 5.1로', async () => {
  const { profileList, resolveProfile, normalizeStore } = await load();
  const store = normalizeStore({ defaultProfileId: 'gitbash', customProfiles: [{ id: 'custom-w', name: 'W', launcher: 'wsl', option: 'Debian' }] });
  const list = profileList(store, detected);
  assert.equal(resolveProfile(list, undefined, store.defaultProfileId).id, 'gitbash');
  assert.equal(resolveProfile(list, 'pwsh', store.defaultProfileId).id, 'pwsh');
  assert.equal(resolveProfile(list, 'missing', store.defaultProfileId).id, 'gitbash');
  assert.equal(resolveProfile(list, undefined, 'claude').id, 'powershell', '에이전트는 기본 셸이 될 수 없다');
  const withoutWsl = profileList(store, []);
  assert.equal(withoutWsl.find(profile => profile.id === 'custom-w').available, false);
  assert.equal(resolveProfile(withoutWsl, 'custom-w', 'powershell').id, 'powershell', 'WSL이 없으면 그 프로필은 쓰지 않는다');
});

test('spawn에 넘길 실행 정보', async () => {
  const { launchExecutable } = await load();
  assert.equal(launchExecutable({ launcher: 'wsl', option: 'Ubuntu' }), 'Ubuntu');
  assert.deepEqual(launchExecutable({ launcher: 'custom', executable: 'C:\\nu.exe', args: ['-l'] }), { file: 'C:\\nu.exe', args: ['-l'], env: {} });
  assert.equal(launchExecutable({ launcher: 'claude', executable: 'C:\\claude.exe' }), 'C:\\claude.exe');
  assert.equal(launchExecutable({ launcher: 'shell' }), undefined);
  // 실행 기록에 올리는 사용자 정의 CLI는 표시 이름(프로필 이름)을 함께 넘긴다.
  assert.deepEqual(launchExecutable({ launcher: 'custom', name: 'Aider', executable: 'C:\\aider.exe', track: true }),
    { file: 'C:\\aider.exe', args: [], env: {}, track: true, label: 'Aider' });
});
