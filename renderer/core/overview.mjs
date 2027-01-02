// 대화 옆 개요: 이미 있는 값만 모으고, 언제 여는지 정한다. 새로 조회하지 않는다. DOM·IPC 없음.
import { classifyToolStep } from './chat-workblock.mjs';

export const CARD_WIDTH = 200, CARD_GAP = 12, TEXT_WIDTH = 760;
/** 글 옆의 빈 자리에 카드가 들어가는가. 글을 좁히거나 덮지 않는다. */
export const hasRoom = width => (width - TEXT_WIDTH) / 2 >= CARD_WIDTH + CARD_GAP * 2;

/** Claude 채팅의 마지막 요청에서 할 일과 고친 파일을 읽는다. 명령이 바꾼 파일은 알 수 없다. */
export function toolFacts(tools = []) {
  const files = new Set();
  let todo = null, commands = false;
  for (const tool of tools) {
    const step = classifyToolStep(tool);
    if (step.kind === 'edit' && !tool.isError && step.target !== step.rawName) files.add(step.target.replace(/\\/g, '/').toLowerCase());
    if (step.kind === 'exec') commands = true;
    if (/^todowrite$/i.test(step.rawName)) {
      try {
        const list = JSON.parse(tool.input).todos;
        if (Array.isArray(list) && list.length) todo = { done: list.filter(item => item?.status === 'completed').length, total: list.length };
      } catch {} // 잘린 입력은 읽지 못한 것이다. 앞에서 읽은 값을 지킨다
    }
  }
  return { files: files.size, mayMiss: commands, todo };
}

/**
 * 보일 줄. 있는 것만 넣고, 모르는 것은 모른다고 적는다.
 * background: 도는 수, 모르면 null. check: checkState의 값. pull: pullStep의 값.
 * @returns {{ key: string, name: string, text: string, state: string, go: string }[]}
 */
export function overviewRows({ ask = '', todo = null, background = 0, files = 0, mayMiss = false, check = null, pull = null } = {}) {
  const rows = [], add = (key, name, text, state, go) => rows.push({ key, name, text, state, go });
  if (ask) add('ask', '답할 것', ask, 'waiting', 'ask');
  if (todo?.total) add('todo', '할 일', `${todo.done}/${todo.total}`, todo.done === todo.total ? 'done' : 'idle', 'execution');
  if (background === null) add('background', '배경 작업', '확인 안 됨', 'idle', 'execution');
  else if (background > 0) add('background', '배경 작업', `${background}개 도는 중`, 'working', 'execution');
  if (files > 0) add('files', '바뀐 파일', `${files}개${mayMiss ? ' 이상' : ''}`, 'idle', 'changes');
  const checked = check && !['none', 'pending'].includes(check.state);
  // 돌린 적이 없는 검사는 고친 파일이 있을 때만 알린다. 질문만 한 대화에는 할 말이 아니다.
  if (check && (checked || (files > 0 && check.state === 'pending'))) add('check', '검사', check.label, { passed: 'done', failed: 'failed', running: 'working' }[check.state] ?? 'idle', 'execution');
  if (pull) add('pull', 'PR', pull.text.replace(/^PR (#\d+) /, '$1 '), pull.state, 'pr');
  return rows;
}

/**
 * 카드를 열어 둘까. 사용자가 닫은 대화에서는 열지 않고, 이미 열려 있으면 위로 올려 읽는 동안에도 그대로 둔다.
 */
export function overviewOpen({ on = true, rows = [], closed = false, panelOpen = false, width = 0, reading = false, open = false } = {}) {
  if (!on || closed || panelOpen || !rows.length || !hasRoom(width)) return false;
  return open || !reading;
}
