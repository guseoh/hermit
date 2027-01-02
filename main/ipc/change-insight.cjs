const { relatedTo, testConcerns } = require('../change-insight.cjs');

module.exports = ({ handle, changes }) => {
  handle('test-concerns', (cwd, range) => testConcerns(changes, cwd, range));
  handle('related-files', (cwd, names) => relatedTo(changes, cwd, names));
};
