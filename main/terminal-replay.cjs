// 화면이 다시 떴을 때 살아 있는 터미널을 이어 보여 주기 위한 상태.
// 최근 출력(마지막 24KB)만 다시 쓰면, 그보다 앞에서 켠 모드(대체 화면·마우스 보고·괄호 붙여넣기)를 새 xterm이 모른다.
// 그래서 PTY 출력에서 DEC 모드를 따로 기억했다가 재생할 때 먼저 켠다.
const MODES = new Set([1, 6, 7, 25, 47, 1000, 1002, 1003, 1004, 1006, 1015, 1047, 1049, 2004]);
const DEFAULT_ON = new Set([7, 25]);
const ALT = [1049, 1047, 47];

// 기존 slice(-24576)과 같은 UTF-16 코드 단위로 보관한다. 읽을 때만 문자열로 복원한다.
function createTail() {
  const capacity = 24 * 1024;
  const buffer = Buffer.alloc(capacity * 2);
  let end = 0, size = 0;
  return {
    append(chunk) {
      if (chunk.length >= capacity) {
        buffer.write(chunk.slice(-capacity), 0, 'utf16le');
        end = 0;
        size = capacity;
        return;
      }
      const first = Math.min(chunk.length, capacity - end);
      buffer.write(chunk, end * 2, first * 2, 'utf16le');
      if (first < chunk.length) buffer.write(chunk.slice(first), 0, 'utf16le');
      end = (end + chunk.length) % capacity;
      size = Math.min(capacity, size + chunk.length);
    },
    read() {
      const prefix = size === capacity ? buffer.toString('utf16le', end * 2) : '';
      return prefix + buffer.toString('utf16le', 0, end * 2);
    }
  };
}

function createModes() { return { on: new Map(), carry: '' }; }

function trackModes(state, chunk) {
  if (!state.carry && !chunk.includes('\x1b')) return;
  const text = state.carry + chunk;
  if (text.includes('\x1bc')) state.on.clear();
  if (text.includes('\x1b[?')) {
    for (const match of text.matchAll(/\x1b\[\?([\d;]{1,64})([hl])/g)) {
      for (const mode of match[1].split(';').map(Number)) if (MODES.has(mode)) state.on.set(mode, match[2] === 'h');
    }
  }
  // 조각 경계에서 잘린 시퀀스는 다음 조각과 이어 본다.
  const escape = text.lastIndexOf('\x1b');
  state.carry = escape >= 0 && text.length - escape < 70 && /^\x1b(?:\[(?:\?[\d;]*)?)?$/.test(text.slice(escape)) ? text.slice(escape) : '';
}

const altMode = state => ALT.find(mode => state?.on.get(mode));
const fullScreen = state => altMode(state) !== undefined;

function replay(state, tail) {
  const alt = altMode(state);
  let modes = '';
  for (const [mode, on] of state.on) if (!ALT.includes(mode) && on !== DEFAULT_ON.has(mode)) modes += '\x1b[?' + mode + (on ? 'h' : 'l');
  let text = String(tail ?? '');
  if (alt) {
    // 대체 화면(전체 화면 TUI): 마지막으로 켠 뒤의 출력만. 화면은 크기를 바꿔 프로그램이 다시 그리게 한다.
    const start = text.lastIndexOf('\x1b[?' + alt + 'h');
    text = start >= 0 ? text.slice(start + ('\x1b[?' + alt + 'h').length) : fromLine(text);
    return '\x1b[?' + alt + 'h\x1b[2J\x1b[H' + text + modes;
  }
  return text + modes;
}
// 앞이 잘린 출력은 첫 줄(색·이동 시퀀스가 반쪽일 수 있음)을 버린다.
function fromLine(text) { const at = text.indexOf('\n'); return at >= 0 ? text.slice(at + 1) : text; }

module.exports = { createTail, createModes, trackModes, replay, fullScreen };
