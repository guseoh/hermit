// 리소스 메뉴의 합계와 안내 글. 모르는 값은 합계에서 빼고 '확인된 합계'(partial)로 알린다.
// 터미널 조회(PowerShell)가 실패해도 앱 메모리는 따로 재므로 함께 버리지 않는다.
export function resourceSummary(snapshot, at) {
  const values = [snapshot.appBytes, ...snapshot.terminals.map(terminal => terminal.bytes)];
  const known = values.filter(Number.isFinite);
  const note = snapshot.unavailable ? '터미널 메모리 조회 실패 · 다시 시도하세요'
    : '터미널 ' + snapshot.terminals.length + '개 · 전용 커밋 메모리 기준';
  return {
    total: known.reduce((sum, bytes) => sum + bytes, 0),
    partial: known.length < values.length,
    note: at + ' · ' + note + (snapshot.backgroundUnavailable ? ' · 독립 작업 조회 실패' : '')
  };
}
