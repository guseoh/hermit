// T24 공통 로컬 API: 경로 고르기(서비스 → 창 → 파일)와 via, doctor가 실제 서비스를 진단, 응답이 스키마를 통과.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLocalApi } = require('../main/local-api.cjs');
const schema = require('../main/api-schema.cjs');
const { bootService } = require('./helpers/service-fixture.cjs');

test('창·서비스가 없으면 file 경로, 제어 설정은 파일로 읽고 쓴다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-api-'));
  const api = createLocalApi({ root, env: {} });
  assert.equal(await api.route(), 'file');
  const got = api.control.get();
  assert.equal(got.via, 'file');
  assert.deepEqual(schema.checkResult('control.get', got), []);
  const set = api.control.set({ start: true });
  assert.equal(set.control.values.start, true);
  const bad = api.control.set({ start: 'x' });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.exit, 2);
  const doctor = await api.doctor();
  assert.equal(doctor.healthy, true);
  assert.equal(doctor.checks.find(c => c.id === 'gui').state, 'info');
});

test('실행 서비스가 있으면 service 경로, doctor가 버전·프로토콜을 본다. 버전이 다르면 경고', async () => {
  const svc = await bootService();
  try {
    const api = createLocalApi({ root: svc.root, env: {} });
    assert.equal(await api.route(), 'service');
    const doctor = await api.doctor();
    assert.deepEqual(schema.checkResult('doctor', doctor), []);
    const check = doctor.checks.find(c => c.id === 'service');
    assert.equal(check.state, 'ok', check.detail);
    assert.equal(check.data.protocol, 2);
  } finally { svc.stop(); }
  const old = await bootService({ appVersion: '0.0.1' });
  try {
    const check = (await createLocalApi({ root: old.root, env: {} }).doctor()).checks.find(c => c.id === 'service');
    assert.equal(check.state, 'warn');
    assert.match(check.detail, /CLI와 버전 다름/);
  } finally { old.stop(); }
});

test('환경 변수로 끈 항목을 doctor가 보인다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-api-'));
  const doctor = await createLocalApi({ root, env: { HERMIT_JOBS: '0' } }).doctor();
  assert.match(doctor.checks.find(c => c.id === 'control').detail, /jobs\(HERMIT_JOBS=0\)/);
});
