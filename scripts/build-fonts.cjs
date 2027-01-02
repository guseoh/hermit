// 큰 글꼴의 압축을 미리 푼다: assets/fonts/*.woff2 → vendor/fonts/*.ttf (커밋하지 않는 빌드 결과).
// WOFF2는 화면 스레드에서 풀려 시작할 때마다 세 글꼴에 약 150ms가 든다. 풀어 둔 TTF는 약 40ms다.
// 글자 모양과 표는 그대로이고 담는 형식만 바뀐다(글꼴 라이선스의 이름·내용을 고치지 않는다).
// 파일이 없으면 화면은 원본 woff2를 읽는다(scripts/build-renderer.cjs가 두 주소를 함께 적는다).
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const root = path.join(__dirname, '..');
const source = path.join(root, 'assets', 'fonts');
const outdir = path.join(root, 'vendor', 'fonts');
// Geist(69KB)는 풀어도 차이가 없어 그대로 둔다.
const names = ['D2Coding-Regular', 'D2Coding-Bold', 'PretendardVariable', 'SymbolsNerdFontMono-Regular'];

// 규격이 정한 표 이름 63개. 이름은 네 글자라 'cvt '처럼 빈칸으로 끝나는 것이 있어 다섯 글자씩 자른다.
const tagList = 'cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB ' +
  'EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill';
const tags = Array.from({ length: 63 }, (_, i) => tagList.slice(i * 5, i * 5 + 4));

function reader(data) {
  let at = 0;
  const need = count => { if (at + count > data.length) throw new Error('WOFF2 자료가 짧습니다.'); };
  return {
    u8() { need(1); return data[at++]; },
    u16() { need(2); at += 2; return data.readUInt16BE(at - 2); },
    i16() { need(2); at += 2; return data.readInt16BE(at - 2); },
    u32() { need(4); at += 4; return data.readUInt32BE(at - 4); },
    bytes(count) { need(count); at += count; return data.subarray(at - count, at); },
    // UIntBase128: 7비트씩 이어 붙인 길이.
    base128() {
      let value = 0;
      for (let i = 0; i < 5; i++) {
        const byte = this.u8();
        value = value * 128 + (byte & 0x7f);
        if (!(byte & 0x80)) return value;
      }
      throw new Error('WOFF2 길이가 잘못됐습니다.');
    },
    // 255UInt16: 작은 수를 한 바이트로 적는 방식.
    short() {
      const code = this.u8();
      if (code === 253) return this.u16();
      if (code === 255) return this.u8() + 253;
      if (code === 254) return this.u8() + 506;
      return code;
    },
    get at() { return at; }
  };
}

const bit = (bitmap, index) => (bitmap[index >> 3] >> (7 - (index & 7))) & 1;

// 점 하나의 이동량(flag와 뒤따르는 1~4바이트). 규격 5.2절의 표를 식으로 옮긴 것.
function triplet(flag, glyph) {
  const sign = (mask, value) => (flag & mask ? value : -value);
  if (flag < 10) return [0, sign(1, ((flag & 14) << 7) + glyph.u8())];
  if (flag < 20) return [sign(1, (((flag - 10) & 14) << 7) + glyph.u8()), 0];
  if (flag < 84) {
    const base = flag - 20, byte = glyph.u8();
    return [sign(1, 1 + (base & 0x30) + (byte >> 4)), sign(2, 1 + ((base & 0x0c) << 2) + (byte & 0x0f))];
  }
  if (flag < 120) {
    const base = flag - 84;
    return [sign(1, 1 + (Math.trunc(base / 12) << 8) + glyph.u8()), sign(2, 1 + (((base % 12) >> 2) << 8) + glyph.u8())];
  }
  if (flag < 124) {
    const first = glyph.u8(), second = glyph.u8(), third = glyph.u8();
    return [sign(1, (first << 4) + (second >> 4)), sign(2, ((second & 0x0f) << 8) + third)];
  }
  return [sign(1, glyph.u16()), sign(2, glyph.u16())];
}

