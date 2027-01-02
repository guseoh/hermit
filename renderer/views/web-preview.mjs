// 웹 미리보기: 로컬 개발 서버를 탭에 보인다. 폭 바꾸기, 요소 고르기, 오류 보내기, 화면 찍기.
// 페이지를 살피는 일은 main/preview-inspect.cjs가 하고, 읽은 것은 초안에 넣기만 한다.
import { elementText, errorText } from '../core/draft-text.mjs';
import { sendToDraft } from '../ui/draft-insert.mjs';
import { el } from '../ui/morph.mjs';

const WIDTHS = [0, 1280, 768, 390], MAX_LOG = 100;
const api = window.workbench;

export function parsePreviewAddress(value) {
  const input = value.trim();
  try {
    const address = new URL(/^https?:\/\//i.test(input) ? input : 'http://' + input);
    if (['http:', 'https:'].includes(address.protocol) && ['localhost', '127.0.0.1'].includes(address.hostname) && !address.username && !address.password) return address.href;
  } catch {}
  throw new Error('localhost 또는 127.0.0.1 주소를 입력하세요.');
}

/** 칸이 좁으면 줄여 보인다. 늘리지는 않는다. */
export const fitScale = (width, room) => (width && room > 0 ? Math.min(1, room / width) : 1);

function openPreviewPanel(area = workAreaFor(), saved) {
  const input = el('input', { placeholder: 'http://localhost:5173', 'aria-label': '로컬 개발 서버 주소', required: true });
  const load = el('button', {}, '열기');
  const tool = (label, title, onclick, className = '') => el('button', { type: 'button', class: className, title, onclick }, label);
  let address, loaded = false, pending = null, attempt = 0, picking = false, errors = [], width = WIDTHS.includes(saved?.previewWidth) ? saved.previewWidth : 0;

  const reload = tool('새로고침', '이 주소를 다시 열기', () => toolbar.requestSubmit());
  const external = tool('외부 브라우저', '표시 중인 주소를 기본 브라우저에서 열기', () => api.openLocalPreview(address));
  const size = el('select', { class: 'preview-width', 'aria-label': '화면 폭', title: '화면 폭', onchange: () => { width = Number(size.value); tab.previewWidth = width; layout(); saveWorkbenchLayout(); } },
    WIDTHS.map(value => new Option(value ? String(value) : '맞춤', String(value))));
  const pick = tool('요소 고르기', '페이지에서 요소 하나를 골라 초안에 넣기(Esc로 취소)', () => (picking ? stopPick() : startPick()), 'preview-pick-btn');
  const problems = tool('', '페이지의 오류를 초안에 넣기', () => sendToDraft(errorText(errors, address), { cwd: tab.cwd, label: '미리보기 오류' }).catch(report), 'preview-errors-btn');
  // 화면을 앱 데이터에 PNG로 저장하고, 그 경로를 활성 터미널에 넣는다(Claude Code·Codex는 이미지 경로를 읽는다).
  const capture = tool('스크린샷', '화면을 PNG로 저장하고 활성 터미널에 경로 붙여넣기', async () => {
    const rect = frame.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) { toast('미리보기 화면이 보이지 않습니다.', { kind: 'warn' }); return; }
    capture.disabled = true;
    try {
      const shot = await api.previewCapture({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
      // 고른 작업이 있으면 그 작업의 캡처로도 남긴다(코드 상태와 함께, 수정 전후 비교용).
      const task = typeof actionTask === 'function' ? actionTask() : null;
      if (task) window.hermitArtifacts?.saveCapture(task, shot.path, address);
      await window.ptyBridge.pasteToActiveTerminal(window.hermitTextUtils.quotePath(shot.path) + ' ', { label: '미리보기 스크린샷' });
    } catch (error) { report(error); }
    finally { capture.disabled = !address; }
  }, 'preview-capture-btn');
  const tools = [size, pick, reload, external, capture];
  const toolbar = el('form', { class: 'preview-toolbar' }, input, load, tools, problems);
  const feedback = el('p', { class: 'tool-error', role: 'status', hidden: true });
  let frame = el('iframe', { title: '로컬 개발 서버', sandbox: 'allow-scripts allow-forms allow-same-origin', referrerpolicy: 'no-referrer', hidden: true });
  const stage = el('div', { class: 'preview-stage' }, frame);
  const panel = el('section', { class: 'preview-panel work-document' }, toolbar, feedback, stage);

  function layout() {
    const room = stage.clientWidth, scale = fitScale(width, room);
    size.value = String(width);
    const chosen = size.options[WIDTHS.indexOf(width)];
    for (const [index, option] of [...size.options].entries()) option.textContent = WIDTHS[index] ? String(WIDTHS[index]) : '맞춤';
    if (width && scale < 1) chosen.textContent = `${width} · ${Math.round(scale * 100)}%`;
    Object.assign(frame.style, width
      ? { width: width + 'px', height: stage.clientHeight / scale + 'px', transform: `scale(${scale})`, left: Math.max(0, (room - width * scale) / 2) + 'px' }
      : { width: '', height: '', transform: '', left: '' });
    stage.classList.toggle('is-sized', width > 0);
  }
  const resize = new ResizeObserver(() => { if (stage.clientWidth) layout(); });
  resize.observe(stage);

  const showTools = visible => { for (const item of tools) item.hidden = item.disabled = !visible; renderErrors(); };
  function renderErrors() {
    problems.hidden = !loaded || !errors.length || address !== input.value;
    problems.textContent = '오류 ' + (errors.length >= MAX_LOG ? MAX_LOG + '+' : errors.length);
  }
  const offLog = api.onPreviewLog((name, value) => {
    if (name !== frame.name) return;
    errors = value?.cleared ? [] : value?.error ? [...errors, value.error].slice(-MAX_LOG) : errors;
    renderErrors();
  });

  function paintPick(on) {
    picking = on;
    pick.textContent = on ? '고르기 취소' : '요소 고르기';
    pick.setAttribute('aria-pressed', String(on));
  }
  function stopPick() {
    if (!picking) return;
    attempt++; // 늦게 온 결과는 버린다
    paintPick(false);
    api.previewPickStop(frame.name).catch(report);
  }
  async function startPick() {
    const mine = ++attempt, from = address;
    paintPick(true);
    try {
      const found = await api.previewPick(frame.name);
      if (mine !== attempt) return;
      paintPick(false);
      if (found) await sendToDraft(elementText(found, from), { cwd: tab.cwd, label: '미리보기 요소' });
    } catch (error) {
      if (mine !== attempt) return;
      paintPick(false);
      report(error);
    }
  }
  const onEscape = event => { if (event.key === 'Escape' && picking) { event.preventDefault(); stopPick(); } };
  document.addEventListener('keydown', onEscape, true);

  input.oninput = () => { showTools(loaded && address === input.value); load.textContent = '열기'; };
  toolbar.onsubmit = event => {
    event.preventDefault();
    try {
      const url = parsePreviewAddress(input.value);
      pending?.();
      stopPick();
      loaded = false;
      errors = [];
      showTools(false);
      input.value = address = url;
      if (frame.name) api.previewWatch(frame.name, false).catch(report);
      const next = frame.cloneNode(false);
      next.removeAttribute('src');
      next.name = 'hermit-preview-' + crypto.randomUUID();
      next.hidden = false;
      feedback.className = 'tool-error';
      feedback.textContent = '로컬 서버 연결 중…';
      feedback.hidden = false;
      load.textContent = '다시 열기';
      const finish = error => {
        if (frame !== next) return;
        pending?.();
        pending = null;
        if (error) {
          next.hidden = true;
          const target = new URL(url);
          feedback.textContent = '포트 ' + (target.port || (target.protocol === 'https:' ? '443' : '80')) + ' 연결 실패 · ' + error;
          load.textContent = '다시 시도';
          return;
        }
        loaded = true;
        load.textContent = '열기';
        tab.previewAddress = url;
        feedback.hidden = true;
        showTools(input.value === url);
        saveWorkbenchLayout();
      };
      const off = api.onPreviewResult((id, error) => { if (id === next.name) finish(error); });
      const timeout = setTimeout(() => finish('응답 시간 초과'), 30000);
      pending = () => { off(); clearTimeout(timeout); };
      api.previewWatch(next.name, true).catch(report);
      next.src = url;
      frame.replaceWith(next);
      frame = next;
      layout();
      external.title = '기본 브라우저에서 열기 · ' + address;
    } catch (error) {
      pending?.();
      pending = null;
      loaded = false;
      showTools(false);
      load.textContent = '다시 시도';
      feedback.textContent = error.message || String(error);
      feedback.hidden = false;
    }
  };

  const pane = area.current?.activePane ?? currentPane();
  if (pane) input.value = recentContext(pane).text.match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+/i)?.[0] ?? '';
  const tab = { name: '웹 미리보기', icon: 'web', host: panel, cwd: area.current?.cwd ?? pane?.cwd ?? reviewCwd(), previewWidth: width };
  // 포트 배너 등에서 이 미리보기 탭을 다른 주소로 다시 쓴다.
  tab.previewPaneId = saved?.previewPaneId ?? pane?.id;
  tab.onClose = () => {
    pending?.();
    attempt++;
    offLog();
    resize.disconnect();
    document.removeEventListener('keydown', onEscape, true);
    if (frame.name) api.previewWatch(frame.name, false).catch(report);
  };
  tab.navigate = url => { input.value = url; toolbar.requestSubmit(); };
  showTools(false);
  attachWorkAreaTab(tab, area, !saved);
  if (saved) {
    tab.cwd = saved.cwd;
    input.value = saved.address ?? '';
    if (input.value) toolbar.requestSubmit();
  } else activateWorkAreaTab(tab);
  return tab;
}

if (typeof document !== 'undefined') window.openPreviewPanel = openPreviewPanel;
