// 웹 미리보기 살피기: 요소 하나 고르기, 콘솔 오류 모으기. 이름이 hermit-preview-이고 주소가 이 컴퓨터인 프레임만 본다.
// 페이지가 준 값은 믿지 않는다. 형식과 길이를 다시 맞추고 비밀 값을 가린 뒤에만 넘긴다.
const NAME = /^hermit-preview-[a-f0-9-]{36}$/;
const STYLES = ['display', 'color', 'background-color', 'font-size', 'font-weight', 'padding', 'margin', 'border-radius'];

function isLocal(address) {
  try {
    const url = new URL(address);
    return ['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1'].includes(url.hostname);
  } catch { return false; }
}

// 주소와 글에서 비밀로 보이는 값을 가린다. 이름은 남겨 무엇이었는지는 알 수 있다.
const SECRET = '[\\w.-]*(?:token|key(?!board|up|down|press|frame)|secret|passw(?:or)?d|credential|auth(?!ors?\\b)|session)[\\w.-]*';
function maskSecrets(text) {
  return String(text ?? '')
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 ***')
    .replace(/(\/\/)[^\s/@:]+:[^\s/@]+@/g, '$1***@')
    .replace(new RegExp(`(["']?${SECRET}["']?\\s*[=:]\\s*)("[^"]*"|'[^']*'|[^\\s&#"'<>,;)]+)`, 'gi'), '$1***');
}
const clean = (value, max) => maskSecrets(String(value ?? '').slice(0, max * 4).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')).slice(0, max);

function cleanPick(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.selector !== 'string' || !raw.selector.trim()) return null;
  const size = value => Math.max(0, Math.min(100000, Math.round(Number(value) || 0)));
  const styles = {};
  for (const name of STYLES) if (typeof raw.styles?.[name] === 'string' && raw.styles[name]) styles[name] = clean(raw.styles[name], 120);
  return { selector: clean(raw.selector, 300), text: clean(raw.text, 200).trim(), width: size(raw.width), height: size(raw.height), styles, html: clean(raw.html, 320) };
}

/** 콘솔 오류 하나. */
function cleanError(details) {
  if (details?.level !== 'error') return null;
  const text = clean(details.message, 600).trim();
  if (!text || /^Failed to load resource\b/.test(text)) return null; // 요청은 cleanRequest가 센다
  return { kind: 'error', text, source: clean(details.sourceId, 300), line: Number.isInteger(details.lineNumber) && details.lineNumber > 0 ? details.lineNumber : 0 };
}

/** 실패한 요청 하나: 방법, 주소, 상태만. 본문과 헤더는 읽지 않는다. 페이지가 스스로 그만둔 요청은 실패가 아니다. */
function cleanRequest(details) {
  // 잘 끝난 요청의 error는 'net::OK'다.
  const broken = /^net::ERR_/.test(details?.error ?? '') && !/ERR_ABORTED|ERR_BLOCKED_BY_CLIENT/.test(details.error);
  const failed = broken ? details.error : details?.statusCode >= 400 && String(details.statusCode);
  if (!failed) return null;
  return { kind: 'request', text: clean(`${details.method ?? ''} ${failed}`, 120).trim(), source: clean(details.url, 300), line: 0 };
}

/** 이 프레임이 속한 미리보기 프레임. 미리보기가 아니면 null. */
function previewFrame(frame, main) {
  let at = frame;
  while (at?.parent && at.parent !== main) at = at.parent;
  return at?.parent === main && NAME.test(at.name) && isLocal(at.url) ? at : null;
}
function frameByName(main, name) {
  if (!NAME.test(String(name ?? ''))) return null;
  const frame = main?.frames?.find(item => item.name === name);
  return frame && isLocal(frame.url) ? frame : null;
}

