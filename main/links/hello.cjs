// 연결을 열 때 하는 인사. 규격의 판(1 또는 2)마다 칸 이름이 다르다.
const HELLO = {
  1: { clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} } }, clientInfo: { name: 'hermit', version: '1' } },
  2: { capabilities: { elicitation: { form: {} } }, info: { name: 'hermit', version: '1' } }
};
module.exports = { HELLO };
