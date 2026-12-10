// 시험용 PDF를 바이트로 만든다(F5 스모크·설치본 확인). 외부 도구 없이 객체와 xref를 직접 쓴다.
// - 1쪽: 한글(Type0, HYGoThic-Medium, UniKS-UCS2-H — 내장 글꼴 없이 cMap이 있어야 글자가 나온다), 외부 링크, 5쪽으로 가는 내부 링크
// - 2쪽: JPEG 2000(JPXDecode) 그림 64×48, 왼쪽 빨강·오른쪽 파랑
// - 3쪽에 "needle" 한 번, 7쪽에 두 번(검색 시험). 목차: Intro → 1쪽, Chapter 7 → 7쪽
const fs = require('node:fs');
const path = require('node:path');

function makePdf({ pages = 12 } = {}) {
  const jpx = fs.readFileSync(path.join(__dirname, 'red-blue.j2k'));
  const objects = []; // index+1 = 객체 번호, 값: Buffer
  const add = body => { objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1')); return objects.length; };
  const reserve = () => { objects.push(null); return objects.length; };
  const set = (number, body) => { objects[number - 1] = Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'); };
  const stream = (dict, data) => Buffer.concat([Buffer.from('<< ' + dict + ' /Length ' + data.length + ' >>\nstream\n', 'latin1'), data, Buffer.from('\nendstream', 'latin1')]);

  const catalog = reserve();
  const pagesId = reserve();
  const outlines = reserve();
  const helvetica = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const descriptor = add('<< /Type /FontDescriptor /FontName /HYGoThic-Medium /Flags 4 /FontBBox [-6 -145 1003 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >>');
  const cidFont = add('<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HYGoThic-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 1 >> /FontDescriptor ' + descriptor + ' 0 R /DW 1000 >>');
  const korean = add('<< /Type /Font /Subtype /Type0 /BaseFont /HYGoThic-Medium /Encoding /UniKS-UCS2-H /DescendantFonts [' + cidFont + ' 0 R] >>');
  const image = add(stream('/Type /XObject /Subtype /Image /Width 64 /Height 48 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /JPXDecode', jpx));
  const pageIds = Array.from({ length: pages }, () => reserve());
  const linkExternal = add('<< /Type /Annot /Subtype /Link /Rect [72 600 300 630] /Border [0 0 0] /A << /S /URI /URI (https://example.com/hermit-pdf) >> >>');
  const linkInternal = add('<< /Type /Annot /Subtype /Link /Rect [72 550 300 580] /Border [0 0 0] /Dest [' + pageIds[4] + ' 0 R /Fit] >>');
  for (const [index, id] of pageIds.entries()) {
    const number = index + 1;
    let content = 'BT /F1 28 Tf 72 720 Td (Page ' + number + ') Tj ET\n';
    if (number === 1) {
      // UCS-2 빅엔디언: 한(D55C) 글(AE00) 문(BB38) 서(C11C)
      content += 'BT /F2 32 Tf 72 660 Td <D55CAE00BB38C11C> Tj ET\n';
      content += 'BT /F1 16 Tf 76 610 Td (external link) Tj ET\nBT /F1 16 Tf 76 560 Td (go to page 5) Tj ET\n';
    }
    if (number === 2) content += 'q 200 0 0 150 72 400 cm /Im1 Do Q\n';
    if (number === 3) content += 'BT /F1 14 Tf 72 500 Td (a needle in a haystack) Tj ET\n';
    if (number === 7) content += 'BT /F1 14 Tf 72 500 Td (needle one) Tj ET\nBT /F1 14 Tf 72 460 Td (and needle two) Tj ET\n';
    const contentId = add(stream('', Buffer.from(content, 'latin1')));
    const annots = number === 1 ? ' /Annots [' + linkExternal + ' 0 R ' + linkInternal + ' 0 R]' : '';
    set(id, '<< /Type /Page /Parent ' + pagesId + ' 0 R /MediaBox [0 0 612 792] /Contents ' + contentId + ' 0 R' +
      ' /Resources << /Font << /F1 ' + helvetica + ' 0 R /F2 ' + korean + ' 0 R >> /XObject << /Im1 ' + image + ' 0 R >> >>' + annots + ' >>');
  }
  const intro = reserve();
  const chapter = reserve();
  set(intro, '<< /Title (Intro) /Parent ' + outlines + ' 0 R /Next ' + chapter + ' 0 R /Dest [' + pageIds[0] + ' 0 R /Fit] >>');
  set(chapter, '<< /Title (Chapter 7) /Parent ' + outlines + ' 0 R /Prev ' + intro + ' 0 R /Dest [' + pageIds[6] + ' 0 R /Fit] >>');
  set(outlines, '<< /Type /Outlines /First ' + intro + ' 0 R /Last ' + chapter + ' 0 R /Count 2 >>');
  set(pagesId, '<< /Type /Pages /Kids [' + pageIds.map(id => id + ' 0 R').join(' ') + '] /Count ' + pages + ' >>');
  set(catalog, '<< /Type /Catalog /Pages ' + pagesId + ' 0 R /Outlines ' + outlines + ' 0 R /PageMode /UseOutlines >>');

  const chunks = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let offset = chunks[0].length;
  const offsets = [];
  for (const [index, body] of objects.entries()) {
    offsets.push(offset);
    const chunk = Buffer.concat([Buffer.from((index + 1) + ' 0 obj\n', 'latin1'), body, Buffer.from('\nendobj\n', 'latin1')]);
    chunks.push(chunk);
    offset += chunk.length;
  }
  const xref = 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' + offsets.map(value => String(value).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + (objects.length + 1) + ' /Root ' + catalog + ' 0 R >>\nstartxref\n' + offset + '\n%%EOF\n';
  chunks.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(chunks);
}

module.exports = { makePdf };
if (require.main === module) fs.writeFileSync(process.argv[2] || 'sample.pdf', makePdf());
