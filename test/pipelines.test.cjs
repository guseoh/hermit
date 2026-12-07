// 파이프라인 저장소 v2(main/pipelines.cjs): 폴더 형식, v1 이전, DAG 실행, 노드 결과 기록(Receipt).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPipelineStore } = require('../main/pipelines.cjs');

const withFolder = async (name, body) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-pipes-' + name + '-'));
  try { await body(folder); } finally { fs.rmSync(folder, { recursive: true, force: true }); }
};
const idOf = n => 'pipe-17000000000' + n + '-abcde';

test('v2: 실행 하나는 <id>\\run.json 하나다', () => withFolder('layout', async folder => {
  const store = createPipelineStore({ folder });
  await store.save({ id: idOf(1), status: 'running', steps: [{ title: 'a' }] });
  const data = JSON.parse(fs.readFileSync(path.join(folder, idOf(1), 'run.json'), 'utf8'));
  assert.equal(data.version, 2);
  assert.equal(data.run.id, idOf(1));
  assert.ok(!fs.existsSync(path.join(folder, idOf(1) + '.json')), 'v1 한 파일은 만들지 않는다');
}));

test('v2: DAG 실행(kind dag, nodes[])을 저장하고 읽는다. 모양이 틀리면 거부한다', () => withFolder('dag', async folder => {
  const store = createPipelineStore({ folder });
  await store.save({ id: idOf(1), kind: 'dag', status: 'running', nodes: [{ id: 'a' }, { id: 'b', dependsOn: ['a'] }] });
  const [run] = await store.list();
  assert.equal(run.kind, 'dag');
  assert.deepEqual(run.nodes.map(node => node.id), ['a', 'b']);
  await assert.rejects(store.save({ id: idOf(2), kind: 'dag', status: 'running', steps: [] }), /내용/);
  await assert.rejects(store.save({ id: idOf(3), status: 'running', nodes: [] }), /내용/);
}));

test('v1 이전: 한 파일 기록을 읽으면 폴더로 옮기고 원본은 .migrated로 남긴다', () => withFolder('migrate', async folder => {
  const run = { id: idOf(1), status: 'running', steps: [{ title: 'a' }] };
  fs.writeFileSync(path.join(folder, idOf(1) + '.json'), JSON.stringify({ version: 1, savedAt: 123, run }));
  const store = createPipelineStore({ folder });
  const runs = await store.list();
  assert.deepEqual(runs.map(item => [item.id, item.savedAt]), [[idOf(1), 123]]);
  assert.ok(fs.existsSync(path.join(folder, idOf(1), 'run.json')));
  assert.ok(fs.existsSync(path.join(folder, idOf(1) + '.json.migrated')));
  assert.ok(!fs.existsSync(path.join(folder, idOf(1) + '.json')));
  assert.equal((await store.list()).length, 1, '다시 읽어도 한 번만 보인다');
  assert.deepEqual(store.problems(), []);
}));

test('v1 이전: 옮기다 멈춰 폴더와 옛 파일이 함께 있으면 폴더를 따르고 옛 파일을 치운다', () => withFolder('half', async folder => {
  const store = createPipelineStore({ folder });
  await store.save({ id: idOf(1), status: 'running', goal: '새것', steps: [{ title: 'a' }] });
  fs.writeFileSync(path.join(folder, idOf(1) + '.json'), JSON.stringify({ version: 1, run: { id: idOf(1), status: 'running', goal: '옛것', steps: [{}] } }));
  const runs = await store.list();
  assert.deepEqual(runs.map(item => item.goal), ['새것']);
  assert.ok(fs.existsSync(path.join(folder, idOf(1) + '.json.migrated')));
}));

test('깨진 v2 실행 파일은 run.json.broken으로 옮기고 한 번 알린다', () => withFolder('broken', async folder => {
  const store = createPipelineStore({ folder });
  await store.save({ id: idOf(1), status: 'running', steps: [{}] });
  fs.mkdirSync(path.join(folder, idOf(2)));
  fs.writeFileSync(path.join(folder, idOf(2), 'run.json'), '{ 깨짐');
  assert.deepEqual((await store.list()).map(run => run.id), [idOf(1)]);
  assert.deepEqual(store.problems(), [idOf(2) + '/run.json']);
  assert.ok(fs.existsSync(path.join(folder, idOf(2), 'run.json.broken')));
  await store.list();
  assert.deepEqual(store.problems(), []);
}));

test('Receipt: (실행, 노드, 시도)마다 한 번만 쓰고, 노드별로 시도 순서대로 읽는다', () => withFolder('receipts', async folder => {
  const store = createPipelineStore({ folder });
  const runId = idOf(1);
  assert.equal(await store.addReceipt({ runId, nodeId: 'b', attempt: 1, result: 'ok' }), true);
  assert.equal(await store.addReceipt({ runId, nodeId: 'a', attempt: 2, result: 'ok' }), true);
  assert.equal(await store.addReceipt({ runId, nodeId: 'a', attempt: 1, result: 'failed' }), true);
  assert.equal(await store.addReceipt({ runId, nodeId: 'a', attempt: 1, result: 'ok' }), false, '늦게 온 중복은 덮어쓰지 않는다');
  assert.deepEqual((await store.receipts(runId)).map(r => [r.nodeId, r.attempt, r.result]), [['a', 1, 'failed'], ['a', 2, 'ok'], ['b', 1, 'ok']]);
  assert.deepEqual((await store.receipts(runId, 'b')).map(r => r.nodeId), ['b']);
  assert.deepEqual(await store.list(), [], '결과 기록만 있는 폴더는 실행으로 보지 않는다');
  assert.deepEqual(store.problems(), []);
}));

test('Receipt: 잘못된 ID·시도 번호·크기는 거부한다', () => withFolder('receipt-bad', async folder => {
  const store = createPipelineStore({ folder });
  await assert.rejects(store.addReceipt({ runId: '../x', nodeId: 'a', attempt: 1 }), /ID/);
  await assert.rejects(store.addReceipt({ runId: idOf(1), nodeId: '../a', attempt: 1 }), /결과 기록/);
  await assert.rejects(store.addReceipt({ runId: idOf(1), nodeId: 'A', attempt: 1 }), /결과 기록/);
  await assert.rejects(store.addReceipt({ runId: idOf(1), nodeId: 'a', attempt: 0 }), /결과 기록/);
  await assert.rejects(store.addReceipt({ runId: idOf(1), nodeId: 'a', attempt: 1, text: 'x'.repeat(130 * 1024) }), /너무 큽니다/);
  await assert.rejects(store.receipts('../x'), /ID/);
}));

test('삭제: 폴더(결과 기록 포함)와 남아 있던 v1 파일을 함께 지운다', () => withFolder('remove', async folder => {
  const store = createPipelineStore({ folder });
  await store.save({ id: idOf(1), status: 'completed', steps: [{}] });
  await store.addReceipt({ runId: idOf(1), nodeId: 'a', attempt: 1 });
  fs.writeFileSync(path.join(folder, idOf(1) + '.json'), '{}');
  await store.remove(idOf(1));
  assert.deepEqual(fs.readdirSync(folder), []);
}));
