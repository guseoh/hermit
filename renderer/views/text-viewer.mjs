// C4 긴 줄 보기: 터미널에서 꺾여 보이던 줄을 원래 줄로 이어 붙인 글을 읽기 전용 탭에 연다.
// 가로로 길면 탭 안에서 가로 스크롤한다(white-space: pre). 터미널 자체에는 가로 스크롤을 넣지 않는다.
// 배치 저장에 남기지 않는 임시 탭이다(describeWorkTab이 null).
import { textStats } from '../core/command-blocks.mjs';

function openTextViewer({ title = '', source = '', text = '', origin = null, area = workAreaFor() } = {}) {
  const body = String(text ?? '');
  const stats = textStats(body);
  const host = document.createElement('section');
  host.className = 'work-document text-viewer';
  const header = document.createElement('header');
  header.className = 'source-header';
  const name = document.createElement('span');
  name.textContent = title || '줄바꿈 없이 보기';
  name.title = [title, source].filter(Boolean).join('\n');
  const info = document.createElement('small');
  info.className = 'text-viewer-info';
  info.textContent = (source ? source + ' · ' : '') + stats.lines.toLocaleString() + '줄 · 가장 긴 줄 ' + stats.longest.toLocaleString() + '자';
  const copy = button('', async () => {
    await api.copy(body);
    toast('복사했습니다.', { kind: 'info', timeout: 1400 });
  });
  copy.className = 'icon-button';
  copy.title = copy.ariaLabel = '모두 복사';
  setPanelIcon(copy, 'copy');
  header.append(name, info, copy);
  if (origin) {
    const id = origin.id;
    const back = button('원래 셸로', () => {
      if (origin.exited || id !== origin.id || !origin.section?.isConnected) return toast('원래 셸이 종료되었습니다.');
      selectPane(origin, true);
    });
    back.className = 'nx-btn';
    back.title = source + '로 돌아가기';
    header.append(back);
  }
  const pre = document.createElement('pre');
  pre.className = 'text-viewer-body';
  pre.tabIndex = 0;
  pre.setAttribute('aria-label', (title || '터미널 출력') + ' · 줄바꿈 없이');
  pre.textContent = body || '(출력 없음)';
  host.append(header, pre);
  const tab = { name: '긴 줄 · ' + (title || '출력').slice(0, 24), icon: 'file-text', host, textViewer: true };
  attachWorkAreaTab(tab, area, true);
  activateWorkAreaTab(tab);
  pre.focus({ preventScroll: true });
  return tab;
}

window.hermitTextViewer = { open: openTextViewer };
