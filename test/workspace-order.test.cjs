// renderer/workspace의 스크립트는 하나의 전역을 나눠 쓰며 차례로 읽힌다. 한 파일일 때는 뒤에 선언한 함수도 바로 부를 수 있었지만,
// 나눈 뒤에는 읽는 즉시 도는 코드가 뒤 파일의 함수를 부르면 오류가 난다. 부르는 함수가 다시 부르는 것까지 따라가 본다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const espree = require('espree');
const { files } = require('./workspace-source.cjs');

// 바로 도는 자리의 이름만 모은다(안쪽 함수는 나중에 불리므로 뺀다).
function names(node, out) {
  if (!node || typeof node.type !== 'string' || /Function/.test(node.type)) return out;
  if (node.type === 'Identifier') { out.add(node.name); return out; }
  if (node.type === 'MemberExpression' && !node.computed) return names(node.object, out);
  if (node.type === 'Property' && !node.computed) return names(node.value, out);
  for (const [key, value] of Object.entries(node)) if (!['type', 'range', 'loc'].includes(key)) for (const child of Array.isArray(value) ? value : [value]) if (child && typeof child === 'object') names(child, out);
  return out;
}

test('읽는 즉시 도는 코드는 뒤 파일의 이름을 쓰지 않는다', () => {
  const list = files(), owner = new Map(), bodies = new Map(), statements = [];
  assert.ok(list.length >= 8, '파일 목록을 읽지 못했다');
  assert.deepEqual(list.slice().sort(), fs.readdirSync(path.join(__dirname, '../renderer/workspace')).map(name => 'renderer/workspace/' + name).sort(), 'index.html에 빠진 파일이 없다');
  list.forEach((file, index) => {
    for (const node of espree.parse(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), { ecmaVersion: 'latest', loc: true }).body) {
      if (node.type === 'FunctionDeclaration') { assert.ok(!owner.has(node.id.name), node.id.name + ' 중복 선언'); owner.set(node.id.name, index); bodies.set(node.id.name, node.body); continue; }
      if (node.type === 'VariableDeclaration') for (const item of node.declarations) if (item.id.name) owner.set(item.id.name, index);
      statements.push({ file, index, node });
    }
  });
  const problems = [];
  for (const { file, index, node } of statements) {
    const queue = node.type === 'VariableDeclaration' ? node.declarations.flatMap(item => [...names(item.init, new Set())]) : [...names(node, new Set())];
    const seen = new Set();
    // onclick = 함수 처럼 넘기기만 하는 이름도 읽는 순간 있어야 한다. 다만 그 함수 안까지는 부를 때만 따라간다.
    const calls = new Set();
    (function walk(item) {
      if (!item || typeof item !== 'object' || /Function/.test(item.type ?? '')) return;
      if (item.type === 'CallExpression' && item.callee.type === 'Identifier') calls.add(item.callee.name);
      for (const [key, value] of Object.entries(item)) if (!['range', 'loc'].includes(key)) for (const child of Array.isArray(value) ? value : [value]) walk(child);
    })(node);
    while (queue.length) {
      const name = queue.pop();
      if (seen.has(name)) continue;
      seen.add(name);
      if (owner.get(name) > index) problems.push(file + ':' + node.loc.start.line + ' → ' + name + ' (' + list[owner.get(name)] + ')');
      if (calls.has(name) && bodies.has(name)) {
        const inner = names(bodies.get(name), new Set());
        for (const next of inner) { queue.push(next); if (bodies.has(next)) calls.add(next); }
      }
    }
  }
  assert.deepEqual(problems, []);
});
