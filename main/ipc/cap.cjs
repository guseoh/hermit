// U6-C: 능력 토큰 범위(main/cap-tokens.cjs). 렌더러가 리드 스레드 패인을 더하고, 리드 탭을 닫으면 지운다.
module.exports = ({ handle, capTokens = null }) => {
  handle('cap-pane-add', (conversationId, paneId, runId = null, nodeId = null) => capTokens?.addPane(conversationId, paneId, runId, nodeId) ?? false);
  handle('cap-forget', conversationId => { capTokens?.forget(conversationId); return true; });
};
