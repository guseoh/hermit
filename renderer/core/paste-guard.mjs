// 여러 줄 붙여넣기를 먼저 물을지 정한다. DOM도 IPC도 없다.
// 셸이 bracketed paste(붙여넣은 글을 한 덩어리로 알리는 방식)를 켜지 않으면 줄바꿈마다 Enter로 받아 바로 실행한다.
// 2026-12-29에 잰 값: Windows PowerShell 5.1, PowerShell 7, cmd 모두 켜지 않는다.
export const PREVIEW_LINES = 6;

/** 물을 것이 없으면 null. agent: 에이전트 입력창(줄마다 실행하지 않는다), ask: 설정에서 켜 두었는가. */
export function pasteQuestion({ text = '', bracketed = false, agent = false, ask = true } = {}) {
  const value = String(text);
  if (!ask || bracketed || agent || !/[\r\n]/.test(value)) return null;
  const all = value.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  const preview = all.slice(0, PREVIEW_LINES).map(line => line.length > 160 ? line.slice(0, 160) + '…' : line);
  return { lines: all.length, preview: preview.join('\n') + (all.length > PREVIEW_LINES ? `\n… 외 ${all.length - PREVIEW_LINES}줄` : '') };
}
