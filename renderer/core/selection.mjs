// T07 선택 상태 분리(설계 §4): 현재 화면(view), 입력 대상(input), 마지막 터미널(lastTerminal), 고정 리뷰(pinned)를 따로 둔다.
// renderer.js syncSelectedTerminal이 탭 전환·패인 포커스가 확정될 때마다 한 번 계산해 'hermit-selection' 사건으로 알린다.
//   view: 앞에 보이는 탭(터미널·문서·채팅) — 왼쪽 목록의 '현재' 강조는 view가 터미널일 때만.
//   input: 키 입력이 실제로 갈 곳 { kind: 'terminal'|'chat'|'editor'|null, paneId? }.
//   lastTerminal: 마지막으로 앞에 있던 터미널(문서 탭으로 가도 남는다, 강조하지 않는다).
//   pinned: 리뷰 패널에 고정한 터미널(선택과 무관).
export function computeSelection({ viewTab = null, pane = null, focus = null, pinnedPaneId = null, previous = null } = {}) {
  const viewKind = !viewTab ? null : viewTab.panes ? 'terminal' : viewTab.chat ? 'chat' : 'document';
  // 입력 대상: 초점이 실제로 있는 곳. 터미널 탭이 보이는데 초점이 다른 패인의 터미널이면 그 패인.
  let input = { kind: null };
  if (focus?.kind === 'terminal' && focus.paneId) input = { kind: 'terminal', paneId: focus.paneId };
  else if (focus?.kind === 'chat' || focus?.kind === 'editor') input = { kind: focus.kind };
  else if (viewKind === 'terminal' && pane) input = { kind: 'terminal', paneId: pane.id };
  const currentTerminal = viewKind === 'terminal' && pane ? pane.id : null;
  return {
    view: viewTab ? { kind: viewKind, name: viewTab.name ?? '' } : null,
    currentTerminal,
    input,
    lastTerminal: currentTerminal ?? previous?.lastTerminal ?? null,
    pinned: pinnedPaneId ?? null
  };
}

// 화면이 한 곳만 '현재'로 강조하는지: 채팅·문서가 앞이면 터미널 강조 0, 터미널이 앞이면 그 터미널 1.
export function highlightConsistent(selection, highlightedPaneIds) {
  const ids = [...new Set(highlightedPaneIds)];
  if (selection.view?.kind !== 'terminal') return ids.length === 0;
  return ids.length === 1 && ids[0] === selection.currentTerminal;
}

// 지금 일하는 폴더(감사 G-04·F-06). 상태줄·변경 탭·도구 대화상자가 모두 이 함수만 쓴다(workspace/review.js의 reviewCwd·workFolder).
//   고정한 터미널 → 앞에 있는 탭 → 마지막에 쓰던 터미널 → 고른 작업 → 없음(null).
//   노트·Git 개요처럼 폴더가 없는 탭에서는 마지막 터미널을 따른다. 홈 폴더로 대신하지 않는다: 없으면 부른 쪽이 없다고 알린다.
//   셸 안에서 cd해도 바뀌지 않게 터미널을 연 폴더(pane.cwd)를 본다.
export function resolveWorkFolder({ pinned = null, closedPin = false, tab = null, lastPane = null, task = null } = {}) {
  if (pinned?.cwd) return pinned.cwd;
  if (closedPin) return null; // 고정한 터미널이 닫혔다. 다른 폴더로 몰래 넘어가지 않는다.
  return tab?.activePane?.cwd || tab?.cwd || tab?.task?.cwd || lastPane?.cwd || task?.cwd || null;
}

if (typeof window !== 'undefined') window.hermitSelectionModel = { computeSelection, highlightConsistent, resolveWorkFolder };
