// 파일 탐색·내용 검색: 작업 폴더 안의 폴더 목록(펼칠 때마다 한 단계씩)과 텍스트 검색.
// 검색은 PATH의 rg → Codex에 들어 있는 rg.exe → git grep 순서로 쓴다. 작업 폴더 밖 경로는 받지 않는다.
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');

const maxEntries = 2000;
const maxMatches = 500;
const searchTimeoutMs = 15000;

async function resolveRoot(root) {
  const real = await fs.realpath(path.resolve(String(root)));
  if (!(await fs.stat(real)).isDirectory()) throw new Error('작업 폴더를 찾을 수 없습니다.');
  return real;
}

function inside(root, relative) {
  const target = path.resolve(root, String(relative ?? ''));
  const rel = path.relative(root, target);
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new Error('작업 폴더 밖의 경로입니다.');
  if (rel.split(path.sep).some(part => part.toLowerCase() === '.git')) throw new Error('.git 폴더는 열 수 없습니다.');
  return { target, rel };
}

// Git이 무시하는 항목을 표시한다(흐리게 보여 주려고). Git 저장소가 아니면 아무것도 표시하지 않는다.
async function ignoredSet(root, relatives) {
  if (!relatives.length) return new Set();
  return new Promise(resolve => {
    const child = execFile('git', ['-C', root, 'check-ignore', '--stdin', '-z'], { windowsHide: true, maxBuffer: 4 << 20, timeout: 8000 },
      (error, stdout) => resolve(new Set(String(stdout ?? '').split('\0').filter(Boolean).map(item => item.replace(/\\/g, '/')))));
    child.stdin.end(relatives.join('\0') + '\0');
  });
}

async function listDirectory(root, relative = '') {
  const base = await resolveRoot(root);
  const { target, rel } = inside(base, relative);
  const entries = (await fs.readdir(target, { withFileTypes: true }))
    .filter(entry => entry.name !== '.git' && (entry.isDirectory() || entry.isFile() || entry.isSymbolicLink()))
    .slice(0, maxEntries);
  const items = entries.map(entry => {
    const itemPath = (rel ? rel.split(path.sep).join('/') + '/' : '') + entry.name;
    return { name: entry.name, path: itemPath, dir: entry.isDirectory(), ignored: false };
  });
  const ignored = await ignoredSet(base, items.map(item => item.path + (item.dir ? '/' : '')));
  for (const item of items) item.ignored = ignored.has(item.path) || ignored.has(item.path + '/');
  items.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' }));
  return { path: rel.split(path.sep).join('/'), entries: items, truncated: entries.length >= maxEntries };
}

let rgPath;
function findRipgrep() {
  if (rgPath !== undefined) return rgPath;
  rgPath = null;
  const dirs = String(process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, process.platform === 'win32' ? 'rg.exe' : 'rg');
    if (fsSync.existsSync(candidate)) return (rgPath = candidate);
  }
  // Codex CLI(npm 전역 설치)에 함께 들어 있는 rg.exe
  if (process.platform === 'win32') {
    const roots = [process.env.APPDATA && path.join(process.env.APPDATA, 'npm', 'node_modules', '@openai', 'codex', 'node_modules', '@openai')].filter(Boolean);
    for (const scope of roots) {
      let packages = [];
      try { packages = fsSync.readdirSync(scope).filter(name => name.startsWith('codex-win32')); } catch { continue; }
      for (const name of packages) {
        const vendor = path.join(scope, name, 'vendor');
        let triples = [];
        try { triples = fsSync.readdirSync(vendor); } catch { continue; }
        for (const triple of triples) {
          const candidate = path.join(vendor, triple, 'codex-path', 'rg.exe');
          if (fsSync.existsSync(candidate)) return (rgPath = candidate);
        }
      }
    }
  }
  return rgPath;
}

