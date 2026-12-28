// F7 CSV·TSV 표 보기: [표 | 원본], 기본은 표. 처음 5,000행만 그린다(파일은 앞 2MB만 읽는다).
// 머리 행은 고정하고, 열 폭은 자동으로 정한 뒤 머리 칸 오른쪽 끝을 끌어 바꾼다. 셀은 textContent로만 넣는다.
import { MAX_TABLE_ROWS, parseDelimited, decodeText } from '../core/csv.mjs';

const media = () => window.hermitMediaView;
const delimiterNames = { ',': '쉼표', ';': '세미콜론', '\t': '탭' };

function buildTable(tab, parsed) {
  const { element } = media();
  const scroll = element('div', 'table-scroll');
  const table = element('table', 'csv-table');
  const columns = Math.max(1, parsed.columns);
  const colgroup = element('colgroup');
  const cols = [element('col', 'csv-index-col'), ...Array.from({ length: columns }, () => element('col'))];
  colgroup.append(...cols);
  const [head = [], ...rest] = parsed.rows;
  const thead = element('thead');
  const headRow = element('tr');
  headRow.append(element('th', 'csv-index', '#'));
  for (let index = 0; index < columns; index++) {
    const th = element('th', '', head[index] ?? '');
    th.title = head[index] ?? '';
    const handle = element('span', 'csv-col-resize');
    handle.setAttribute('aria-hidden', 'true');
    handle.addEventListener('pointerdown', event => startResize(event, table, cols, index + 1));
    th.append(handle);
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = element('tbody');
  const fragment = document.createDocumentFragment();
  rest.forEach((row, rowIndex) => {
    const tr = element('tr');
    tr.append(element('td', 'csv-index', String(rowIndex + 1)));
    for (let index = 0; index < columns; index++) {
      const value = row[index] ?? '';
      const cell = element('td', '', value);
      if (value.length > 32 || value.includes('\n')) {
        const detail = element('details', 'csv-cell-detail');
        const label = element('summary', '', value.split('\n', 1)[0].slice(0, 32) + '…');
        label.title = (rowIndex + 1) + '행 ' + (index + 1) + '열 전체 내용';
        detail.append(label, element('pre', '', value));
        cell.replaceChildren(detail);
      }
      tr.append(cell);
    }
    fragment.append(tr);
  });
  tbody.append(fragment);
  table.append(colgroup, thead, tbody);
  scroll.append(table);
  return scroll;
}

// 열 폭 끌기: 처음 끌 때 지금 그려진 폭을 col에 고정하고(table-layout: fixed), 그 열만 바꾼다.
function startResize(event, table, cols, column) {
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  const headers = table.tHead.rows[0].cells;
  if (!table.classList.contains('fixed')) {
    const widths = [...headers].map(cell => cell.getBoundingClientRect().width);
    widths.forEach((width, index) => { cols[index].style.width = Math.round(width) + 'px'; });
    table.style.width = Math.round(widths.reduce((sum, width) => sum + width, 0)) + 'px';
    table.classList.add('fixed');
  }
  const startX = event.clientX;
  const startWidth = parseFloat(cols[column].style.width);
  const startTable = parseFloat(table.style.width);
  // 이동·놓기는 창에서 받는다(손잡이 밖으로 빨리 끌어도 놓치지 않게).
  const move = moveEvent => {
    const width = Math.max(40, startWidth + moveEvent.clientX - startX);
    cols[column].style.width = width + 'px';
    table.style.width = (startTable + width - startWidth) + 'px';
  };
  const end = () => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', end, true);
    window.removeEventListener('pointercancel', end, true);
    document.body.classList.remove('csv-resizing');
  };
  document.body.classList.add('csv-resizing');
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
}

function rawView(text) {
  const { element } = media();
  const scroll = element('div', 'source-scroll table-raw');
  const lines = text.split('\n');
  const gutter = element('pre', 'source-gutter', lines.map((_, index) => index + 1).join('\n'));
  gutter.setAttribute('aria-hidden', 'true');
  const body = element('div', 'source-body');
  const pre = element('pre');
  pre.append(element('code', 'source-code', text));
  body.append(pre);
  scroll.append(gutter, body);
  return scroll;
}

function tableView({ tab, body, file }) {
  const { element, segmented } = media();
  const fk = window.hermitFileKinds;
  const state = tab.fileView.state;
  const { text, encoding } = decodeText(file.bytes ?? new Uint8Array(0));
  const tsv = /\.tsv$/i.test(tab.fileView.path);
  const parsed = parseDelimited(text, { maxRows: MAX_TABLE_ROWS + 1, ...(tsv ? { delimiter: '\t' } : {}) });
  // 파일을 앞부분만 읽었으면 마지막 줄은 잘렸을 수 있어 뺀다.
  if (file.truncated && !parsed.truncated && parsed.rows.length > 1) parsed.rows.pop();
  const cut = parsed.truncated || file.truncated;
  const dataRows = Math.max(0, parsed.rows.length - 1);
  const status = element('div', 'file-view-statusbar');
  status.append(
    element('span', 'table-count', dataRows.toLocaleString('ko-KR') + '행 · ' + parsed.columns + '열' + (cut ? ' (처음 ' + dataRows.toLocaleString('ko-KR') + '행만)' : '')),
    element('span', '', delimiterNames[parsed.delimiter] ?? parsed.delimiter),
    element('span', '', encoding),
    element('span', '', fk.formatBytes(file.size)),
    ...(tab.gitState ? [element('span', '', tab.gitState)] : [])
  );
  const view = element('div', 'table-view');
  const show = mode => {
    state.tableMode = mode === 'raw' ? 'raw' : 'table';
    tab.host.dataset.tableMode = state.tableMode;
    toggle.select(state.tableMode);
    view.replaceChildren(state.tableMode === 'table' ? buildTable(tab, parsed) : rawView(text));
    window.saveWorkbenchLayout?.();
  };
  const toggle = segmented('표 보기', [['table', '표'], ['raw', '원본']], 'table', show);
  tab.tools.replaceChildren(toggle);
  tab.disposers.push(() => tab.tools.replaceChildren());
  body.replaceChildren(view, status);
  body.classList.add('table-body');
  tab.disposers.push(() => body.classList.remove('table-body'));
  tab.tableInfo = { rows: dataRows, columns: parsed.columns, delimiter: parsed.delimiter, encoding, truncated: cut };
  show(state.tableMode);
  tab.host.dataset.loaded = 'true';
}

// 표는 앞 2MB만 읽는다(넘어도 메타 카드로 가지 않고 앞부분을 표로).
media()?.register('table', tableView, { readOptions: { head: true } });
