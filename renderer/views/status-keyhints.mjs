// v2 묶음 B2: 상태줄 오른쪽의 상황별 키힌트.
// 사용량 단추·위젯 구조는 그대로 두고(STYLEGUIDE '모양과 높이'), 시스템 칸 앞에 한 칸만 더한다.
// 힌트는 그 에이전트에 실측된 키(agents.js의 approvalKeys·actions.abort)만 보인다. 실측이 없으면 키 없이 안내만 한다.
// 접두 키 모드의 안내는 기존 HUD가 맡으므로 여기서 다루지 않는다.

const keyNames = Object.freeze({ '\r': 'Enter', '\x1b': 'Esc', y: 'y', n: 'n' });

export function keyLabel(seq) {
  if (typeof seq !== 'string' || !seq) return '';
  return keyNames[seq] ?? (seq.length === 1 && seq >= ' ' ? seq : '');
}

// item: renderer/workspace paneItem()이 돌려주는 모델 값. agents: window.hermitAgents(approvalKeys·actions).
// 돌려주는 값: [{ key, label }]. key가 빈 문자열이면 안내 글만 보인다.
export function keyhintsFor(item, agents) {
  if (!item || !item.agent || item.agent === 'shell') return [];
  const state = item.state;
  if (state === 'waiting') {
    const kind = item.waitKind;
    if (kind === 'approval' || kind === 'permission') {
      const keys = agents?.approvalKeys?.(item.agent);
      const allow = keyLabel(keys?.allow);
      const deny = keyLabel(keys?.deny);
      if (allow && deny) return [{ key: allow, label: '허용' }, { key: deny, label: '거절' }];
      return [{ key: '', label: '터미널에서 승인 응답' }];
    }
    // 선택형 질문(Claude 질문 UI, B11 폴더 신뢰 확인)은 화살표로 고르고 Enter로 정한다(둘 다 실측).
    if (kind === 'question') return [{ key: '↑↓', label: '고르기' }, { key: 'Enter', label: '확인' }];
    return [{ key: '', label: '터미널에서 답하기' }];
  }
  // 'running'(CLI만 떠 있고 턴 없음)에는 끊을 것이 없으므로 중단 키를 보이지 않는다(B11에서 함께 확인).
  if (state === 'working') {
    const abort = agents?.actions?.(item.agent)?.abort;
    if (abort?.method === 'key' && abort.label) return [{ key: abort.label, label: '중단' }];
  }
  return [];
}

export function hintsSignature(hints) {
  return hints.map(h => h.key + ':' + h.label).join('|');
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const bar = document.getElementById('agent-usage');
  const sysGroup = bar?.querySelector('.system-segments');
  if (bar && sysGroup) {
    const host = document.createElement('div');
    host.id = 'status-keyhints';
    host.className = 'status-keyhints';
    host.setAttribute('aria-live', 'polite');
    host.setAttribute('aria-label', '지금 쓸 수 있는 키');
    host.hidden = true;
    bar.insertBefore(host, sysGroup);
    let signature = '';

    // 키가 가는 곳 = 포커스 패널의 보이는 탭. 패널을 모르면 마지막으로 고른 탭(currentPane)으로.
    function currentItem() {
      const panel = typeof focusedPanel !== 'undefined' ? focusedPanel : null;
      const visible = panel?.querySelector?.(':scope > .pane-tabbar .work-tab[data-active=true]')?.workspaceTab;
      const pane = visible ? visible.activePane : (typeof currentPane === 'function' ? currentPane() : null);
      return pane && typeof paneItem === 'function' ? paneItem(pane) : null;
    }

    function sync() {
      let hints = [];
      try { hints = keyhintsFor(currentItem(), window.hermitAgents); } catch { hints = []; }
      const next = hintsSignature(hints);
      if (next === signature) return;
      signature = next;
      host.replaceChildren(...hints.map(hint => {
        const item = document.createElement('span');
        item.className = 'status-keyhint';
        if (hint.key) {
          const cap = document.createElement('kbd');
          cap.textContent = hint.key;
          item.append(cap);
        }
        item.append(document.createTextNode(hint.label));
        return item;
      }));
      host.hidden = hints.length === 0;
    }

    let frame = 0;
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(sync); };
    // 상태가 바뀌면 renderer/workspace가 목록을 다시 그리며 refreshTabGlyphs를 부른다(거기서 sync). 포커스 이동은 여기서 받는다.
    document.addEventListener('focusin', schedule);
    document.addEventListener('pointerdown', schedule);
    window.hermitStatusKeyhints = { sync, schedule };
    schedule();
  }
}
