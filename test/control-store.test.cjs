// T24 제어 설정 한 파일(control.json): 기본값·옮기기·환경 변수 끔·원자적 쓰기·다른 프로세스가 바꾼 값 다시 읽기.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createControlStore, ITEMS } = require('../main/control-store.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-control-'));

test('기본값: 읽기만 켬, 독립 작업은 예전처럼 켬, 나머지 끔. 예전 jobs.disabled가 있으면 작업도 끔', () => {
  const root = tmp();
  const store = createControlStore(root, { env: {} });
  const { values, stored } = store.get();
  assert.equal(values.read, true);
  assert.equal(values.jobs, true);
  for (const key of Object.keys(ITEMS).filter(k => k !== 'jobs')) assert.equal(values[key], false, key);
  assert.equal(stored.read, true);
  const old = tmp();
  fs.writeFileSync(path.join(old, 'jobs.disabled'), 'disabled');
  assert.equal(createControlStore(old, { env: {} }).get().values.jobs, false);
});

test('바꾸기: 원자적으로 쓰고, 모르는 항목·불리언 아닌 값은 거절, 작업은 예전 파일과 맞춘다', () => {
  const root = tmp();
  const store = createControlStore(root, { env: {}, now: () => 1234 });
  const after = store.set({ input: true, jobs: false }, 'cli');
  assert.equal(after.values.input, true);
  assert.equal(after.updatedBy, 'cli');
  assert.equal(after.updatedAt, 1234);
  assert.ok(fs.existsSync(path.join(root, 'jobs.disabled')), '예전 작업 CLI도 끔을 본다');
  assert.equal(fs.readdirSync(root).some(name => name.endsWith('.tmp')), false);
  assert.throws(() => store.set({ nope: true }), /모르는 제어 항목/);
  assert.throws(() => store.set({ input: 'yes' }), /모르는 제어 항목/);
  store.set({ jobs: true });
  assert.equal(fs.existsSync(path.join(root, 'jobs.disabled')), false);
});

test('다른 프로세스(CLI)가 바꾼 파일을 다음 읽기에서 본다', () => {
  const root = tmp();
  const gui = createControlStore(root, { env: {} });
  assert.equal(gui.allowed('input'), false);
  createControlStore(root, { env: {} }).set({ input: true }, 'cli');
  // 같은 밀리초 안의 쓰기도 놓치지 않도록 mtime을 확실히 바꾼다.
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(root, 'control.json'), later, later);
  assert.equal(gui.allowed('input'), true);
});

test('환경 변수 끔이 설정을 이기고, 이유를 보인다. HERMIT_CONTROL=0은 읽기 말고 모두 끈다', () => {
  const root = tmp();
  createControlStore(root, { env: {} }).set({ remote: true, providers: true, input: true });
  const forced = createControlStore(root, { env: { HERMIT_REMOTE: '0', HERMIT_JOBS: '0' } }).get();
  assert.equal(forced.values.remote, false);
  assert.equal(forced.stored.remote, true, '저장값은 그대로');
  assert.equal(forced.reasons.remote, 'HERMIT_REMOTE=0');
  assert.equal(forced.values.jobs, false);
  assert.equal(forced.values.providers, true);
  const all = createControlStore(root, { env: { HERMIT_CONTROL: '0' } }).get();
  assert.equal(all.values.read, true);
  assert.equal(all.values.input, false);
  const cap = createControlStore(root, { env: { HERMIT_CAP: 'x' } }).get();
  assert.equal(cap.values.remote, false);
  assert.equal(cap.reasons.jobs, 'HERMIT_CAP');
});

test('예전 창 값 옮기기는 한 번만: 그 뒤 창이 다시 보내도 CLI로 바꾼 값을 덮지 않는다', () => {
  const root = tmp();
  const store = createControlStore(root, { env: {} });
  assert.equal(store.get().pendingLegacy, true);
  store.migrateLegacy({ input: true, agentPanes: false });
  assert.equal(store.get().values.input, true);
  assert.equal(store.get().pendingLegacy, false);
  store.set({ input: false }, 'cli');
  store.migrateLegacy({ input: true, agentPanes: true });
  assert.equal(store.get().values.input, false);
  assert.equal(store.get().values.agentPanes, false);
});

test('손상된 파일은 기본값으로 읽고, 다음 쓰기가 고친다', () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'control.json'), '{broken');
  const store = createControlStore(root, { env: {} });
  assert.equal(store.get().values.input, false);
  store.set({ input: true });
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'control.json'), 'utf8')).input, true);
});
