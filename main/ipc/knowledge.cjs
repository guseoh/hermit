// 참고 자료 찾기 IPC(knowledge-search). 읽기만 한다.
const { searchKnowledge } = require('../knowledge.cjs');

module.exports = ({ handle }) => {
  handle('knowledge-search', spec => searchKnowledge(spec ?? {}));
};