function simpleGlyph(contours, streams, box, overlap) {
  const { points, flags, glyph, instructions } = streams;
  const ends = [];
  let total = 0;
  for (let i = 0; i < contours; i++) { total += points.short(); ends.push(total - 1); }
  let x = 0, y = 0, xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity;
  const marks = Buffer.alloc(total), xs = Buffer.alloc(total * 2), ys = Buffer.alloc(total * 2);
  let xSize = 0, ySize = 0;
  // 한 바이트에 담기면 짧은 꼴, 0이면 생략, 아니면 두 바이트.
  const pack = (delta, out, size, short, same) => {
    if (delta === 0) return [same, size];
    if (delta > -256 && delta < 256) { out[size] = Math.abs(delta); return [short | (delta > 0 ? same : 0), size + 1]; }
    out.writeInt16BE(delta, size);
    return [0, size + 2];
  };
  for (let i = 0; i < total; i++) {
    const flag = flags.u8();
    const [dx, dy] = triplet(flag & 0x7f, glyph);
    x += dx; y += dy;
    xMin = Math.min(xMin, x); xMax = Math.max(xMax, x); yMin = Math.min(yMin, y); yMax = Math.max(yMax, y);
    let xMark, yMark;
    [xMark, xSize] = pack(dx, xs, xSize, 0x02, 0x10);
    [yMark, ySize] = pack(dy, ys, ySize, 0x04, 0x20);
    marks[i] = (flag & 0x80 ? 0 : 1) | xMark | yMark | (overlap && i === 0 ? 0x40 : 0);
  }
  const code = instructions.bytes(glyph.short());
  const runs = [];
  for (let i = 0; i < total;) {
    let repeat = 0;
    while (repeat < 255 && i + repeat + 1 < total && marks[i + repeat + 1] === marks[i]) repeat++;
    if (repeat) runs.push(marks[i] | 0x08, repeat); else runs.push(marks[i]);
    i += repeat + 1;
  }
  const head = Buffer.alloc(10 + contours * 2 + 2);
  head.writeInt16BE(contours, 0);
  if (box) box.copy(head, 2);
  else [xMin, yMin, xMax, yMax].forEach((value, i) => head.writeInt16BE(value, 2 + i * 2));
  ends.forEach((end, i) => head.writeUInt16BE(end, 10 + i * 2));
  head.writeUInt16BE(code.length, 10 + contours * 2);
  return Buffer.concat([head, code, Buffer.from(runs), xs.subarray(0, xSize), ys.subarray(0, ySize)]);
}

function compositeGlyph(streams, box) {
  const { composite, glyph, instructions } = streams;
  const parts = [];
  let more = true, hasCode = false;
  while (more) {
    const start = composite.bytes(4), flags = start.readUInt16BE(0);
    const size = (flags & 0x0001 ? 4 : 2) + (flags & 0x0008 ? 2 : flags & 0x0040 ? 4 : flags & 0x0080 ? 8 : 0);
    parts.push(start, composite.bytes(size));
    hasCode ||= Boolean(flags & 0x0100);
    more = Boolean(flags & 0x0020);
  }
  if (hasCode) {
    const size = glyph.short(), length = Buffer.alloc(2);
    length.writeUInt16BE(size);
    parts.push(length, instructions.bytes(size));
  }
  const head = Buffer.alloc(2);
  head.writeInt16BE(-1);
  return Buffer.concat([head, box, ...parts]);
}

// 변환된 glyf를 원래 glyf·loca로 되돌린다. xMins는 hmtx를 되돌릴 때 쓴다.
function restoreGlyphs(data) {
  const head = reader(data);
  head.u16();
  const options = head.u16(), count = head.u16(), longLoca = head.u16();
  const sizes = Array.from({ length: 7 }, () => head.u32());
  const [contourData, pointData, flagData, glyphData, compositeData, boxData, codeData] = sizes.map(size => head.bytes(size));
  const overlaps = options & 1 ? head.bytes((count + 7) >> 3) : null;
  const contours = reader(contourData);
  const bitmapSize = ((count + 31) >> 5) << 2;
  const boxes = boxData.subarray(0, bitmapSize), boxStream = reader(boxData.subarray(bitmapSize));
  const streams = { points: reader(pointData), flags: reader(flagData), glyph: reader(glyphData), composite: reader(compositeData), instructions: reader(codeData) };
  const loca = Buffer.alloc((count + 1) * (longLoca ? 4 : 2)), glyphs = [], xMins = new Int16Array(count);
  let offset = 0;
  const mark = index => { if (longLoca) loca.writeUInt32BE(offset, index * 4); else loca.writeUInt16BE(offset / 2, index * 2); };
  for (let i = 0; i < count; i++) {
    mark(i);
    const number = contours.i16();
    const box = bit(boxes, i) ? boxStream.bytes(8) : null;
    if (number === 0) { if (box) throw new Error('빈 글자에 크기가 있습니다.'); continue; }
    if (number < 0 && !box) throw new Error('합친 글자에 크기가 없습니다.');
    const glyph = number < 0 ? compositeGlyph(streams, box) : simpleGlyph(number, streams, box, Boolean(overlaps && bit(overlaps, i)));
    xMins[i] = glyph.readInt16BE(2);
    glyphs.push(glyph);
    offset += glyph.length;
    const pad = (4 - offset % 4) % 4;
    if (pad) { glyphs.push(Buffer.alloc(pad)); offset += pad; }
  }
  mark(count);
  return { glyf: Buffer.concat(glyphs), loca, xMins };
}

