// 한 대화를 터미널과 채팅 사이에서 옮기는 규칙(명세 6절 B-6). 대화의 주인은 한 번에 하나다.
//  - 쉬는 중이면 옮긴다: 한쪽을 끝낸 뒤 같은 대화를 다른 쪽에서 연다.
//  - 일하는 중이면 복사한다: 지금까지의 대화를 나눠 새로 열고, 원래 것은 그대로 둔다.
//  - 복사할 수 없으면 열지 않고 까닭을 말한다. DOM도 IPC도 없다.

/**
 * id: 이어 열 대화 번호(모르면 null). block: 지금 끝내면 안 되는 까닭(없으면 null). canCopy: 이 CLI의 대화를 그쪽에서 나눠 열 수 있는가.
 * @param {{ id: string | null, block: string | null, canCopy: boolean }} facts @returns {{ how: 'new' | 'move' | 'copy' | 'stop', why: string }}
 */
export function moveWay({ id, block, canCopy }) {
  if (block) return { how: id && canCopy ? 'copy' : 'stop', why: block };
  return { how: id ? 'move' : 'new', why: '' };
}

/** 채팅을 지금 놓으면 끊기거나 사라질 것. 터미널 쪽은 session-sleep.mjs의 closeBlock이다. */
export function chatBlock({ waiting, streaming, background, queued }) {
  if (waiting) return '답을 기다리는 것이 있습니다';
  if (streaming) return '아직 답하는 중입니다';
  if (background) return '백그라운드 작업이 있습니다';
  return queued ? '보내지 않은 다음 글이 있습니다' : null;
}

/** 복사하기 전에 묻는 글. to: 새로 열 자리, from: 그대로 두는 자리. */
export const copyQuestion = (to, from, why) => ({
  title: `대화를 복사해서 ${to} 열까요?`,
  result: `${why}. 그래서 옮기지 않고, 지금까지의 대화를 복사해 따로 엽니다. ${from} 그대로 둡니다.`,
  note: '복사한 뒤로는 서로 다른 대화입니다. 지금 하던 요청의 답은 복사본에 없습니다. 두 쪽이 같은 폴더의 파일을 함께 고칠 수 있습니다.',
  confirmLabel: '복사해서 열기'
});
