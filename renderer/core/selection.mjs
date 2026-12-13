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

if (typeof window !== 'undefined') window.hermitSelectionModel = { computeSelection, highlightConsistent };
