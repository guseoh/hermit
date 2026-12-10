// F7 CSV·TSV 파서(renderer/core/csv.mjs).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'csv.mjs')).href);

test('parseDelimited: 따옴표 안의 쉼표·줄바꿈·"" 이스케이프, CRLF, BOM', async () => {
  const { parseDelimited } = await load();
  const text = '﻿이름,설명,값\r\n"홍, 길동","여러\r\n줄",1\r\n"따옴표 ""안""",,3\r\n';
  const result = parseDelimited(text);
  assert.equal(result.delimiter, ',');
  assert.deepEqual(result.rows, [['이름', '설명', '값'], ['홍, 길동', '여러\r\n줄', '1'], ['따옴표 "안"', '', '3']]);
  assert.equal(result.columns, 3);
  assert.equal(result.truncated, false);
});

test('parseDelimited: 끝 줄바꿈 없음, 빈 칸, 들쭉날쭉한 열 수', async () => {
  const { parseDelimited } = await load();
  assert.deepEqual(parseDelimited('a,b\n1').rows, [['a', 'b'], ['1']]);
  assert.deepEqual(parseDelimited('a,,\n,,').rows, [['a', '', ''], ['', '', '']]);
  assert.equal(parseDelimited('a\nb,c,d\n').columns, 3);
  assert.deepEqual(parseDelimited('').rows, []);
  // 따옴표가 칸 중간에 있으면 글자 그대로.
  assert.deepEqual(parseDelimited('a"b,c\n').rows, [['a"b', 'c']]);
});

test('TSV와 구분자 판별(쉼표 → 세미콜론 → 탭)', async () => {
  const { parseDelimited, detectDelimiter } = await load();
  assert.deepEqual(parseDelimited('a\tb\n1\t2, 3\n', { delimiter: '\t' }).rows, [['a', 'b'], ['1', '2, 3']]);
  assert.equal(detectDelimiter('a;b;c\n1;2;3'), ';');
  assert.equal(detectDelimiter('a\tb\n'), '\t');
  assert.equal(detectDelimiter('"x,y";b;c\n'), ';', '따옴표 안의 쉼표는 세지 않는다');
  assert.equal(detectDelimiter('single'), ',');
});

test('maxRows에서 멈추고 truncated를 알린다(처음 5,000행)', async () => {
  const { parseDelimited, MAX_TABLE_ROWS } = await load();
  assert.equal(MAX_TABLE_ROWS, 5000);
  const text = Array.from({ length: 6000 }, (_, index) => index + ',x').join('\n') + '\n';
  const result = parseDelimited(text, { maxRows: MAX_TABLE_ROWS });
  assert.equal(result.rows.length, 5000);
  assert.equal(result.truncated, true);
  assert.equal(parseDelimited('a\nb\n', { maxRows: 2 }).truncated, false, '딱 맞게 끝나면 잘린 것이 아니다');
});

test('decodeText: UTF-8, 잘린 UTF-8 끝, CP949(Excel 한글 CSV)', async () => {
  const { decodeText, trimPartialUtf8 } = await load();
  const utf8 = Buffer.from('이름,값\n', 'utf8');
  assert.deepEqual(decodeText(new Uint8Array(utf8)), { text: '이름,값\n', encoding: 'UTF-8' });
  const cut = new Uint8Array(Buffer.from('가나', 'utf8')).subarray(0, 4); // '가' + '나'의 첫 바이트
  assert.equal(trimPartialUtf8(cut).length, 3);
  assert.equal(decodeText(cut).text, '가');
  const cp949 = new Uint8Array([0xc0, 0xcc, 0xb8, 0xa7, 0x2c, 0x31]); // "이름,1"
  assert.deepEqual(decodeText(cp949), { text: '이름,1', encoding: 'CP949' });
});
