// 자동 업데이트 상태·수동 확인·패치 내역 IPC.
// 기존 update-state({ version, packaged }) 호환을 유지하면서 상세 정보(update-info)·수동 확인(update-check)·
// "새 버전에서 바뀐 것" 확인 완료 기록(update-notes-seen)을 제공한다.
const updatePrompt = require('../update-prompt.cjs');
const updateNotesStore = require('../update-notes-store.cjs');

module.exports = ({ handle, app, send, updateNotesFile, checkForUpdate }) => {
  const getNotesFile = () => (typeof updateNotesFile === 'function' ? updateNotesFile() : '');
  const getCurrentVersion = () => (typeof app?.getVersion === 'function' ? app.getVersion() : '');

  function snapshot() {
    return {
      currentVersion: getCurrentVersion(),
      packaged: Boolean(app?.isPackaged),
      pendingVersion: updatePrompt.state.version,
      pendingNotes: updatePrompt.state.notes,
      lastCheckAt: updatePrompt.state.lastCheckAt,
      checkStatus: updatePrompt.state.checkStatus,
      checkMessage: updatePrompt.state.checkMessage,
      whatsNew: updatePrompt.state.whatsNew
    };
  }

  handle('update-state', () => ({ version: updatePrompt.state.version, packaged: Boolean(app?.isPackaged) }));
  handle('update-info', () => snapshot());

  handle('update-check', async () => {
    if (typeof checkForUpdate === 'function') {
      return await checkForUpdate({ manual: true });
    }
    return snapshot();
  });

  handle('update-notes-seen', version => {
    const target = typeof version === 'string' && version ? version : updatePrompt.state.whatsNew?.version;
    const file = getNotesFile();
    if (file && target) {
      updateNotesStore.markUpdateNotesSeen(file, target);
    }
    if (!target || updatePrompt.state.whatsNew?.version === target.replace(/^v/i, '')) {
      updatePrompt.state.whatsNew = null;
    }
    const next = snapshot();
    send?.('update-state-changed', next);
    return next;
  });

  // 개발 실행 전용 테스트 주입: 실제 업데이트 서버에 접속하지 않고 스모크 시나리오에서 카드·1회 표시를 검증한다.
  handle('update-test-state', payload => {
    if (app?.isPackaged) return null;
    if (!payload || typeof payload !== 'object') return snapshot();
    if (payload.reset) {
      updatePrompt.state.version = '';
      updatePrompt.state.notes = '';
      updatePrompt.state.lastCheckAt = 0;
      updatePrompt.state.checkStatus = 'idle';
      updatePrompt.state.checkMessage = '';
      updatePrompt.state.whatsNew = null;
    }
    if (Object.hasOwn(payload, 'pendingVersion')) {
      updatePrompt.state.version = String(payload.pendingVersion ?? '');
    }
    if (Object.hasOwn(payload, 'pendingNotes')) {
      updatePrompt.state.notes = updatePrompt.normalizeReleaseNotes(payload.pendingNotes);
    }
    if (Object.hasOwn(payload, 'lastCheckAt')) {
      updatePrompt.state.lastCheckAt = Number(payload.lastCheckAt) || 0;
    }
    if (Object.hasOwn(payload, 'checkStatus')) {
      updatePrompt.state.checkStatus = String(payload.checkStatus ?? 'idle');
    }
    if (Object.hasOwn(payload, 'checkMessage')) {
      updatePrompt.state.checkMessage = String(payload.checkMessage ?? '');
    }
    // update-notes.json 저장 및 시작 시 1회 표시 판정까지 실제 파일 경로로 재현한다.
    if (payload.storedNotes && typeof payload.storedNotes === 'object') {
      const file = getNotesFile();
      const targetVersion = payload.storedNotes.version === 'current'
        ? getCurrentVersion()
        : String(payload.storedNotes.version ?? '');
      const record = file
        ? updateNotesStore.writeUpdateNotes(file, {
          version: targetVersion,
          notes: payload.storedNotes.notes,
          shown: payload.storedNotes.shown === true
        })
        : updatePrompt.createUpdateNotesRecord({
          version: targetVersion,
          notes: payload.storedNotes.notes,
          shown: payload.storedNotes.shown === true
        });
      const reloaded = file ? updateNotesStore.readUpdateNotes(file) : record;
      updatePrompt.state.whatsNew = updatePrompt.shouldShowWhatsNew({ currentVersion: getCurrentVersion(), record: reloaded })
        ? { version: reloaded.version, notes: reloaded.notes }
        : null;
    } else if (payload.reloadStoredNotes) {
      const file = getNotesFile();
      const reloaded = file ? updateNotesStore.readUpdateNotes(file) : null;
      updatePrompt.state.whatsNew = updatePrompt.shouldShowWhatsNew({ currentVersion: getCurrentVersion(), record: reloaded })
        ? { version: reloaded.version, notes: reloaded.notes }
        : null;
    }
    const next = snapshot();
    send?.('update-state-changed', next);
    return next;
  });
};
