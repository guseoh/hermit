// T01 의존 관계 지도: 코드에서 IPC 채널·저장 키·단축키·에이전트 훅을 뽑아 docs/design/hermit-call-map.md의
// 자동 생성 구역을 만든다. 손으로 쓴 제보별 호출 경로·책임·중복 표는 같은 문서의 앞부분에 둔다.
//   node scripts/call-map.cjs          → 문서 자동 구역 갱신
//   require('./scripts/call-map.cjs')  → { collect, render } (시험이 최신 여부와 미연결 채널을 검사)
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const doc = path.join(root, 'docs', 'design', 'hermit-call-map.md');
const BEGIN = '<!-- call-map:begin (scripts/call-map.cjs가 생성 · 손으로 고치지 않는다) -->';
const END = '<!-- call-map:end -->';

const read = file => fs.readFileSync(path.join(root, file), 'utf8');
function files(dir, test) {
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...files(rel, test));
    else if (test(entry.name)) out.push(rel);
  }
  return out;
}

const rendererFiles = () => [...fs.readdirSync(root).filter(name => /\.js$/.test(name) && !/^(main|preload)\./.test(name)), ...files('renderer', name => /\.m?js$/.test(name))].sort();
const mainFiles = () => ['main.cjs', ...fs.readdirSync(root).filter(name => /\.cjs$/.test(name) && !['main.cjs', 'preload.cjs'].includes(name)), ...files('main', name => /\.cjs$/.test(name))].sort();

function collect() {
  const preload = read('preload.cjs');
  const channels = new Map();
  const touch = name => { if (!channels.has(name)) channels.set(name, { name, api: new Set(), kind: new Set(), handlers: new Set(), senders: new Set(), callers: new Set() }); return channels.get(name); };
  // preload: apiName: (...) => ipcRenderer.invoke('channel' / send / on
  for (const line of preload.split('\n')) {
    const api = /^\s*(\w+)\s*:/.exec(line)?.[1];
    for (const match of line.matchAll(/ipcRenderer\.(invoke|send|sendSync|on|once|removeListener)\(\s*'([^']+)'/g)) {
      const entry = touch(match[2]);
      entry.kind.add(match[1] === 'invoke' || match[1] === 'sendSync' ? 'invoke' : match[1] === 'send' ? 'send' : 'event');
      if (api) entry.api.add(api);
    }
  }
  for (const file of mainFiles()) {
    const text = read(file);
    for (const match of text.matchAll(/(?:\bhandle|ipcMain\.handle|ipcMain\.on|ipcMain\.once)\(\s*'([^']+)'/g)) if (channels.has(match[1]) || /ipcMain/.test(match[0])) touch(match[1]).handlers.add(file);
    for (const match of text.matchAll(/(?:webContents|sender|contents)\.send\(\s*'([^']+)'/g)) touch(match[1]).senders.add(file);
  }
  // 렌더러 호출처: api.<name>( 또는 workbench.<name>(
  const apiToChannel = new Map();
  for (const entry of channels.values()) for (const api of entry.api) apiToChannel.set(api, entry);
  for (const file of rendererFiles()) {
    const text = read(file);
    for (const match of text.matchAll(/\b(?:api|workbench)\??\.(\w+)\b/g)) apiToChannel.get(match[1])?.callers.add(file);
  }

  // 저장 키: localStorage에 쓰는 '...-v숫자' 형식 문자열(정의한 파일)과 그 키 상수를 읽고 쓰는 파일.
  const storage = new Map();
  for (const file of rendererFiles()) {
    const text = read(file);
    for (const match of text.matchAll(/['"`]((?:hermit|workbench|agent-workbench|powershell-workbench)[\w.:-]*-v\d+)\b/g)) {
      if (!storage.has(match[1])) storage.set(match[1], new Set());
      storage.get(match[1]).add(file);
    }
  }

  // 단축키: keybindings.js의 { id, group, label, keys, when }
  const keys = [...read('keybindings.js').matchAll(/\{\s*id:\s*'([^']+)',\s*group:\s*'([^']+)',\s*label:\s*'([^']+)',\s*keys:\s*'([^']*)',\s*when:\s*'([^']+)'/g)]
    .map(([, id, group, label, keyText, when]) => ({ id, group, label, keys: keyText, when }));

  // 에이전트 훅: agent-hooks.cjs의 events 표
  const hookTable = /const events = new Map\(\[([\s\S]*?)\]\);/.exec(read('agent-hooks.cjs'))?.[1] ?? '';
  const hooks = [...hookTable.matchAll(/\['([^']+)',\s*'([^']+)'\]/g)].map(([, event, state]) => ({ event, state }));

  // 상태 표지(OSC 777): prompt.ps1이 보내는 workbench-* 종류
  const markers = [...new Set([...read('prompt.ps1').matchAll(/\]777;(workbench-[\w-]+)/g)].map(match => match[1]))].sort();
  return { channels: [...channels.values()].sort((a, b) => a.name.localeCompare(b.name)), storage, keys, hooks, markers };
}

const list = set => [...set].sort().join(', ') || '—';
function render(data = collect()) {
  const lines = [BEGIN, '', `### IPC 채널 ${data.channels.length}개`, '',
    '|채널|종류|preload API|메인 처리|메인 발신|렌더러 호출처|', '|---|---|---|---|---|---|'];
  for (const entry of data.channels) {
    const callers = [...entry.callers].sort();
    lines.push(`|\`${entry.name}\`|${list(entry.kind)}|${list(entry.api)}|${list(entry.handlers)}|${list(entry.senders)}|${callers.length > 4 ? callers.slice(0, 4).join(', ') + ` 외 ${callers.length - 4}` : list(entry.callers)}|`);
  }
  lines.push('', `### 저장 키(localStorage) ${data.storage.size}개`, '', '|키|선언·사용 파일|', '|---|---|');
  for (const [key, where] of [...data.storage].sort((a, b) => a[0].localeCompare(b[0]))) lines.push(`|\`${key}\`|${list(where)}|`);
  lines.push('', `### 단축키 ${data.keys.length}개 (keybindings.js · 재지정 hermit-keybindings-v1)`, '', '|ID|묶음|이름|기본 키|터미널 포커스 조건|', '|---|---|---|---|---|');
  for (const key of data.keys) lines.push(`|\`${key.id}\`|${key.group}|${key.label}|${key.keys || '없음'}|${key.when}|`);
  lines.push('', '### 에이전트 훅(agent-hooks.cjs → onEvent)', '', '|훅 이벤트|화면 상태|', '|---|---|');
  for (const hook of data.hooks) lines.push(`|\`${hook.event}\`|${hook.state}|`);
  lines.push('', '### 셸 상태 표지(prompt.ps1 OSC 777 → renderer.js)', '', data.markers.map(name => '`' + name + '`').join(' · '), '', END);
  return lines.join('\n');
}

function update() {
  const text = fs.readFileSync(doc, 'utf8');
  const start = text.indexOf(BEGIN), end = text.indexOf(END);
  if (start < 0 || end < 0) throw new Error('문서에 call-map 표지가 없습니다.');
  const next = text.slice(0, start) + render() + text.slice(end + END.length);
  fs.writeFileSync(doc, next);
  return next !== text;
}

module.exports = { collect, render, update, doc, BEGIN, END };
if (require.main === module) console.log(update() ? '갱신함: ' + path.relative(root, doc) : '변경 없음');
