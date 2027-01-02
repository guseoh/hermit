// 설정의 '늘 실리는 글과 훅': 지침과 스킬의 크기, 걸린 훅. 이 화면을 볼 때만 파일을 읽는다. 읽기 전용이다.
import { activeWorkspaceCwd } from './controls.mjs';
import { el } from '../../ui/morph.mjs';

const NAMES = { claude: 'Claude', codex: 'Codex' };
const count = value => value.toLocaleString('ko-KR');
const sizeText = ({ chars, lines }) => `${count(chars)}자 · ${count(lines)}줄`;
const sum = (list, pick) => list.reduce((total, item) => total + pick(item), 0);
const badge = (text, state = 'muted') => el('span', { class: 'settings-hub-badge', data: { state } }, text);
const line = (title, sub, ...side) => el('div', { class: 'settings-hub-row' }, el('div', {}, el('strong', {}, title), el('small', { class: 'settings-hub-mono' }, sub)), el('span', { class: 'settings-hub-badges' }, side));
const empty = text => el('p', { class: 'settings-hub-empty' }, text);
const box = (key, title, note, rows) => el('div', { class: 'settings-hub-card loaded-card', data: { key } }, el('div', { class: 'settings-hub-card-head' }, el('strong', {}, title)), el('p', { class: 'settings-hub-muted' }, note), el('div', { class: 'loaded-list', tabindex: '0', role: 'group', 'aria-label': title }, rows));

function draw({ instructions, skills, hooks, moreHooks, problems, tomlHooks }) {
  const perAgent = agent => `${NAMES[agent]} ${count(sum(instructions.filter(item => item.agent === agent), item => item.chars) + sum(skills.filter(item => item.agent === agent), item => item.always))}자`;
  return [
    box('instructions', '늘 실리는 지침', `지침과 스킬 설명을 더하면 ${perAgent('claude')}, ${perAgent('codex')}입니다. 상위 폴더의 지침, 규칙 폴더, CLI의 메모리는 세지 않습니다. Antigravity는 무엇을 싣는지 확인하지 못했습니다.`,
      instructions.length ? instructions.map(item => line(item.label, item.via ? item.via + '에서 부름' : item.path, badge(NAMES[item.agent]), badge(sizeText(item)))) : empty('이 폴더와 사용자 폴더에 지침 파일이 없습니다.')),
    box('skills', `스킬 ${skills.length}개`, '설명은 늘 실리고, 본문은 그 스킬을 부를 때만 실립니다.',
      skills.length ? skills.map(item => line(item.name, item.label, badge(NAMES[item.agent]), badge(item.always ? `설명 ${count(item.always)}자` : '설명 안 실림'), badge(`본문 ${sizeText(item.body)}`))) : empty('스킬이 없습니다.')),
    box('hooks', `훅 ${hooks.length + moreHooks}개`, '설정 파일에 적힌 것입니다. 비밀 값처럼 보이는 글은 가립니다. Hermit이 CLI를 띄울 때 더하는 상태 알림 훅은 여기에 없습니다.' + (tomlHooks ? ' Codex의 config.toml에도 훅이 있지만 읽지 않습니다.' : ''),
      [...hooks.map(hook => line(hook.event + (hook.matcher ? ' · ' + hook.matcher : ''), hook.command || '(명령 없음)', badge(NAMES[hook.agent]), badge(hook.source), hook.off ? badge('꺼 둠') : null)), hooks.length ? null : empty('걸린 훅이 없습니다.'), moreHooks ? empty(`${moreHooks}개는 보이지 않습니다.`) : null].filter(Boolean)),
    ...(problems.length ? [box('problems', '읽지 못한 파일', '이 파일의 내용은 위 목록에 들어 있지 않습니다.', problems.map(item => line(item.label, item.why, badge('오류', 'error'))))] : [])
  ];
}

export function buildLoadedPane() {
  const element = el('section', { class: 'settings-hub-pane loaded-pane' });
  let asked = 0;
  async function refresh() {
    if (element.hasAttribute('data-page-off')) return;
    const ask = ++asked;
    if (!element.childElementCount) element.append(el('div', { class: 'settings-hub-card' }, el('p', { class: 'settings-hub-muted' }, '지침과 스킬과 훅을 읽는 중…')));
    const nodes = await window.workbench.agentHubLoaded(activeWorkspaceCwd()).then(draw, error => [el('div', { class: 'settings-hub-card' }, el('p', { class: 'settings-hub-feedback', data: { error: true } }, '읽지 못했습니다: ' + (window.ipcMessage?.(error) ?? error.message)))]);
    if (ask === asked) element.replaceChildren(...nodes);
  }
  return { element, refresh };
}
