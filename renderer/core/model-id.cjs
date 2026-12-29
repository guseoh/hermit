// 모델 이름으로 받을 글자의 정본. main은 require로, 화면과 core는 import로 같은 파일을 읽는다. 다른 곳에 다시 적지 않는다.
// 명령 인자로 나가므로 글자를 좁게 둔다. '[1m]'(긴 문맥)은 Claude Code가 받는 접미사라 Claude에만 허용한다.
// 화면의 agents.js는 묶음 밖 스크립트라 같은 규칙을 따로 갖고, test/model-id.test.cjs가 둘이 같은지 본다.
const MODEL_ID_RE = /^[A-Za-z0-9._:-]{1,64}(\[1m\])?$/;

// provider를 아직 모르면(없음) 어느 한 곳이라도 받는 이름을 받는다. 보낼 때 그 CLI로 다시 검사한다.
function isModelId(provider, value) {
  const match = typeof value === 'string' ? MODEL_ID_RE.exec(value.trim()) : null;
  return Boolean(match && (!match[1] || !provider || provider === 'claude'));
}

module.exports = { isModelId };
