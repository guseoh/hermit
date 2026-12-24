// 작업 식별자(설계 4.1). 화면을 옮기거나 앱을 다시 켜도 같은 작업을 가리킨다.
//   workId         사용자가 이루려는 목표. 새 작업에서 새로 생기고, 인계하면 이어진다.
//   sessionId      그 작업에 참여한 세션 하나. 저장본의 task.id가 이것이다(이름을 바꾸면 옛 저장본·인계 기록이 끊긴다).
//   conversationId 공급자가 붙인 대화 ID(Claude sessionId, Codex threadId). 우리 식별자와 섞지 않는다.
//   attemptId      실행 단계의 한 번의 시도(core/ids.mjs). generation은 그때 도는 프로세스(실행 기록의 id)다.
const usable = value => typeof value === 'string' && value.length > 0 && value.length <= 100;

// 옛 저장본: 이어받은 세션은 첫 세션의 작업에, 나머지는 자기 작업에 잇는다. 저장본만 보고 정하므로 몇 번을 읽어도 같다.
export function workIdFor(task, byId = new Map()) {
  const seen = new Set();
  let current = task;
  while (current) {
    if (usable(current.workId)) return current.workId;
    seen.add(current.id);
    const from = usable(current.handoffFrom) && !seen.has(current.handoffFrom) ? byId.get(current.handoffFrom) : null;
    if (!from) return current.id;
    current = from;
  }
  return task?.id ?? null;
}

/** 작업 번호가 없는 세션에만 붙인다. 붙인 수를 돌려준다. */
export function ensureWorkIds(tasks) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const missing = tasks.filter(task => !usable(task.workId));
  const found = missing.map(task => workIdFor(task, byId)); // 붙이면서 읽으면 순서에 따라 답이 달라질 수 있다
  missing.forEach((task, index) => { task.workId = found[index]; });
  return missing.length;
}

export const idsOf = task => (task ? { workId: usable(task.workId) ? task.workId : task.id, sessionId: task.id, conversationId: task.sessionId ?? task.threadId ?? null } : null);
export const sessionsOfWork = (tasks, workId) => tasks.filter(task => idsOf(task).workId === workId);

if (typeof window !== 'undefined') window.hermitWorkIds = { ensureWorkIds, workIdFor, idsOf, sessionsOfWork };
