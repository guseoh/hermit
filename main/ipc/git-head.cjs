// 터미널 목록(왼쪽 패널)의 프로젝트·브랜치: .git/HEAD만 읽는다(main/git-head.cjs).
const { gitHead } = require('../git-head.cjs');

module.exports = ({ handle }) => {
  handle('git-head', cwd => gitHead(cwd));
};
