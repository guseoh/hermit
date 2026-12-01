// Markdown 노트 파일 저장 서비스(main/ipc/notes.cjs) 단위 테스트:
// 원자적 쓰기·파일명 중복 방지·외부 변경 충돌 감지·이름 바꾸기·초안 옮기기·경로 탈출 차단.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createNotesService, sanitizeFileName } = require('../main/ipc/notes.cjs');

test('노트 파일명 정리 및 중복 회피, 원자적 쓰기와 외부 변경 충돌 감지', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-notes-data-'));
  const notesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-notes-vault-'));
  try {
    assert.equal(sanitizeFileName('할 일: <A/B>?'), '할 일 A B');
    const svc = createNotesService({ userDataDir: userData });
    await svc.setFolder(notesDir);

    const w1 = await svc.writeNote({ suggestedTitle: '회의 메모', text: '# 회의 메모\n첫 줄' });
    assert.equal(w1.created, true);
    assert.equal(w1.name, '회의 메모');
    assert.ok(fs.existsSync(w1.file));

    const w2 = await svc.writeNote({ suggestedTitle: '회의 메모', text: '두 번째' });
    assert.equal(w2.name, '회의 메모 2');

    // 외부에서 수정된 경우 expectedMtimeMs가 오래되면 conflict를 반환하고 덮어쓰지 않는다.
    fs.writeFileSync(w1.file, '외부에서 수정됨', 'utf8');
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(w1.file, future, future);
    const conflict = await svc.writeNote({ file: w1.file, text: '내 수정', expectedMtimeMs: w1.mtimeMs });
    assert.equal(conflict.conflict, true);
    assert.equal(conflict.diskText, '외부에서 수정됨');
    assert.equal(fs.readFileSync(w1.file, 'utf8'), '외부에서 수정됨');

    // force: true면 덮어쓴다.
    const forced = await svc.writeNote({ file: w1.file, text: '강제 저장', expectedMtimeMs: w1.mtimeMs, force: true });
    assert.equal(forced.conflict, false);
    assert.equal(fs.readFileSync(w1.file, 'utf8'), '강제 저장');

    // 이름 바꾸기
    const renamed = await svc.renameNote({ file: w1.file, newTitle: '주간 회의' });
    assert.equal(renamed.name, '주간 회의');
    assert.ok(fs.existsSync(renamed.file));
    assert.ok(!fs.existsSync(w1.file));

    // 노트 폴더 밖 파일 접근 차단
    await assert.rejects(() => svc.readNote(path.join(os.tmpdir(), 'outside.md')));

    // 목록 조회
    const list = await svc.listNotes();
    assert.equal(list.notes.length, 2);

    // 휴지통(삭제)
    await svc.trashNote(renamed.file);
    assert.equal((await svc.listNotes()).notes.length, 1);
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(notesDir, { recursive: true, force: true });
  }
});

test('노트 폴더 설정 시 pending 노트와 기존 localStorage 초안을 모두 옮긴다', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-notes-mig-data-'));
  const notesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-notes-mig-vault-'));
  try {
    const svc = createNotesService({ userDataDir: userData });
    // 폴더 미설정 상태에서 쓰면 notes-pending에 저장된다.
    const pending = await svc.writeNote({ suggestedTitle: '임시 노트', text: '임시 내용' });
    assert.ok(pending.file.includes('notes-pending'));

    await svc.setFolder(notesDir);
    const res = await svc.migrateDrafts({
      folder: notesDir,
      drafts: [
        { name: '예전 초안', text: '로컬스토리지 내용' },
        { name: '이미 파일', text: '건너뜀', file: 'C:\\some\\file.md' }
      ]
    });
    assert.equal(res.moved, 2);
    const list = await svc.listNotes();
    assert.equal(list.notes.length, 2);
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(notesDir, { recursive: true, force: true });
  }
});