function restoreMetrics(data, hhea, xMins) {
  const input = reader(data), flags = input.u8(), full = hhea.readUInt16BE(34), count = xMins.length;
  const widths = Array.from({ length: full }, () => input.u16());
  const bearings = Array.from({ length: count }, (_, i) => (flags & (i < full ? 1 : 2) ? xMins[i] : input.i16()));
  const out = Buffer.alloc(full * 4 + (count - full) * 2);
  bearings.forEach((value, i) => {
    if (i < full) { out.writeUInt16BE(widths[i], i * 4); out.writeInt16BE(value, i * 4 + 2); }
    else out.writeInt16BE(value, full * 4 + (i - full) * 2);
  });
  return out;
}

function checksum(data) {
  let sum = 0;
  const whole = data.length & ~3;
  for (let i = 0; i < whole; i += 4) sum = (sum + data.readUInt32BE(i)) >>> 0;
  if (whole < data.length) { const rest = Buffer.alloc(4); data.copy(rest, 0, whole); sum = (sum + rest.readUInt32BE(0)) >>> 0; }
  return sum;
}

/** WOFF2 파일 하나를 같은 내용의 SFNT(TTF)로 푼다. */
function decompress(file) {
  const input = reader(file);
  if (input.u32() !== 0x774f4632) throw new Error('WOFF2 파일이 아닙니다.');
  const flavor = input.u32();
  if (flavor === 0x74746366) throw new Error('글꼴 모음(TTC)은 풀지 않습니다.');
  input.u32();
  const count = input.u16();
  input.bytes(6);
  const packed = input.u32();
  input.bytes(24);
  const entries = [];
  for (let i = 0; i < count; i++) {
    const flags = input.u8(), known = flags & 0x3f, version = flags >> 6;
    const tag = known === 63 ? input.bytes(4).toString('latin1') : tags[known];
    const size = input.base128();
    const changed = tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0;
    entries.push({ tag, changed, size: changed ? input.base128() : size });
  }
  const stream = reader(zlib.brotliDecompressSync(input.bytes(packed)));
  const tables = new Map(), changed = new Set();
  for (const entry of entries) { tables.set(entry.tag, stream.bytes(entry.size)); if (entry.changed) changed.add(entry.tag); }
  if (changed.has('glyf')) {
    const { glyf, loca, xMins } = restoreGlyphs(tables.get('glyf'));
    tables.set('glyf', glyf);
    tables.set('loca', loca);
    if (changed.has('hmtx')) tables.set('hmtx', restoreMetrics(tables.get('hmtx'), tables.get('hhea'), xMins));
  }
  for (const tag of changed) if (!['glyf', 'loca', 'hmtx'].includes(tag) || !changed.has('glyf')) throw new Error('모르는 변환입니다: ' + tag);

  const sorted = [...tables].sort(([a], [b]) => (a < b ? -1 : 1));
  const power = 2 ** Math.floor(Math.log2(count));
  const directory = Buffer.alloc(12 + count * 16);
  directory.writeUInt32BE(flavor, 0);
  directory.writeUInt16BE(count, 4);
  directory.writeUInt16BE(power * 16, 6);
  directory.writeUInt16BE(Math.log2(power), 8);
  directory.writeUInt16BE((count - power) * 16, 10);
  const head = Buffer.from(tables.get('head'));
  head.writeUInt32BE(0, 8);
  const parts = [directory];
  let offset = directory.length;
  sorted.forEach(([tag, data], i) => {
    if (tag === 'head') data = head;
    const at = 12 + i * 16;
    directory.write(tag, at, 'latin1');
    directory.writeUInt32BE(checksum(data), at + 4);
    directory.writeUInt32BE(offset, at + 8);
    directory.writeUInt32BE(data.length, at + 12);
    const pad = (4 - data.length % 4) % 4;
    parts.push(data, Buffer.alloc(pad));
    offset += data.length + pad;
  });
  head.writeUInt32BE((0xb1b0afba - parts.reduce((sum, part) => (sum + checksum(part)) >>> 0, 0)) >>> 0, 8);
  return Buffer.concat(parts);
}

/** 바뀐 글꼴만 다시 푼다. 임시 파일에 쓰고 바꿔 반쪽 파일을 남기지 않는다. */
function buildFonts() {
  fs.mkdirSync(outdir, { recursive: true });
  const built = [];
  for (const name of names) {
    const from = path.join(source, name + '.woff2'), to = path.join(outdir, name + '.ttf');
    const made = fs.statSync(to, { throwIfNoEntry: false });
    if (made?.size && made.mtimeMs >= Math.max(fs.statSync(from).mtimeMs, fs.statSync(__filename).mtimeMs)) continue;
    const temporary = to + '.' + process.pid + '.tmp';
    fs.writeFileSync(temporary, decompress(fs.readFileSync(from)));
    fs.renameSync(temporary, to);
    built.push(name);
  }
  return built;
}

if (require.main === module) {
  const built = buildFonts();
  if (built.length) console.log('글꼴 준비: ' + built.join(', '));
}

module.exports = { buildFonts, decompress, names };