function runLines(command, args, cwd, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let buffer = '';
    let stopped = false;
    let stderr = '';
    let received = 0;
    const stop = () => { if (!stopped) { stopped = true; child.kill(); } };
    const timer = setTimeout(stop, searchTimeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, '');
        buffer = buffer.slice(index + 1);
        received++;
        if (!stopped && onLine(line) === false) stop();
      }
    });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (!stopped && buffer && onLine(buffer.replace(/\r$/, '')) === false) stopped = true;
      // rg·git grep은 일치가 없으면 1로 끝난다. 잠긴 파일처럼 일부만 못 읽으면 2로 끝나도 찾은 결과는 쓴다.
      if (!stopped && code !== 0 && code !== 1 && !received) reject(new Error(stderr.trim() || '검색하지 못했습니다.'));
      else resolve({ stopped, warning: code !== 0 && code !== 1 && !stopped ? stderr.trim().split('\n')[0] : undefined });
    });
  });
}

async function searchText(root, query, options = {}) {
  const base = await resolveRoot(root);
  const text = String(query ?? '');
  if (!text.trim()) return { engine: null, matches: [], truncated: false };
  if (text.length > 500) throw new Error('검색어가 너무 깁니다.');
  const regex = options.regex === true;
  const caseSensitive = options.caseSensitive === true;
  const matches = [];
  const add = match => {
    matches.push({ ...match, text: match.text.length > 300 ? match.text.slice(0, 300) + '…' : match.text });
    return matches.length < maxMatches;
  };
  const rg = options.engine === 'git' ? null : findRipgrep();
  if (rg) {
    const args = ['--json', '--max-count', '100', '--max-columns', '400', '--max-filesize', '2M', caseSensitive ? '--case-sensitive' : '--ignore-case'];
    if (!regex) args.push('--fixed-strings');
    args.push('--', text, '.');
    const result = await runLines(rg, args, base, line => {
      let event;
      try { event = JSON.parse(line); } catch { return true; }
      if (event.type !== 'match') return true;
      const data = event.data;
      const file = String(data.path?.text ?? '').replace(/^\.[\\/]/, '').replace(/\\/g, '/');
      const lineText = String(data.lines?.text ?? '').replace(/\r?\n$/, '');
      const column = (data.submatches?.[0]?.start ?? 0) + 1;
      return add({ path: file, line: data.line_number, column, text: lineText });
    });
    return { engine: 'rg', matches, truncated: result.stopped, warning: result.warning };
  }
  const parseGitLine = line => {
    const match = /^(.+?):(\d+):(\d+):(.*)$/.exec(line);
    if (!match) return true;
    return add({ path: match[1].replace(/\\/g, '/'), line: Number(match[2]), column: Number(match[3]), text: match[4] });
  };
  const runGit = noIndex => {
    const args = ['-C', base, 'grep', '-n', '--column', '-I', ...(noIndex ? ['--no-index'] : ['--untracked', '--full-name']), '--no-color', regex ? '-E' : '-F'];
    if (!caseSensitive) args.push('-i');
    args.push('-e', text);
    return runLines('git', args, base, parseGitLine);
  };
  let result;
  try {
    result = await runGit(false);
  } catch (error) {
    if (!/not a git repository/i.test(String(error?.message ?? ''))) throw error;
    matches.length = 0;
    result = await runGit(true);
  }
  return { engine: 'git', matches, truncated: result.stopped, warning: result.warning };
}

// 소스 탭에 띄울 텍스트 파일(2MB 이하, 바이너리 아님).
async function readText(root, relative) {
  const base = await resolveRoot(root);
  const { target, rel } = inside(base, relative);
  const real = await fs.realpath(target);
  inside(base, path.relative(base, real));
  const stat = await fs.stat(real);
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error('2MB 이하 텍스트 파일만 열 수 있습니다.');
  const bytes = await fs.readFile(real);
  if (bytes.includes(0)) throw new Error('바이너리 파일입니다.');
  const text = bytes.toString('utf8');
  // UTF-8이 아니면 깨진 글자로 읽힌다. 그대로 저장하면 원문을 잃으므로 고칠 수 없다고 알린다.
  return { path: rel.split(path.sep).join('/'), text, ...(Buffer.from(text, 'utf8').equals(bytes) ? {} : { utf8: false }) };
}

