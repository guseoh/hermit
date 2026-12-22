// xterm 6.0.0이 결과가 같은데도 다시 그리는 두 곳을 건너뛴다. 공개 API가 없어 내부 메서드를 터미널마다 감싼다.
//  1) 스크롤바 눈금(overviewRuler): 눈금이 하나도 없어도 출력마다 다음 프레임에 캔버스를 다시 그려, 갱신 한 번에 화면을 두 번 합성했다.
//  2) 선택 영역: 선택한 글이 없어도 스크롤마다 보이는 줄을 전부 한 번 더 그렸다(DOM 렌더러).
// 버전은 package.json에 고정했다. 내부 이름이 바뀌면 감싸지 않고 원래대로 두며, 한 번 경고하고 상태(missing)에 남긴다.
let missing = '';

function skipIdleRuler(core) {
  const ruler = core._overviewRulerRenderer;
  if (!ruler) return true;   // 스크롤바 폭을 정하지 않으면 눈금도 없다
  if (typeof ruler._queueRefresh !== 'function' || !Array.isArray(ruler._colorZoneStore?.zones)) return false;
  const refresh = ruler._queueRefresh.bind(ruler);
  const border = () => ruler._themeService?.colors?.overviewRulerBorder?.css;
  let drawnBorder;
  // 인수가 있으면 크기가 바뀌었거나 눈금이 더해지고 빠진 것이다. 인수가 없으면 눈금이 있거나 테두리 색이 바뀐 때만 그린다.
  ruler._queueRefresh = (dimensions, anchor) => {
    const color = border();
    if (!dimensions && !anchor && !ruler._colorZoneStore.zones.length && color === drawnBorder) return;
    drawnBorder = color;
    refresh(dimensions, anchor);
  };
  return true;
}

function skipEmptySelection(core, terminal) {
  const selection = core._selectionService;
  if (typeof selection?.refresh !== 'function' || typeof selection._model !== 'object') return false;
  const refresh = selection.refresh.bind(selection);
  let drawn = false;
  // 선택이 있거나, 있던 선택을 지워야 할 때만.
  selection.refresh = linux => {
    const selected = terminal.hasSelection() || !!selection._model.selectionStart;
    if (!selected && !drawn) return;
    drawn = selected;
    refresh(linux);
  };
  return true;
}

export function tune(terminal) {
  const core = terminal?._core;
  const failed = [];
  try { if (!core || !skipIdleRuler(core)) failed.push('overviewRuler'); } catch { failed.push('overviewRuler'); }
  try { if (!core || !skipEmptySelection(core, terminal)) failed.push('selection'); } catch { failed.push('selection'); }
  if (failed.length && !missing) {
    missing = failed.join(', ');
    console.warn('[hermit] xterm 내부 구조가 달라 다시 그리기를 줄이지 못했습니다: ' + missing);
  }
  return !failed.length;
}

if (typeof window !== 'undefined') window.hermitXtermTuning = { tune, get missing() { return missing; } };
