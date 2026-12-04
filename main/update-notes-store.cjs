// 업데이트 패치 내역(update-notes.json) 저장소.
// update-downloaded에서 버전과 정규화된 내역을 저장하고, 업데이트 뒤 첫 실행에서 한 번 보여 준 뒤 shown=true로 기록한다.
const fs = require('node:fs');
const path = require('node:path');
const { createUpdateNotesRecord } = require('./update-prompt.cjs');

function readUpdateNotes(file) {
  if (!file) return null;
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const record = createUpdateNotesRecord({
      version: parsed.version,
      notes: typeof parsed.notes === 'string' ? parsed.notes : '',
      shown: parsed.shown === true
    });
    return record.version ? record : null;
  } catch {
    return null;
  }
}

function writeUpdateNotes(file, input) {
  if (!file) return null;
  const record = createUpdateNotesRecord(input);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(record, null, 2), 'utf8');
    return record;
  } catch {
    return null;
  }
}

function markUpdateNotesSeen(file, version) {
  const target = typeof version === 'string' ? version.trim().replace(/^v/i, '') : '';
  const existing = readUpdateNotes(file);
  if (existing && (!target || existing.version === target)) {
    return writeUpdateNotes(file, { ...existing, shown: true });
  }
  if (!target) return existing;
  return writeUpdateNotes(file, { version: target, notes: '', shown: true });
}

module.exports = { readUpdateNotes, writeUpdateNotes, markUpdateNotesSeen };