const lf = text => text.replace(/\r\n/g, '\n');
/**
 * 작업 폴더 안의 Markdown을 고쳐 쓴다. base는 편집을 시작할 때 읽은 글이다.
 * 그 사이 파일이 바뀌었으면(에이전트가 고쳤거나 지웠으면) 쓰지 않고 지금 글을 돌려준다. 줄 끝(CRLF·LF)은 파일의 것을 따른다.
 */
async function writeMarkdown(root, relative, text, { base: read = '' } = {}) {
  const folder = await resolveRoot(root);
  const { target } = inside(folder, relative);
  if (!/\.(md|markdown)$/i.test(target)) throw new Error('Markdown 파일만 고칠 수 있습니다.');
  if (typeof text !== 'string' || Buffer.byteLength(text) > 2 * 1024 * 1024) throw new Error('2MB 이하의 글만 저장할 수 있습니다.');
  const real = await fs.realpath(target).catch(() => null);
  if (!real) throw new Error('파일이 없습니다. 지워졌거나 옮겨졌습니다.');
  inside(folder, path.relative(folder, real)); // 바로 가기가 폴더 밖을 가리키면 막는다
  if (!/\.(md|markdown)$/i.test(real)) throw new Error('Markdown 파일만 고칠 수 있습니다.');
  const now = await readText(root, relative);
  if (now.utf8 === false) throw new Error('UTF-8이 아닌 파일은 고칠 수 없습니다.');
  if (lf(now.text) !== lf(String(read))) return { conflict: true, text: now.text };
  const crlf = (now.text.match(/\r\n/g) ?? []).length, all = (now.text.match(/\n/g) ?? []).length;
  const next = crlf * 2 > all ? lf(text).replace(/\n/g, '\r\n') : lf(text);
  if (next === now.text) return { conflict: false, text: next };
  const temp = `${real}.hermit-${process.pid}-${Date.now()}.tmp`;
  try { await fs.writeFile(temp, next, 'utf8'); await fs.rename(temp, real); }
  catch (error) { await fs.rm(temp, { force: true }).catch(() => {}); throw error; }
  return { conflict: false, text: next };
}

// ── F2 바이트 읽기(files-read-bytes, git-blob 공용) ─────────────────────────────
// 종류는 확장자로 먼저 정하고 앞부분 바이트(magic)로 다시 확인한다(다르면 magic). 표는 renderer/core/file-kinds.mjs와 같다.
// 결과: { bytes, mime, size, mtime, kind, path }. 상한을 넘으면 bytes 없이 tooLarge(메타 정보만). head면 앞부분만 읽는다(16진수 보기).
const MB = 1024 * 1024;
const kindLimits = { image: 30 * MB, svg: 30 * MB, pdf: 50 * MB, audio: 100 * MB, video: 100 * MB, table: 2 * MB, markdown: 2 * MB, text: 2 * MB, binary: 64 * 1024 };
const extensionMimes = {
  png: ['image', 'image/png'], jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'], gif: ['image', 'image/gif'], webp: ['image', 'image/webp'],
  bmp: ['image', 'image/bmp'], ico: ['image', 'image/x-icon'], avif: ['image', 'image/avif'], svg: ['svg', 'image/svg+xml'], pdf: ['pdf', 'application/pdf'],
  mp3: ['audio', 'audio/mpeg'], wav: ['audio', 'audio/wav'], ogg: ['audio', 'audio/ogg'], m4a: ['audio', 'audio/mp4'], flac: ['audio', 'audio/flac'],
  mp4: ['video', 'video/mp4'], webm: ['video', 'video/webm'], csv: ['table', 'text/csv'], tsv: ['table', 'text/tab-separated-values'],
  md: ['markdown', 'text/markdown'], markdown: ['markdown', 'text/markdown']
};
const binaryExtensions = new Set(['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'odt', 'ods', 'odp', 'hwp', 'hwpx', 'zip', '7z', 'rar', 'gz', 'tgz', 'bz2', 'xz', 'tar', 'jar', 'war',
  'exe', 'dll', 'msi', 'sys', 'so', 'dylib', 'o', 'obj', 'lib', 'a', 'class', 'pyc', 'wasm', 'bin', 'dat', 'db', 'sqlite', 'sqlite3', 'pdb', 'iso', 'img', 'dmg',
  'woff', 'woff2', 'ttf', 'otf', 'eot', 'psd', 'ai', 'sketch', 'fig', 'tif', 'tiff', 'heic', 'raw', 'mov', 'mkv', 'avi', 'wmv', 'flv', 'm4v', 'aac', 'wma', 'opus', 'mid', 'midi',
  'node', 'pak', 'asar', 'blend', 'fbx', 'glb', 'npy', 'npz', 'parquet', 'pkl', 'h5', 'onnx', 'pt', 'safetensors']);

