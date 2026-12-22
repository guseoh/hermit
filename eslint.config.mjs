// 규칙은 버그를 잡는 것만 켠다(모양·취향 규칙 없음). 없는 이름 쓰기, 안 쓰는 변수·import, 닿지 않는 코드 등.
// 화면의 고전 스크립트(index.html의 <script defer>)는 한 전역을 나눠 쓴다. 그 파일들의 맨 바깥 이름을 읽어 전역으로 알려 준다.
import fs from 'node:fs';
import path from 'node:path';
import js from '@eslint/js';
import globals from 'globals';
import * as espree from 'espree';

const root = import.meta.dirname;
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const classic = [...html.matchAll(/<script defer src="([^"]+)"/g)].map(match => match[1]).filter(file => !/^(node_modules|vendor)\//.test(file));

const names = pattern => !pattern ? [] : pattern.type === 'Identifier' ? [pattern.name]
  : pattern.type === 'ObjectPattern' ? pattern.properties.flatMap(item => names(item.value ?? item.argument))
  : pattern.type === 'ArrayPattern' ? pattern.elements.flatMap(names)
  : names(pattern.left ?? pattern.argument);
function topLevel(file) {
  const tree = espree.parse(fs.readFileSync(path.join(root, file), 'utf8'), { ecmaVersion: 'latest', sourceType: 'script' });
  return tree.body.flatMap(node => node.type === 'VariableDeclaration' ? node.declarations.flatMap(item => names(item.id))
    : /^(Function|Class)Declaration$/.test(node.type) ? [node.id.name] : []);
}
const shared = Object.fromEntries(classic.flatMap(topLevel).map(name => [name, 'writable']));
// window.이름 = … 이나 Object.assign(window, { … })로 내놓고 그냥 이름으로 부르는 것들. (root는 노드와 함께 쓰는 모듈의 globalThis)
const exposed = new Set(Object.keys(shared));
const rendererFiles = [...classic, ...fs.readdirSync(path.join(root, 'renderer'), { recursive: true }).map(file => 'renderer/' + String(file).replaceAll('\\', '/')).filter(file => /\.m?js$/.test(file))];
for (const file of rendererFiles) {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  for (const match of text.matchAll(/\b(?:window|root|globalThis)\.([A-Za-z_$][\w$]*)\s*(?:\?\?)?=[^=]/g)) exposed.add(match[1]);
  for (const match of text.matchAll(/Object\.assign\(window, \{([^}]+)\}/g)) for (const item of match[1].split(',')) exposed.add(item.split(':')[0].trim());
}
for (const match of fs.readFileSync(path.join(root, 'preload.cjs'), 'utf8').matchAll(/exposeInMainWorld\('(\w+)'/g)) exposed.add(match[1]);
for (const name of ['Terminal', 'FitAddon', 'RichMarkdownEditor']) exposed.add(name);   // node_modules·vendor의 스크립트가 내놓는다
for (const name of exposed) shared[name] ??= 'writable';

// window.saveLayout?.()처럼 아무도 내놓지 않은 이름은 오류 없이 조용히 넘어가, 고장을 알 수 없다.
const knownWindowName = {
  create: context => ({
    MemberExpression(node) {
      if (node.computed || node.object.type !== 'Identifier' || node.object.name !== 'window') return;
      const name = node.property.name;
      if (!exposed.has(name) && !Object.hasOwn(globals.browser, name) && !Object.hasOwn(globals.builtin, name)) context.report({ node, message: 'window.' + name + '을(를) 내놓는 곳이 없습니다.' });
    }
  })
};

const rules = {
  ...js.configs.recommended.rules,
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
  'no-empty': 'off',               // 실패해도 되는 동작의 빈 catch를 일부러 쓴다
  'no-control-regex': 'off',       // 터미널 출력의 제어 문자를 다룬다
  'no-irregular-whitespace': 'off',
  'no-regex-spaces': 'off',        // CSS 원문을 보는 시험이 들여쓰기 칸 수를 그대로 적는다
  'no-redeclare': ['error', { builtinGlobals: false }]   // /* global 이름 */ 은 어떤 전역을 쓰는지 적는 표시다
};

export default [
  { ignores: ['node_modules/**', 'dist/**', 'vendor/**', 'vendor-src/**', 'tauri-bench/**', 'output/**', 'profile/**', '.claude/**'] },
  { files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs', globals: globals.node }, rules },
  { files: ['renderer/**/*.{js,mjs}', ...classic], languageOptions: { globals: { ...globals.browser, ...shared, module: 'readonly' } },
    plugins: { hermit: { rules: { 'known-window-name': knownWindowName } } }, rules: { ...rules, 'hermit/known-window-name': 'error' } },
  { files: classic, languageOptions: { sourceType: 'script' }, rules: { 'no-unused-vars': ['error', { vars: 'local', args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }] } },
  // 페이지 안에서 도는 시험 도우미와 window를 흉내 내는 단위 시험
  { files: ['test/**/*.cjs'], languageOptions: { globals: { ...globals.node, window: 'writable', document: 'readonly', innerWidth: 'readonly', innerHeight: 'readonly', getComputedStyle: 'readonly' } } }
];
