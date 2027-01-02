// 외부 채팅(ChatGPT·Gemini 웹)과 오가기(계획 07.6, D10: 채팅을 앱 안에 넣지 않는다).
//  - 채팅으로 보내기: 터미널 선택·명령 결과·diff·노트를 프로젝트·브랜치·명령·종료 코드와 함께 Markdown 묶음으로 클립보드에 넣는다.
//    토큰·비밀번호로 보이는 값은 가린다. 설정에서 고른 채팅 주소를 기본 브라우저로 열 수 있다.
//  - 채팅에서 가져오기: 클립보드의 답에서 코드 블록을 골라 터미널(Enter 없이)이나 노트에 붙인다. 명령을 실행하지 않는다.
//  - 작업에 대화 연결: 작업마다 채팅 주소를 저장하고 다시 연다. 클립보드에 채팅 주소가 있으면 지금 작업에 연결할지 묻는다.
// 위쪽 export 함수는 DOM 없이 node --test로 검사한다.
import { SECRET_PATTERNS } from '../git/commit-secrets.mjs';
import { durationText } from './time-format.mjs';

export const chatTargets = {
  chatgpt: { name: 'ChatGPT', url: 'https://chatgpt.com/' },
  gemini: { name: 'Gemini', url: 'https://gemini.google.com/app' }
};
const chatHosts = ['chatgpt.com', 'chat.openai.com', 'gemini.google.com', 'claude.ai'];

