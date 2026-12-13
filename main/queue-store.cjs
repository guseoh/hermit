// 작업 큐·인계 보류의 권위 기록(T03, 설계 3.2 저장 결정): userData/runs/handoffs-v2.json.
// 렌더러는 커밋마다 동기 IPC로 스냅샷 전체를 보내고, 이 모듈은 expectedRevision이 맞을 때만 임시 파일 기록 →
// fsync → 교체 순서로 쓴다. 교체가 끝난 뒤에만 성공을 돌려준다(강제 종료 뒤에도 마지막 성공 커밋이 남는다).
// 손상된 파일은 덮어쓰지 않고 옆에 보존한 뒤(.corrupt-시각) 읽기 실패를 알린다.
const fs = require('node:fs');
const path = require('node:path');

const version = 2;
const maxItemsPerQueue = 20;
const maxText = 64 * 1024;
const maxBytes = 2 * 1024 * 1024;
const idPattern = /^[\w:.-]{1,120}$/;

function validate(state) {
  if (!state || state.version !== version || typeof state.queues !== 'object' || Array.isArray(state.queues) ||
      !Array.isArray(state.paused) || !Array.isArray(state.holds) || !Number.isSafeInteger(state.revision) || state.revision < 0) {
    throw new Error('대기열 형식 오류');
  }
  const ids = new Set();
  for (const [taskId, rows] of Object.entries(state.queues)) {
    if (!idPattern.test(taskId) || !Array.isArray(rows) || rows.length > maxItemsPerQueue) throw new Error('대기열 형식 오류');
    for (const item of rows) {
      if (!item || typeof item.queueItemId !== 'string' || !idPattern.test(item.queueItemId) || ids.has(item.queueItemId) ||
          typeof item.text !== 'string' || item.text.length > maxText) throw new Error('대기열 항목 오류');
      ids.add(item.queueItemId);
    }
  }
  for (const id of [...state.paused, ...(state.pending ?? [])]) if (typeof id !== 'string' || !idPattern.test(id)) throw new Error('대기열 형식 오류');
  for (const entry of state.holds) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !entry[1] || typeof entry[1].from !== 'string' || !Array.isArray(entry[1].held)) throw new Error('보류 형식 오류');
  }
  return state;
}

function createQueueStore(file, { now = Date.now } = {}) {
  let revision = null; // 마지막으로 디스크에 쓴(또는 읽은) 버전
  // 파일이 있는데 잠깐 못 읽었으면(EBUSY·EACCES 등) 다시 읽을 때까지 쓰지 않는다(옛 사본으로 덮어쓰지 않게).
  let unreadable = false;

  function load() {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') { revision = null; unreadable = false; return { ok: true, state: null }; }
      unreadable = true;
      return { ok: false, error: 'read-failed' };
    }
    try {
      const state = validate(JSON.parse(text));
      revision = state.revision;
      unreadable = false;
      return { ok: true, state };
    } catch {
      const kept = file + '.corrupt-' + now();
      try { fs.renameSync(file, kept); } catch {}
      revision = null;
      unreadable = false;
      return { ok: false, error: 'corrupt', kept: path.basename(kept) };
    }
  }

  // expectedRevision: 렌더러가 마지막으로 성공했다고 아는 버전(처음이면 null).
  function save(state, expectedRevision) {
    try { validate(state); } catch (error) { return { ok: false, error: 'invalid', message: error.message }; }
    if (unreadable) {
      // 다시 읽어 본다. 읽히면 그 버전으로 충돌 검사를 하고(렌더러는 충돌이면 다시 불러옴), 여전히 못 읽으면 쓰지 않는다.
      const again = load();
      if (!again.ok && again.error === 'read-failed') return { ok: false, error: 'read-failed' };
    }
    if (revision !== null && expectedRevision !== revision) return { ok: false, error: 'conflict', revision };
    if (state.revision <= (revision ?? -1)) return { ok: false, error: 'conflict', revision };
    const text = JSON.stringify(state);
    if (Buffer.byteLength(text) > maxBytes) return { ok: false, error: 'too-large' };
    const temporary = file + '.' + process.pid + '.tmp';
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const handle = fs.openSync(temporary, 'w');
      try { fs.writeSync(handle, text); fs.fsyncSync(handle); } finally { fs.closeSync(handle); }
      fs.renameSync(temporary, file);
    } catch (error) {
      try { fs.rmSync(temporary, { force: true }); } catch {}
      return { ok: false, error: 'write-failed', message: error.code ?? error.message };
    }
    revision = state.revision;
    return { ok: true, revision };
  }

  return { load, save, get revision() { return revision; } };
}

module.exports = { createQueueStore, validate, version, maxItemsPerQueue };
