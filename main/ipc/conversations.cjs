// U3-C: 채팅 대화 영속 저장 IPC(conversation-save/load/list/delete).
const path = require('node:path');
const { createConversationStore } = require('../conversations.cjs');

module.exports = ({ handle, app }) => {
  let store = null;
  const getStore = () => {
    if (!store) {
      const dir = app?.getPath ? path.join(app.getPath('userData'), 'conversations') : path.join(process.cwd(), 'conversations');
      store = createConversationStore({ folder: dir });
    }
    return store;
  };

  handle('conversation-save', conv => getStore().save(conv));
  handle('conversation-load', id => getStore().load(id));
  handle('conversation-list', () => getStore().list());
  handle('conversation-delete', id => getStore().remove(id));
};