// 비밀값으로 보이는 것을 가린다. 돌려주는 값: { text, masked(가린 개수) }.
export function maskSecrets(value) {
  let text = String(value ?? '');
  let masked = 0;
  // 가린 값. 같은 값이 다른 곳(오류 메시지가 되풀이한 명령줄 등)에 맥락 없이 다시 나와도 가린다.
  const found = new Set();
  const swap = (regex, replace) => { text = text.replace(regex, (...match) => { masked++; return replace(...match); }); };
  for (const rule of SECRET_PATTERNS) {
    if (rule.kind === '개인 키 헤더') {
      swap(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, () => '[가림: 개인 키]');
    } else swap(new RegExp(rule.regex.source, 'g'), match => { found.add(match); return '[가림: ' + rule.kind + ']'; });
  }
  swap(/\b(Bearer)\s+([A-Za-z0-9._~+/-]{16,}=*)/g, (_, word, token) => { found.add(token); return word + ' [가림]'; });
  swap(/\b([A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY)[A-Za-z0-9_]*)(\s*[=:]\s*)(["']?)([^\s"']{6,})\3/gi,
    (_, name, sep, quote, secret) => { found.add(secret); return name + sep + quote + '[가림]' + quote; });
  for (const secret of found) {
    if (secret.length < 8 || !text.includes(secret)) continue;
    masked++;
    text = text.split(secret).join('[가림]');
  }
  return { text, masked };
}

// 긴 출력은 앞 40줄과 끝부분을 남기고 가운데를 줄인다(채팅 입력 한도와 읽기 편의).
export function trimOutput(value, { maxLines = 160, maxChars = 12000, head = 40 } = {}) {
  let lines = String(value ?? '').replace(/\r\n/g, '\n').replace(/\s+$/, '').split('\n');
  if (lines.length > maxLines) {
    const tail = maxLines - head;
    lines = [...lines.slice(0, head), '… (' + (lines.length - maxLines) + '줄 생략) …', ...lines.slice(-tail)];
  }
  let text = lines.join('\n');
  if (text.length > maxChars) text = '… (앞부분 ' + (text.length - maxChars) + '자 생략) …\n' + text.slice(-maxChars);
  return text;
}

// 본문의 백틱 줄보다 긴 펜스를 고른다(본문에 ```가 있어도 블록이 깨지지 않게).
function fence(text) {
  const longest = Math.max(0, ...[...String(text).matchAll(/`{3,}/g)].map(match => match[0].length));
  return '`'.repeat(Math.max(3, longest + 1));
}

const seconds = ms => durationText(ms, { precise: true });

// Markdown 묶음. body는 코드 블록(lang)으로, note는 그 앞의 설명으로 들어간다.
export function chatBundle({ title, project, cwd, branch, command, ok, exitCode, duration, body, lang = 'text', note } = {}) {
  const lines = ['## ' + (title || 'Hermit에서 보냄')];
  if (project || cwd) lines.push('- 프로젝트: ' + [project, cwd ? '`' + cwd + '`' : ''].filter(Boolean).join(' '));
  if (branch) lines.push('- 브랜치: `' + branch + '`');
  if (command) lines.push('- 명령: `' + String(command).replace(/`/g, "'").split('\n')[0].slice(0, 300) + '`');
  if (ok !== undefined || Number.isInteger(exitCode)) {
    const result = ok === false ? '실패' : ok === true ? '성공' : '';
    const parts = [result, Number.isInteger(exitCode) ? '종료 코드 ' + exitCode : '', Number.isFinite(duration) ? seconds(duration) : ''].filter(Boolean);
    lines.push('- 결과: ' + parts.join(' · '));
  }
  if (note) lines.push('', String(note).trim());
  if (body != null && String(body).trim()) {
    const content = trimOutput(body);
    const marks = fence(content);
    lines.push('', marks + lang, content, marks);
  }
  return lines.join('\n') + '\n';
}

// 답에서 코드 블록을 꺼낸다. 없으면 빈 배열.
export function codeBlocks(value) {
  const text = String(value ?? '').replace(/\r\n/g, '\n');
  const blocks = [];
  const pattern = /^( {0,3})(`{3,}|~{3,})[ \t]*([^\n`]*)\n([\s\S]*?)\n\1\2[`~]*[ \t]*$/gm;
  for (const match of text.matchAll(pattern)) blocks.push({ lang: match[3].trim(), code: match[4] });
  return blocks;
}

// 채팅 대화 주소인지(http·https만). custom: 설정에 적은 사용자 지정 채팅 주소.
export function isChatUrl(value, custom = '') {
  let url;
  try { url = new URL(String(value ?? '').trim()); } catch { return false; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
  let customHost = '';
  try { customHost = custom ? new URL(custom).hostname : ''; } catch {}
  const host = url.hostname.toLowerCase();
  return chatHosts.some(name => host === name || host.endsWith('.' + name)) || (!!customHost && host === customHost.toLowerCase());
}

// 작업의 채팅 주소 목록에 더한다(같은 주소는 한 번, 최근 것이 앞, 최대 10개).
export function addChatLink(links, url, at = Date.now()) {
  const list = Array.isArray(links) ? links.filter(link => link && typeof link.url === 'string' && link.url !== url) : [];
  return [{ url, at }, ...list].slice(0, 10);
}

// 웹 채팅 왕복(설계 N-3): 보낸 뒤 돌아왔을 때 클립보드가 '답'으로 보이는가. 웹 화면은 건드리지 않고 복사한 글만 본다.
// 보낸 글 그대로·채팅 주소·짧은 글·30분이 지난 것은 답으로 보지 않는다.
export const REPLY_WINDOW = 30 * 60 * 1000;
export function isChatReply(value, trip, { now = Date.now(), custom = '' } = {}) {
  const text = String(value ?? '').trim();
  if (!trip || now - trip.at > REPLY_WINDOW || text.length < 20 || text.length > 200000) return false;
  return text !== trip.sent && text !== trip.offered && !isChatUrl(text, custom);
}

export const settingsKey = 'hermit-chat-v1';
export function normalizeSettings(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  let customUrl = '';
  try { if (typeof value.customUrl === 'string' && /^https?:$/.test(new URL(value.customUrl).protocol)) customUrl = value.customUrl.slice(0, 400); } catch {}
  return {
    target: ['chatgpt', 'gemini', 'custom'].includes(value.target) ? value.target : 'chatgpt',
    customUrl,
    openAfterCopy: value.openAfterCopy === true,
    detectLinks: value.detectLinks !== false
  };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let settings;
  try { settings = normalizeSettings(JSON.parse(localStorage.getItem(settingsKey) ?? 'null')); } catch { settings = normalizeSettings(null); }

  const targetUrl = () => settings.target === 'custom' ? settings.customUrl : chatTargets[settings.target]?.url;
  const targetName = () => settings.target === 'custom' ? '채팅' : chatTargets[settings.target]?.name ?? '채팅';
  const openTarget = () => { const url = targetUrl(); if (url) api.openLink(url).catch(report); else toast('설정에서 채팅 주소를 정하세요.', { kind: 'warn' }); };
  const folderName = folder => String(folder ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? '';

  // 묶음을 만들어 클립보드에 넣는다. 가린 값이 있으면 알린다.
  // 보낸 곳을 기억해 두었다가 답을 복사해 돌아오면 그 자리에 붙일지 묻는다. trip: { at, sent, offered, pane, name }
  let trip = null;
  async function send(bundle, pane = null) {
    const { text, masked } = maskSecrets(chatBundle(bundle));
    await api.copy(text);
    trip = { at: Date.now(), sent: text.trim(), offered: '', pane, name: pane?.tab?.task?.name ?? '' };
    const message = '채팅에 붙일 내용을 복사했습니다' + (masked ? ' · 비밀값 ' + masked + '개 가림' : '');
    if (settings.openAfterCopy) { openTarget(); toast(message, { kind: 'info', timeout: 3000 }); }
    else toast(message, { kind: 'info', timeout: 6000, action: { label: targetName() + ' 열기', run: openTarget } });
    return text;
  }

  function paneContext(pane) {
    const task = pane.tab?.task;
    const cwd = pane.promptDirectory || pane.cwd || task?.cwd;
    return { project: folderName(task?.worktree?.root ?? task?.handoffRoot ?? cwd), cwd, branch: task?.worktree?.branch };
  }
  function sendRecord(pane, record) {
    return send({ title: record.ok === false ? '명령 실패' : '명령 결과', ...paneContext(pane), command: record.label,
      ok: record.ok, duration: record.duration, body: record.output }, pane);
  }
  // 터미널: 선택 영역 → 마지막 명령 결과 → 화면에 보이는 줄.
  function sendPane(pane) {
    const selection = pane.terminal.getSelection();
    if (selection.trim()) return send({ title: '터미널 출력', ...paneContext(pane), body: selection }, pane);
    const record = pane.records?.at(-1);
    if (record && pane.agentState !== 'started') return sendRecord(pane, record);
    const buffer = pane.terminal.buffer.active;
    return send({ title: '터미널 화면', ...paneContext(pane), body: readTerminalRows(buffer, buffer.viewportY, pane.terminal.rows) }, pane);
  }
  function sendNote(tab) {
    return send({ title: '노트 · ' + tab.name, cwd: tab.file ?? '', body: tab.text, lang: 'markdown' });
  }
  function sendDiff(tab) {
    const { cwd, name } = tab.diffEntry;
    return send({ title: '변경 · ' + name, project: folderName(cwd), cwd, body: tab.diffContent ?? '', lang: 'diff' });
  }
  // 단축키·명령 팔레트: 지금 보고 있는 것(노트·diff·터미널)을 보낸다.
  function sendCurrent() {
    const area = workAreaFor();
    const current = area?.current;
    const focusInScratch = byId('floating-terminal').contains(document.activeElement);
    const floatingNote = document.activeElement?.closest?.('.floating-notes') ? [...noteTabs.values()].find(tab => !tab.workArea && !tab.host.hidden) : null;
    if (floatingNote) return sendNote(floatingNote);
    if (!focusInScratch && current?.icon === 'note') return sendNote(current);
    if (!focusInScratch && current?.diffEntry) return sendDiff(current);
    const pane = focusInScratch ? dockPane() : (current?.activePane ?? currentPane());
    if (pane) return sendPane(pane);
    toast('보낼 터미널·노트·diff가 없습니다.', { kind: 'warn' });
    return null;
  }

  // 클립보드의 답에서 코드 블록을 고른다(여럿이면 메뉴). 블록이 없으면 답 전체.
  async function pickFromClipboard(title) {
    const text = String(await api.readClipboard() ?? '');
    if (!text.trim()) { toast('클립보드가 비어 있습니다.', { kind: 'warn' }); return null; }
    const blocks = codeBlocks(text);
    if (blocks.length <= 1) return blocks[0]?.code ?? text;
    return new Promise(resolve => {
      const entries = blocks.map((block, index) => [
        (index + 1) + '. ' + (block.lang ? '[' + block.lang + '] ' : '') + block.code.split('\n')[0].slice(0, 60),
        () => resolve(block.code)
      ]);
      entries.push(null, ['답 전체', () => resolve(text)]);
      showContextMenu(entries, innerWidth / 2 - 180, innerHeight / 3, title);
      // 메뉴를 그냥 닫으면 아무것도 붙이지 않는다(항목을 고르면 그 동작이 닫힘 알림보다 먼저 resolve한다).
      const closed = event => { if (event.newState === 'closed') { contextMenu.removeEventListener('toggle', closed); resolve(null); } };
      contextMenu.addEventListener('toggle', closed);
    });
  }
  async function importToTerminal() {
    // 코드 블록 메뉴가 포커스를 가져가기 전에, 사용자가 있던 터미널을 붙일 곳으로 잡아 둔다.
    const focused = [...panes.values()].find(pane => pane.section?.contains(document.activeElement) && pane.running);
    const code = await pickFromClipboard('터미널에 붙일 코드 블록');
    if (code) await window.ptyBridge.pasteToActiveTerminal(code, { label: '채팅 답', ...(focused ? { pane: focused } : {}) });
  }
  async function importToNote(target) {
    const text = await pickFromClipboard('노트에 붙일 코드 블록');
    if (!text) return;
    const current = workAreaFor()?.current;
    const tab = target ?? (current?.icon === 'note' ? current : newNote());
    await tab.setView('source', false);
    const editor = tab.host.querySelector('.note-source');
    editor.value = (editor.value.trimEnd() ? editor.value.trimEnd() + '\n\n' : '') + text.trimEnd() + '\n';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    revealNote(tab);
  }

  // 돌아왔을 때 복사한 답이 있으면 보냈던 터미널에 붙일지 묻는다. 붙이기만 하고 보내지는 않는다.
  function offerReply(text) {
    if (!isChatReply(text, trip, { custom: settings.customUrl })) return false;
    trip.offered = String(text).trim();
    const pane = trip.pane && panes.has(trip.pane.id) && !trip.pane.exited ? trip.pane : null;
    const paste = { label: pane ? '터미널에 붙이기' : '노트에 붙이기', run: () => (pane ? window.ptyBridge.pasteToActiveTerminal(trip.offered, { pane, label: '채팅 답' }) : importToNote()) };
    toast('복사한 채팅 답이 있습니다' + (trip.name ? ': ' + trip.name : ''), { kind: 'info', timeout: 12000, action: paste,
      ...(codeBlocks(trip.offered).length ? { actions: [{ label: '코드만', run: () => (pane ? importToTerminal() : importToNote()) }] } : {}) });
    return true;
  }

  // 작업에 대화 연결
  function linkChat(task, url) {
    if (!task || !isChatUrl(url, settings.customUrl)) return false;
    task.chatLinks = addChatLink(task.chatLinks, url);
    persist();
    toast(task.name + '에 채팅을 연결했습니다.', { kind: 'info', timeout: 2500 });
    return true;
  }
  async function linkFromClipboard(task = actionTask()) {
    if (!task) { toast('채팅을 연결할 작업을 먼저 고르세요.', { kind: 'warn' }); return; }
    const text = String(await api.readClipboard() ?? '').trim();
    if (!linkChat(task, text)) toast('클립보드에 채팅 대화 주소가 없습니다.', { kind: 'warn' });
  }
  function chatMenuEntries(task) {
    const links = task?.chatLinks ?? [];
    return links.map((link, index) => {
      let label = link.url;
      try { const url = new URL(link.url); label = url.hostname.replace(/^www\./, '') + url.pathname.slice(0, 24); } catch {}
      return [(index === 0 ? '채팅 열기 · ' : '이전 채팅 · ') + label, () => api.openLink(link.url).catch(report)];
    });
  }
  function openTaskChat(task = actionTask()) {
    const links = task?.chatLinks ?? [];
    if (!links.length) { openTarget(); return; }
    api.openLink(links[0].url).catch(report);
  }
  // 창으로 돌아왔을 때 클립보드에 새 채팅 주소가 있으면 지금 작업에 연결할지 묻는다(같은 주소는 한 번만).
  // sessionStorage는 처음 읽을 때 화면 스레드를 수십 ms 세운다(저장소 프로세스의 답을 기다림). 시작할 때가 아니라 주소가 있을 때 읽는다.
  let offered = null;
  window.addEventListener('focus', async () => {
    // 이 모듈은 renderer/workspace보다 먼저 실행되므로, 시작 중에 온 focus에서는 아직 작업 함수가 없을 수 있다.
    if (trip && typeof panes !== 'undefined') {
      const copied = await api.readClipboard().catch(() => '');
      if (offerReply(copied)) return;
    }
    if (!settings.detectLinks || typeof window.actionTask !== 'function') return;
    const task = window.actionTask();
    if (!task) return;
    let text = '';
    try { text = String(await api.readClipboard() ?? '').trim(); } catch { return; }
    if (!isChatUrl(text, settings.customUrl)) return;
    offered ??= sessionStorage.getItem('hermit-chat-offered') ?? '';
    if (text === offered || task.chatLinks?.some(link => link.url === text)) return;
    offered = text;
    sessionStorage.setItem('hermit-chat-offered', text);
    toast('클립보드의 채팅 주소를 “' + task.name + '”에 연결할까요?', { kind: 'info', timeout: 8000, action: { label: '연결', run: () => linkChat(task, text) } });
  });

  window.hermitChat = {
    get: () => ({ ...settings }),
    update(patch) { settings = normalizeSettings({ ...settings, ...patch }); localStorage.setItem(settingsKey, JSON.stringify(settings)); return settings; },
    send, sendPane, sendRecord, sendNote, sendDiff, sendCurrent, importToTerminal, importToNote,
    offerReply, linkChat, linkFromClipboard, openTaskChat, chatMenuEntries, openTarget
  };
}
