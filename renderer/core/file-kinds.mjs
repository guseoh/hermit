// F1 파일 종류 판정(순수 함수). 확장자로 먼저 정하고, main이 앞부분 바이트(magic)로 다시 확인한다(둘이 다르면 magic).
// 종류마다 여는 보기가 정해진다: image·svg·audio·video·binary → media-view, pdf → pdf-view, table → table-view,
// markdown·text → 기존 소스 탭. main(files.cjs)에도 같은 표의 mime이 있다(바이트 IPC가 쓴다).

export const KINDS = ['image', 'svg', 'pdf', 'audio', 'video', 'table', 'markdown', 'text', 'binary'];

const extensionKinds = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'avif'],
  svg: ['svg'],
  pdf: ['pdf'],
  audio: ['mp3', 'wav', 'ogg', 'm4a', 'flac'],
  video: ['mp4', 'webm'],
  table: ['csv', 'tsv'],
  markdown: ['md', 'markdown'],
  // 확장자만으로 바이너리가 확실한 것. 나머지 모르는 확장자는 텍스트로 열어 보고, main이 NUL 바이트로 바이너리를 가린다.
  binary: ['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'odt', 'ods', 'odp', 'hwp', 'hwpx', 'zip', '7z', 'rar', 'gz', 'tgz', 'bz2', 'xz', 'tar', 'jar', 'war',
    'exe', 'dll', 'msi', 'sys', 'so', 'dylib', 'o', 'obj', 'lib', 'a', 'class', 'pyc', 'wasm', 'bin', 'dat', 'db', 'sqlite', 'sqlite3', 'pdb', 'iso', 'img', 'dmg',
    'woff', 'woff2', 'ttf', 'otf', 'eot', 'psd', 'ai', 'sketch', 'fig', 'tif', 'tiff', 'heic', 'raw', 'mov', 'mkv', 'avi', 'wmv', 'flv', 'm4v', 'aac', 'wma', 'opus', 'mid', 'midi',
    'node', 'pak', 'asar', 'blend', 'fbx', 'glb', 'npy', 'npz', 'parquet', 'pkl', 'h5', 'onnx', 'pt', 'safetensors']
};
const byExtension = new Map(Object.entries(extensionKinds).flatMap(([kind, list]) => list.map(ext => [ext, kind])));

// 종류별 탭 아이콘(Lucide). icons.js에 같은 이름이 있다.
export const KIND_ICONS = { image: 'image', svg: 'image', pdf: 'file-text', audio: 'file-audio', video: 'file-video', table: 'table', markdown: 'files', text: 'files', binary: 'file' };

// 종류별 이름(정보 줄·메타 카드).
export const KIND_LABELS = { image: '이미지', svg: 'SVG', pdf: 'PDF', audio: '오디오', video: '비디오', table: '표', markdown: 'Markdown', text: '텍스트', binary: '바이너리' };

// F2 크기 상한(바이트). 넘으면 메타 정보와 [외부 앱으로 열기]만 보여 준다. 16진수 보기는 앞 64KB만 읽는다.
export const SIZE_LIMITS = { image: 30 << 20, svg: 30 << 20, pdf: 50 << 20, audio: 100 << 20, video: 100 << 20, table: 2 << 20, markdown: 2 << 20, text: 2 << 20, binary: 64 << 10 };
export const HEX_LIMIT = 64 << 10;

export function extensionOf(path) {
  const name = String(path ?? '').split(/[\\/]/).at(-1) ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

// 확장자만으로 판정한다. 모르는 확장자(와 확장자 없음)는 text: 소스 탭이 열어 보고 바이너리면 binary 보기로 넘긴다.
export function kindFromPath(path) {
  return byExtension.get(extensionOf(path)) ?? 'text';
}

// 소스 탭(기존 텍스트 보기)으로 여는 종류인가.
export const isTextKind = kind => kind === 'text' || kind === 'markdown';

// 확장자 판정과 main의 magic 판정을 합친다. magic이 무엇인지 알면 그것을 따른다.
// magic이 모르는 형식이면: NUL 바이트가 있으면 바이너리 계열(확장자가 미디어면 그대로), 없으면 텍스트 계열(확장자가 텍스트 계열이면 그대로).
export function resolveKind(extensionKind, magic, hasNul) {
  if (magic && KINDS.includes(magic)) return magic;
  const ext = KINDS.includes(extensionKind) ? extensionKind : 'text';
  const textual = ['svg', 'table', 'markdown', 'text'];
  if (hasNul) return textual.includes(ext) ? 'binary' : ext;
  return textual.includes(ext) ? ext : ext === 'binary' ? 'binary' : 'text';
}

// 사람이 읽는 크기(정보 줄).
export function formatBytes(size) {
  const value = Number(size);
  if (!Number.isFinite(value) || value < 0) return '';
  if (value < 1024) return value + ' B';
  if (value < 1024 * 1024) return (value / 1024).toFixed(value < 10 * 1024 ? 1 : 0).replace(/\.0$/, '') + ' KB';
  return (value / 1024 / 1024).toFixed(1).replace(/\.0$/, '') + ' MB';
}

// F8 16진수 보기: 줄마다 "오프셋  16바이트  |글자|". 인쇄 가능한 ASCII만 글자로, 나머지는 점.
export function hexLines(bytes, start = 0) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
  const lines = [];
  for (let offset = 0; offset < data.length; offset += 16) {
    const chunk = data.subarray(offset, offset + 16);
    const hex = [...chunk].map(byte => byte.toString(16).padStart(2, '0'));
    const left = hex.slice(0, 8).join(' ');
    const right = hex.slice(8).join(' ');
    const ascii = [...chunk].map(byte => byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : '.').join('');
    lines.push((start + offset).toString(16).padStart(8, '0') + '  ' + (left + (right ? '  ' + right : '')).padEnd(48 + 1) + ' |' + ascii + '|');
  }
  return lines;
}

// 재생 시간(초) → "1:05" 또는 "1:02:03".
export function formatDuration(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value < 0) return '';
  const total = Math.round(value);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + s : m + ':' + s;
}

if (typeof window !== 'undefined') {
  window.hermitFileKinds = { KINDS, KIND_ICONS, KIND_LABELS, SIZE_LIMITS, HEX_LIMIT, extensionOf, kindFromPath, isTextKind, resolveKind, formatBytes, hexLines, formatDuration };
}