function extensionKind(name) {
  const ext = path.extname(String(name ?? '')).slice(1).toLowerCase();
  if (Object.hasOwn(extensionMimes, ext)) return { kind: extensionMimes[ext][0], mime: extensionMimes[ext][1] };
  return binaryExtensions.has(ext) ? { kind: 'binary', mime: 'application/octet-stream' } : { kind: 'text', mime: 'text/plain' };
}

// 앞부분 바이트로 아는 형식을 찾는다. 모르면 null.
function magicKind(head) {
  const b = Buffer.isBuffer(head) ? head : Buffer.from(head ?? []);
  const at = (offset, text) => b.length >= offset + text.length && b.toString('latin1', offset, offset + text.length) === text;
  const bytes = (offset, list) => b.length >= offset + list.length && list.every((value, index) => b[offset + index] === value);
  if (bytes(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: 'image', mime: 'image/png', label: 'PNG' };
  if (bytes(0, [0xff, 0xd8, 0xff])) return { kind: 'image', mime: 'image/jpeg', label: 'JPEG' };
  if (at(0, 'GIF87a') || at(0, 'GIF89a')) return { kind: 'image', mime: 'image/gif', label: 'GIF' };
  if (at(0, 'RIFF') && at(8, 'WEBP')) return { kind: 'image', mime: 'image/webp', label: 'WebP' };
  if (at(0, 'RIFF') && at(8, 'WAVE')) return { kind: 'audio', mime: 'audio/wav', label: 'WAV' };
  if (at(0, 'RIFF') && at(8, 'AVI ')) return { kind: 'binary', mime: 'video/x-msvideo', label: 'AVI' };
  if (at(0, 'BM') && b.length >= 26 && b.readUInt32LE(2) > 0 && b[14] >= 12 && b[15] === 0) return { kind: 'image', mime: 'image/bmp', label: 'BMP' };
  if (bytes(0, [0, 0, 1, 0]) && b.length >= 6 && b.readUInt16LE(4) > 0) return { kind: 'image', mime: 'image/x-icon', label: 'ICO' };
  if (at(0, '%PDF-')) return { kind: 'pdf', mime: 'application/pdf', label: 'PDF' };
  if (at(0, 'ID3') || (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0)) return { kind: 'audio', mime: 'audio/mpeg', label: 'MP3' };
  if (at(0, 'OggS')) return { kind: 'audio', mime: 'audio/ogg', label: 'Ogg' };
  if (at(0, 'fLaC')) return { kind: 'audio', mime: 'audio/flac', label: 'FLAC' };
  if (at(4, 'ftyp')) {
    const brand = b.toString('latin1', 8, 12);
    if (/^(avif|avis)$/.test(brand)) return { kind: 'image', mime: 'image/avif', label: 'AVIF' };
    if (/^(heic|heix|mif1|msf1)$/.test(brand)) return { kind: 'binary', mime: 'image/heic', label: 'HEIC' };
    if (/^qt {2}$/.test(brand)) return { kind: 'binary', mime: 'video/quicktime', label: 'QuickTime' };
    if (/^M4A |^M4B /.test(brand)) return { kind: 'audio', mime: 'audio/mp4', label: 'M4A' };
    return { kind: 'video', mime: 'video/mp4', label: 'MP4' };
  }
  if (bytes(0, [0x1a, 0x45, 0xdf, 0xa3])) {
    // EBML: webm이면 재생, Matroska(mkv)는 Chromium이 못 여는 경우가 많아 메타 정보만.
    return b.includes(Buffer.from('webm')) ? { kind: 'video', mime: 'video/webm', label: 'WebM' } : { kind: 'binary', mime: 'video/x-matroska', label: 'Matroska' };
  }
  if (at(0, 'PK\x03\x04') || at(0, 'PK\x05\x06')) {
    const label = b.includes(Buffer.from('word/')) ? 'Word 문서(ZIP)' : b.includes(Buffer.from('xl/')) ? 'Excel 문서(ZIP)' : b.includes(Buffer.from('ppt/')) ? 'PowerPoint 문서(ZIP)' : 'ZIP';
    return { kind: 'binary', mime: 'application/zip', label };
  }
  if (bytes(0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return { kind: 'binary', mime: 'application/x-ole-storage', label: 'OLE 문서(옛 Office·HWP)' };
  if (at(0, 'MZ')) return { kind: 'binary', mime: 'application/vnd.microsoft.portable-executable', label: '실행 파일(PE)' };
  if (bytes(0, [0x7f, 0x45, 0x4c, 0x46])) return { kind: 'binary', mime: 'application/x-elf', label: 'ELF' };
  if (bytes(0, [0x1f, 0x8b])) return { kind: 'binary', mime: 'application/gzip', label: 'gzip' };
  if (at(0, '7z\xbc\xaf\x27\x1c')) return { kind: 'binary', mime: 'application/x-7z-compressed', label: '7z' };
  if (at(0, 'Rar!')) return { kind: 'binary', mime: 'application/vnd.rar', label: 'RAR' };
  if (at(0, 'SQLite format 3')) return { kind: 'binary', mime: 'application/vnd.sqlite3', label: 'SQLite' };
  if (bytes(0, [0, 0x61, 0x73, 0x6d])) return { kind: 'binary', mime: 'application/wasm', label: 'WebAssembly' };
  if (at(0, 'wOFF') || at(0, 'wOF2')) return { kind: 'binary', mime: 'font/woff', label: 'WOFF' };
  return null;
}

// 확장자 판정과 magic을 합친다(renderer/core/file-kinds.mjs resolveKind와 같은 규칙).
function sniffKind(name, head) {
  const byExt = extensionKind(name);
  const magic = magicKind(head);
  const sample = Buffer.from(head ?? []).subarray(0, 8000);
  const lfs = !magic && sample.length < 1024 && sample.toString('latin1').startsWith('version https://git-lfs.github.com/spec/');
  if (magic) return { kind: magic.kind, mime: magic.mime, label: magic.label, lfs: false };
  const textual = ['svg', 'table', 'markdown', 'text'];
  if (sample.includes(0)) return textual.includes(byExt.kind) ? { kind: 'binary', mime: 'application/octet-stream', lfs } : { ...byExt, lfs };
  if (textual.includes(byExt.kind) || byExt.kind === 'binary') return { ...byExt, lfs };
  // 확장자는 이미지·PDF·미디어인데 형식을 알아볼 수 없고 NUL도 없다: 텍스트로 본다(LFS 포인터가 대표적).
  return { kind: 'text', mime: 'text/plain', lfs };
}

// 바이트 읽기 옵션: 예전 호출(세 번째 인자가 'image')도 받는다(C9 Markdown 이미지).
function byteOptions(options) {
  if (typeof options === 'string') return { expect: options };
  const source = options && typeof options === 'object' ? options : {};
  const maxBytes = Number.isSafeInteger(source.maxBytes) && source.maxBytes >= 0 ? source.maxBytes : null;
  return { maxBytes, head: source.head === true, expect: typeof source.expect === 'string' ? source.expect : null };
}

// 이미 읽은(또는 앞부분만 읽은) 바이트에 판정과 상한을 적용해 결과를 만든다.
function byteResult(name, size, mtime, head, readAll, options) {
  const { maxBytes, head: headOnly, expect } = byteOptions(options);
  const sniffed = sniffKind(name, head);
  // C9 호환: 'image'를 기대한 호출은 이미지·SVG만 받는다.
  if (expect === 'image' && sniffed.kind !== 'image' && sniffed.kind !== 'svg') throw new Error('이 종류로 열 수 없는 파일입니다.');
  if (expect && expect !== 'image') throw new Error('알 수 없는 파일 종류입니다.');
  const limit = Math.min(kindLimits[sniffed.kind] ?? kindLimits.binary, maxBytes ?? Infinity);
  const base = { path: name, kind: sniffed.kind, mime: sniffed.mime, label: sniffed.label ?? null, lfs: sniffed.lfs, size, mtime };
  // 바이너리(F8)는 늘 앞부분(16진수 보기 64KB)만 읽는다. 상한 초과로 메타만 돌려줄 일이 없다.
  if (headOnly || sniffed.kind === 'binary') return readAll(Math.min(size, limit)).then(bytes => ({ ...base, bytes, truncated: bytes.length < size }));
  if (size > limit) {
    if (expect === 'image') throw new Error(`${Math.round(limit / MB)}MB보다 큰 파일은 열 수 없습니다.`);
    return Promise.resolve({ ...base, bytes: null, tooLarge: true, limit });
  }
  return readAll(size).then(bytes => ({ ...base, bytes, truncated: false }));
}

async function readBytes(root, relative, options) {
  const base = await resolveRoot(root);
  const { target, rel } = inside(base, relative);
  const real = await fs.realpath(target);
  inside(base, path.relative(base, real));
  const stat = await fs.stat(real);
  if (!stat.isFile()) throw new Error('파일을 찾을 수 없습니다.');
  const handle = await fs.open(real, 'r');
  try {
    const readHead = async count => {
      const buffer = Buffer.alloc(Math.max(0, Math.min(count, stat.size)));
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      return buffer.subarray(0, offset);
    };
    const head = await readHead(8192);
    return await byteResult(rel.split(path.sep).join('/'), stat.size, stat.mtimeMs, head, readHead, options);
  } finally { await handle.close(); }
}

// 외부 앱으로 열기: 실행되는 형식(스크립트·실행 파일·바로 가기)은 열지 않는다. 기본 앱이 곧 실행이기 때문이다.
const runnableExtensions = new Set(['exe', 'com', 'bat', 'cmd', 'ps1', 'psm1', 'psd1', 'vbs', 'vbe', 'js', 'jse', 'mjs', 'cjs', 'wsf', 'wsh', 'msi', 'msp', 'mst', 'scr',
  'lnk', 'hta', 'cpl', 'reg', 'jar', 'appref-ms', 'url', 'pif', 'application', 'gadget', 'msc', 'scf', 'inf', 'sys', 'dll', 'appx', 'msix', 'appxbundle', 'msixbundle', 'settingcontent-ms', 'library-ms', 'xll', 'chm']);
function canOpenExternally(name) {
  const ext = path.extname(String(name ?? '')).slice(1).toLowerCase();
  return !runnableExtensions.has(ext);
}

// 외부 편집기로 열 파일의 절대 경로(작업 폴더 안만).
async function resolveFile(root, relative) {
  const base = await resolveRoot(root);
  const { target } = inside(base, relative);
  const real = await fs.realpath(target);
  inside(base, path.relative(base, real));
  if (!(await fs.stat(real)).isFile()) throw new Error('파일을 찾을 수 없습니다.');
  return real;
}

module.exports = { listDirectory, searchText, readText, writeMarkdown, readBytes, byteResult, sniffKind, magicKind, extensionKind, kindLimits, canOpenExternally, resolveFile, findRipgrep, maxMatches };
