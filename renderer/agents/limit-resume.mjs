// 한도 회복 알림(기본 꺼짐). 한도에 걸린 터미널을 기억했다가 풀리면 그 터미널에 배너를 띄워 묻는다. 타이머는 기다리는 것이 있을 때 하나뿐이다.
import { limitDecision, recoveryAt } from '../core/limit-resume.mjs';
import { providerRemainingPercent } from './quota-watch.mjs';

const waiting = new Map(); // pane → { provider, hitAt, at, next }
let timer = 0;
const on = () => window.hermitFeatures?.isOn('limitResume') === true;
const usageOf = provider => window.hermitAgentUsage?.state?.data?.[provider] ?? null;

function schedule() {
  clearTimeout(timer);
  timer = 0;
  if (!waiting.size) return;
  const next = Math.min(...[...waiting.values()].map(entry => entry.next));
  timer = setTimeout(() => check().catch(window.report), Math.min(2 ** 31 - 1, Math.max(1000, next - Date.now())));
}
function forget(pane) { if (waiting.delete(pane)) schedule(); }

function hit(pane, { provider, resetText }) {
  if (!on()) return;
  const now = Date.now(), at = recoveryAt(usageOf(provider), resetText, now);
  const entry = { provider, hitAt: now, at, next: 0 };
  // 시각이 지나도 공급자가 바로 풀지 않을 수 있어 1분을 더 둔다.
  entry.next = (limitDecision({ ...entry, remaining: null }, now).next ?? now) + 60000;
  waiting.set(pane, entry);
  schedule();
}

async function check({ now = Date.now(), refresh = true } = {}) {
  timer = 0;
  const due = [...waiting].filter(([pane, entry]) => { if (panes.has(pane.id) && !pane.exited) return entry.next <= now; waiting.delete(pane); return false; });
  if (due.length && refresh) await window.hermitAgentUsage?.refresh?.({ providers: [...new Set(due.map(([, entry]) => entry.provider))] });
  for (const [pane, entry] of due) {
    if (waiting.get(pane) !== entry) continue;
    const usage = window.hermitAgentUsage?.state;
    const decision = limitDecision({ ...entry, remaining: providerRemainingPercent(entry.provider, usage?.data, usage?.agyExhausted), checkedAt: usageOf(entry.provider)?.updatedAt ?? 0 }, now);
    if (decision.state === 'wait') { entry.next = decision.next; continue; }
    waiting.delete(pane);
    ask(pane, entry, decision.state);
  }
  schedule();
}

function ask(pane, { provider }, state) {
  const name = window.hermitAgents.name(provider);
  const text = state === 'recovered' ? `${name} 한도가 풀렸습니다. 이어서 진행할까요?` : `${name} 한도가 풀릴 시각이 지났습니다. 남은 사용량은 확인하지 못했습니다.`;
  window.hermitQuotaWatch.clear(pane);
  pane.host.parentElement?.querySelector(':scope > .pane-limit-back')?.remove();
  const banner = document.createElement('div');
  banner.className = 'pane-quota-banner pane-limit-back';
  banner.setAttribute('role', 'region');
  banner.setAttribute('aria-label', '한도 회복');
  const info = document.createElement('span');
  info.className = 'pane-quota-text';
  info.textContent = text;
  const actions = document.createElement('div');
  actions.className = 'pane-quota-actions';
  const make = (label, cls, title, run) => { const node = document.createElement('button'); node.type = 'button'; node.className = cls; node.textContent = label; node.title = title; node.onclick = run; actions.append(node); };
  const close = () => { banner.remove(); window.scheduleFit?.(); };
  make('이어 갈 글 넣기', 'primary', '입력칸에 “이어서 진행해 주세요”를 넣습니다. 보내기는 직접 누릅니다', () => { close(); Promise.resolve(window.ptyBridge.pasteToActiveTerminal('이어서 진행해 주세요', { pane, label: '이어 가기' })).catch(window.report); });
  make('닫기', 'ghost', '배너 닫기', close);
  banner.append(info, actions);
  pane.host.before(banner);
  window.scheduleFit?.();
  toast(text, { kind: 'info', eventKey: 'limit-back:' + pane.id, target: { paneId: pane.id } });
}

document.addEventListener('hermit-quota-hit', event => hit(event.detail.pane, event.detail.hit));
// 사람이 먼저 이어서 시켰으면 기다릴 것이 없다.
document.addEventListener('hermit-agent-hook', event => {
  const { pane, state } = event.detail ?? {};
  if (!pane || state !== 'working') return;
  forget(pane);
  pane.host?.parentElement?.querySelector(':scope > .pane-limit-back')?.remove();
});
document.addEventListener('hermit-features-change', () => { if (!on()) { waiting.clear(); schedule(); } });

window.hermitLimitResume = { check, forget, waiting: () => [...waiting].map(([pane, entry]) => ({ paneId: pane.id, ...entry })), isRunning: () => Boolean(timer) };
