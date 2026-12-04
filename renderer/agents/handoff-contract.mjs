// 구조화 인계 계약(설계 §14 5단계 '구조화 Handoff 계약'). 이어받기·파이프라인 단계 사이에 넘기는 글을 같은 칸으로 맞춘다:
// 목표 · 바꾼 파일 · 검증 결과 · 남은 일 · 주의. 에이전트에게는 끝낼 때 이 제목으로 정리해 달라고 하고(contractRequest),
// 다음 단계는 그 답에서 칸을 읽는다(parseContract). 칸을 못 읽으면 답 전체를 '진행 요약'으로 넘긴다.
// DOM 없이 node 단위 시험에서 쓴다.
export const contractFields = [
  ['goal', '목표'],
  ['changed', '바꾼 파일'],
  ['verification', '검증 결과'],
  ['remaining', '남은 일'],
  ['cautions', '주의']
];

const labelToKey = new Map(contractFields.map(([key, label]) => [label, key]));
// "## 목표", "### 바꾼 파일", "**검증 결과**", "남은 일:" 같은 머리줄.
const headPattern = /^\s{0,3}(?:#{1,4}\s*|\*\*)?\s*(목표|바꾼 파일|검증 결과|남은 일|주의)\s*(?:\*\*)?\s*:?\s*(.*)$/;

// 에이전트 답에서 계약 칸을 읽는다. 마지막에 나온 인계가 이긴다(답 중간의 같은 제목보다 끝의 정리를 쓴다).
export function parseContract(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const found = {};
  let current = null;
  let buffer = [];
  const flush = () => {
    if (!current) return;
    const value = buffer.join('\n').trim();
    if (value) found[current] = value;
  };
  for (const line of lines) {
    const head = headPattern.exec(line);
    if (head && labelToKey.has(head[1])) {
      flush();
      current = labelToKey.get(head[1]);
      buffer = head[2] ? [head[2]] : [];
      // 같은 칸이 다시 나오면 앞의 것을 버리고 새로 모은다.
      delete found[current];
      continue;
    }
    if (current) buffer.push(line);
  }
  flush();
  return found;
}

export const hasContract = fields => contractFields.some(([key]) => fields?.[key]);

// 계약 칸을 글로. 빈 칸은 '없음'이 아니라 생략한다(지어내지 않는다). limit는 칸마다 자르는 길이.
export function formatContract(fields, { heading = '##', limit = 2500 } = {}) {
  return contractFields
    .filter(([key]) => String(fields?.[key] ?? '').trim())
    .map(([key, label]) => `${heading} ${label}\n${String(fields[key]).trim().slice(0, limit)}`)
    .join('\n\n');
}

// 에이전트에게 끝낼 때 남길 인계 형식을 알려 주는 문단.
export function contractRequest() {
  return '## 끝낼 때\n마지막 답의 끝에 아래 제목으로 인계를 남기세요(다음 단계가 이 칸을 읽습니다). 해당 없는 칸은 "없음"이라고 쓰세요.\n' +
    contractFields.map(([, label]) => '### ' + label).join('\n');
}

// 에이전트 답 + Git·검증 기록으로 인계 칸을 채운다. 답에 칸이 없으면 summary로 답 전체를 돌려준다.
export function buildContract({ answer = '', goal = '', files = [], verification = '' } = {}) {
  const parsed = parseContract(answer);
  const fields = { ...parsed };
  if (!fields.goal && goal) fields.goal = String(goal).trim();
  if (!fields.changed && files.length) fields.changed = files.slice(0, 60).map(file => '- ' + file).join('\n');
  if (!fields.verification && verification) fields.verification = String(verification).trim();
  return { fields, structured: hasContract(parsed), summary: hasContract(parsed) ? '' : String(answer ?? '').trim() };
}
