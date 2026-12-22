// 화면의 고전 스크립트 가운데 renderer/workspace/*(예전 workspace.js)를 index.html에 적힌 순서로 돌려준다.
const fs = require('node:fs'), path = require('node:path');
const root = path.join(__dirname, '..');
const files = () => [...fs.readFileSync(path.join(root, 'index.html'), 'utf8').matchAll(/<script defer src="(renderer\/workspace\/[^"]+)"/g)].map(match => match[1]);
const source = () => files().map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('');
module.exports = { files, source };