/* global window, document, CSS, innerHeight, getComputedStyle, addEventListener, removeEventListener */
// 페이지 안에서 도는 코드. 누른 요소의 정보를 주고, Esc나 이동이면 null을 준다.
function pickInPage(styleNames) {
  window.__hermitPickStop?.();
  return new Promise(resolve => {
    const box = document.createElement('div'), tag = document.createElement('div');
    box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #7c5cff;background:rgba(124,92,255,.14);border-radius:2px;display:none;box-sizing:border-box';
    tag.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;background:#1c1c22;color:#fff;font:11px/1.6 system-ui,sans-serif;padding:0 6px;border-radius:3px;display:none;white-space:nowrap';
    document.documentElement.append(box, tag);
    const root = document.documentElement, cursor = root.style.cursor;
    root.style.cursor = 'crosshair';
    const quote = value => CSS.escape(value);
    const selectorOf = node => {
      const parts = [];
      for (let at = node; at && at.nodeType === 1 && parts.length < 7; at = at.parentElement) {
        const name = at.localName;
        if (at.id && document.querySelectorAll('#' + quote(at.id)).length === 1) { parts.unshift('#' + quote(at.id)); break; }
        const classes = [...at.classList].slice(0, 2).map(item => '.' + quote(item)).join('');
        const same = at.parentElement ? [...at.parentElement.children].filter(item => item.localName === name) : [];
        parts.unshift(name + classes + (same.length > 1 ? `:nth-of-type(${same.indexOf(at) + 1})` : ''));
        if (document.querySelectorAll(parts.join(' > ')).length === 1) break;
      }
      return parts.join(' > ');
    };
    const target = event => { const node = event.composedPath?.()[0] ?? event.target; return node?.nodeType === 1 ? node : null; };
    const move = event => {
      const node = target(event);
      if (!node) return;
      const rect = node.getBoundingClientRect();
      Object.assign(box.style, { display: 'block', left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' });
      tag.textContent = `${node.localName} ${Math.round(rect.width)}×${Math.round(rect.height)}`;
      Object.assign(tag.style, { display: 'block', left: Math.max(0, rect.left) + 'px', top: (rect.top > 22 ? rect.top - 20 : Math.min(innerHeight - 20, rect.bottom + 2)) + 'px' });
    };
    const block = event => { event.preventDefault(); event.stopImmediatePropagation(); };
    const press = event => {
      block(event);
      const node = target(event);
      if (!node) return;
      const rect = node.getBoundingClientRect(), style = getComputedStyle(node), copy = node.cloneNode(true);
      // 적어 둔 비밀번호 같은 값은 읽지 않는다.
      for (const input of [copy, ...copy.querySelectorAll('input')]) if (input.localName === 'input') input.removeAttribute('value');
      end({ selector: selectorOf(node), text: (node.innerText ?? node.textContent ?? '').trim().slice(0, 400), width: rect.width, height: rect.height,
        styles: Object.fromEntries(styleNames.map(name => [name, style.getPropertyValue(name)])), html: copy.outerHTML.slice(0, 640) });
    };
    const key = event => { if (event.key === 'Escape') { block(event); end(null); } };
    const leave = () => end(null);
    const quiet = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'contextmenu'];
    function end(result) {
      box.remove(); tag.remove();
      root.style.cursor = cursor;
      removeEventListener('mousemove', move, true); removeEventListener('click', press, true); removeEventListener('keydown', key, true); removeEventListener('pagehide', leave, true);
      for (const name of quiet) removeEventListener(name, block, true);
      if (window.__hermitPickStop === leave) delete window.__hermitPickStop;
      resolve(result);
    }
    window.__hermitPickStop = leave;
    addEventListener('mousemove', move, true); addEventListener('click', press, true); addEventListener('keydown', key, true); addEventListener('pagehide', leave, true);
    for (const name of quiet) addEventListener(name, block, true);
  });
}
const PICK_CODE = `(${pickInPage})(${JSON.stringify(STYLES)})`;
const STOP_CODE = 'window.__hermitPickStop?.(); 0';

/** 창 하나의 미리보기들. emit(이름, 값): 값은 { error } 또는 { cleared: true }. */
function createInspector(contents, emit) {
  const watched = new Set(), picks = new Map(); // 이름 → 지금 고르기를 끝내는 함수
  const report = (details, read) => {
    const frame = details?.frame && previewFrame(details.frame, contents.mainFrame);
    if (!frame || !watched.has(frame.name)) return;
    const error = read(details);
    if (error) emit(frame.name, { error });
  };
  const onConsole = details => report(details, cleanError), onRequest = details => report(details, cleanRequest);
  const onNavigate = (_event, _url, _code, _status, isMain, processId, routingId) => {
    if (isMain) return;
    const frame = contents.mainFrame.frames.find(item => item.processId === processId && item.routingId === routingId);
    if (!frame || !NAME.test(frame.name)) return;
    picks.get(frame.name)?.();
    if (watched.has(frame.name)) emit(frame.name, { cleared: true });
  };
  let listening = false;
  const listen = on => {
    if (on === listening) return;
    listening = on;
    contents[on ? 'on' : 'off']('console-message', onConsole);
    contents[on ? 'on' : 'off']('did-frame-navigate', onNavigate);
    const requests = contents.session.webRequest, filter = { urls: ['http://*/*', 'https://*/*'] };
    for (const name of ['onCompleted', 'onErrorOccurred']) on ? requests[name](filter, onRequest) : requests[name](null);
  };
  const reset = () => { for (const end of picks.values()) end(); picks.clear(); watched.clear(); listen(false); };
  return {
    watch(name, on) {
      if (!NAME.test(String(name ?? ''))) return false;
      if (on) watched.add(name);
      else { watched.delete(name); picks.get(name)?.(); }
      listen(watched.size > 0);
      return true;
    },
    async pick(name) {
      const frame = frameByName(contents.mainFrame, name);
      if (!frame) throw new Error('고를 미리보기가 없습니다.');
      picks.get(name)?.();
      let end;
      const stopped = new Promise(resolve => { end = () => resolve(null); });
      picks.set(name, end);
      listen(true); // 페이지를 옮기면 고르기를 끝낸다
      try { return cleanPick(await Promise.race([frame.executeJavaScript(PICK_CODE, true), stopped])); }
      finally {
        if (picks.get(name) === end) picks.delete(name);
        listen(watched.size > 0 || picks.size > 0);
      }
    },
    stop(name) {
      picks.get(name)?.();
      const frame = frameByName(contents.mainFrame, name);
      if (frame) frame.executeJavaScript(STOP_CODE).catch(() => {}); // 그사이 사라진 프레임은 끝난 것이다
      return true;
    },
    reset,
    get listening() { return listening; }
  };
}

module.exports = { cleanError, cleanPick, cleanRequest, createInspector, frameByName, isLocal, maskSecrets, previewFrame };
