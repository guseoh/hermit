// 터미널 출력에서 로컬 서버 주소를 감지하면 해당 터미널 패널 상단에 조용한 배너를 띄운다.
// "미리보기"는 열려 있는 웹 미리보기 탭(같은 주소 > 같은 작업 영역의 아무 미리보기)을 다시 쓰고, 없으면 새로 연다.
// "외부 브라우저"는 검증된 로컬 주소만 연다. 주소가 여럿이면 +N 메뉴에서 고르고, 주소는 복사할 수 있다.
import { createPortDetector, detectLocalUrls } from '../core/port-detect.mjs';

const stateByPane = new WeakMap();

function getState(pane) {
  let state = stateByPane.get(pane);
  if (state) return state;
  state = {
    detector: createPortDetector(),
    banner: null
  };
  stateByPane.set(pane, state);
  return state;
}

function previewTabs() {
  const tabs = [];
  for (const node of panelTree.querySelectorAll('.workspace-panel')) {
    const area = workArea(node);
    for (const tab of area?.tabs ?? []) if (tab.navigate) tabs.push(tab);
  }
  return tabs;
}

function openInPreview(pane, entry) {
  const area = pane.tab?.workArea && panelTree.contains(pane.tab.workArea.panel)
    ? pane.tab.workArea
    : workAreaFor();
  const tabs = previewTabs();
  const reuse = tabs.find(tab => tab.previewAddress === entry.url) ?? tabs.find(tab => tab.workArea === area) ?? tabs[0];
  if (reuse) {
    if (reuse.previewAddress !== entry.url) reuse.navigate(entry.url);
    activateWorkAreaTab(reuse);
    return;
  }
  const tab = openPreviewPanel(area, { address: entry.url, cwd: pane.cwd });
  if (tab) activateWorkAreaTab(tab);
}

function renderBanner(pane, state) {
  const entries = state.detector.list();
  if (!entries.length) {
    if (state.banner) {
      state.banner.remove();
      state.banner = null;
      scheduleFit();
    }
    return;
  }
  let banner = state.banner;
  if (!banner) {
    banner = document.createElement('div');
    banner.className = 'pane-port-banner';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', '감지된 로컬 서버');
    pane.host.before(banner);
    state.banner = banner;
    scheduleFit();
  }
  const latest = state.selected && entries.find(item => item.key === state.selected) || entries.at(-1);
  banner.dataset.portUrl = latest.url;
  banner.dataset.portKey = latest.key;
  banner.replaceChildren();

  const info = document.createElement('div');
  info.className = 'pane-port-info';
  const icon = document.createElement('span');
  icon.className = 'pane-port-icon';
  icon.setAttribute('aria-hidden', 'true');
  setPanelIcon(icon, 'web');
  const label = document.createElement('span');
  label.className = 'pane-port-url';
  label.textContent = latest.url;
  label.title = latest.url;
  info.append(icon, label);
  if (entries.length > 1) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'pane-port-count ghost';
    more.textContent = `+${entries.length - 1}`;
    more.title = '감지된 다른 주소 고르기';
    more.setAttribute('aria-haspopup', 'menu');
    more.onclick = () => {
      const rect = more.getBoundingClientRect();
      showContextMenu(entries.map(item => [(item.key === latest.key ? '✓ ' : '　 ') + item.url, () => {
        state.selected = item.key;
        renderBanner(pane, state);
      }]), rect.left, rect.bottom + 2, '감지된 로컬 서버');
    };
    info.append(more);
  }

  const actions = document.createElement('div');
  actions.className = 'pane-port-actions';
  const previewBtn = document.createElement('button');
  previewBtn.type = 'button';
  previewBtn.className = 'pane-port-preview';
  previewBtn.textContent = '미리보기';
  previewBtn.onclick = () => {
    try { openInPreview(pane, latest); }
    catch (error) { report(error); }
  };

  const browserBtn = document.createElement('button');
  browserBtn.type = 'button';
  browserBtn.className = 'pane-port-browser ghost';
  browserBtn.textContent = '외부 브라우저';
  browserBtn.onclick = () => api.openLocalPreview(latest.url).catch(report);

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'icon-button pane-port-copy';
  copyBtn.title = '주소 복사';
  copyBtn.setAttribute('aria-label', '주소 복사');
  setPanelIcon(copyBtn, 'copy');
  copyBtn.onclick = async () => {
    await api.copy(latest.url);
    status(latest.url + ' 주소를 복사했습니다.');
  };

  const dismissBtn = document.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.className = 'icon-button pane-port-dismiss';
  dismissBtn.title = '배너 닫기';
  dismissBtn.setAttribute('aria-label', '배너 닫기');
  setPanelIcon(dismissBtn, 'close');
  dismissBtn.onclick = () => {
    state.detector.dismiss(latest.key);
    if (state.selected === latest.key) state.selected = null;
    renderBanner(pane, state);
  };

  actions.append(previewBtn, browserBtn, copyBtn, dismissBtn);
  banner.append(info, actions);
}

function feed(pane, chunk) {
  if (!pane || !chunk) return [];
  const state = getState(pane);
  const fresh = state.detector.push(chunk);
  if (fresh.length) {
    state.selected = null; // 새 주소가 뜨면 그것을 보여 준다.
    renderBanner(pane, state);
    window.scheduleTerminalList?.();
  }
  return fresh;
}

function dismiss(pane, key) {
  if (!pane) return;
  const state = stateByPane.get(pane);
  if (!state) return;
  if (key) state.detector.dismiss(key);
  else for (const entry of state.detector.list()) state.detector.dismiss(entry.key);
  renderBanner(pane, state);
  window.scheduleTerminalList?.();
}

function clear(pane) {
  if (!pane) return;
  const state = stateByPane.get(pane);
  if (!state) return;
  state.detector.clear();
  if (state.banner) {
    state.banner.remove();
    state.banner = null;
    scheduleFit();
  }
  window.scheduleTerminalList?.();
}

function listForPane(pane) {
  if (!pane) return [];
  const state = stateByPane.get(pane);
  return state ? state.detector.list() : [];
}

window.hermitPortBanner = {
  feed,
  dismiss,
  clear,
  listForPane,
  openPreview: openInPreview,
  detect: detectLocalUrls
};
