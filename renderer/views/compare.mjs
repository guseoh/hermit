import { CHECK_REASONS, countText, verificationRecord } from '../core/check-report.mjs';
import { summarizeDiffTotals } from '../core/review-rules.mjs';
import { durationText } from '../core/time-format.mjs';
// 결과 비교(renderer/workspace에서 옮김, Phase 4 대형 모듈 분리): 같은 요청을 받은 여러 에이전트 작업(compareGroup)의 변경·검증을 나란히 보고,
// 공통 검증 프로필을 모든 후보에서 돌리고, 파일 단위로 골라 합치고, 하나를 남긴다. 후보마다 기준 커밋을 보이고 다르면 경고한다.
// 전역 스크립트(renderer/workspace·workbench-tools.js)의 함수와 상태(tasks, runtime, agentName, toolElement 등)를 쓴다.
// renderer/workspace·task-manager.mjs·오케스트레이터가 부르는 openCompare는 window에 둔다.
const comparing = new Set();
// 갈라진 채팅(chat-branch.mjs)도 같은 화면을 쓴다. 채팅이면 members가 후보를 주고, 여는 법(open)과 이름(label)·상태(state)를 스스로 안다.
async function openCompare(task) {
  const group = task.members?.() ?? tasks.filter(item => item.compareGroup && item.compareGroup === task.compareGroup);
  if (group.length < 2) { status('비교할 작업이 하나만 남았습니다.'); return; }
  const dialog = byId('compare-dialog');
  byId('compare-prompt').textContent = task.note ? task.note : task.comparePrompt ? '요청: ' + task.comparePrompt : '요청을 보낸 뒤 결과를 비교할 수 있습니다.';
  const columns = byId('compare-columns');
  const controls = byId('compare-tests');
  const profiles = loadToolSettings(runProfilesKey)[terminalFolderKey(task.worktree.root)] ?? [];
  const picker = toolElement('select');
  picker.setAttribute('aria-label', '공통 검증 프로필');
  for (const profile of profiles) picker.append(new Option(profile.name, profile.id));
  const busy = comparing.has(task.compareGroup);
  const run = button(busy ? '검증 중…' : '모든 작업에서 실행', async () => {
    const profile = profiles.find(entry => entry.id === picker.value);
    if (!profile || comparing.has(task.compareGroup)) return;
    comparing.add(task.compareGroup);
    run.disabled = true;
    run.textContent = '검증 중…';
    try {
      await Promise.all(group.map(async item => {
        const evidence = await api.workEvidence(item.cwd).catch(() => null);
        let result;
        try { result = await api.verifyProfile(item.cwd, profile.command, undefined, { needs: profile.needs }); }
        catch (error) { result = { result: '판정 불가', output: ipcMessage(error) }; }
        item.verification = verificationRecord(result, { profile, cwd: item.cwd, evidence, id: crypto.randomUUID() });
      }));
      persist();
    } finally {
      comparing.delete(task.compareGroup);
      if (dialog.open && dialog.dataset.group === task.compareGroup) openCompare(task).catch(report);
    }
  });
  run.disabled = busy || !profiles.length;
  dialog.dataset.group = task.compareGroup;
  const mergeTarget = toolElement('select');
  mergeTarget.setAttribute('aria-label', '선별 병합 대상 폴더');
  const nameOf = item => item.label ?? agentName(item);
  // 갈라진 채팅은 한쪽이 원본 저장소에서 일하기도 한다. 같은 폴더를 두 번 보이지 않는다.
  if (!group.some(item => item.cwd === task.worktree.root)) mergeTarget.append(new Option('원본 저장소 (' + (task.worktree?.root?.split(/[\\/]/).at(-1) || 'root') + ')', task.worktree.root));
  for (const item of group) mergeTarget.append(new Option(item.label ? item.label + ' · ' + item.cwd.split(/[\\/]/).at(-1) : agentName(item) + ' worktree', item.cwd));
  const mergeSelected = button('선택한 파일 합치기', async () => {
    const picked = [...columns.querySelectorAll('input[data-compare-pick]:checked')]
      .map(input => ({ sourceCwd: input.dataset.sourceCwd, file: input.dataset.file }));
    if (!picked.length) { status('합칠 파일을 먼저 선택하세요.'); return; }
    const targetCwd = mergeTarget.value;
    const ok = await confirmAction({
      title: '선택한 파일 합치기',
      details: [['대상 폴더', targetCwd], ['선택 파일', picked.length + '개']],
      note: '합치기 전에 대상 폴더의 Git 체크포인트를 남긴 뒤, 선택한 파일들을 복사(또는 삭제 반영)합니다.',
      confirmLabel: '합치기'
    });
    if (!ok) return;
    try {
      // v2 D4: 합치기 전 자동 체크포인트(채팅 턴과 같은 저장소 체크포인트). 남기지 못하면 합치지 않는다.
      let checkpoint = null;
      if (api.checkpointCreate) {
        // 체크포인트 ID는 UUID여야 한다(checkpoints.cjs). 비교를 연 작업의 ID를 쓴다.
        const checkpointKey = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(task.id) ? task.id : crypto.randomUUID();
        try { checkpoint = await api.checkpointCreate(targetCwd, checkpointKey, '선별 병합 전 · ' + (task.comparePrompt || '').slice(0, 60)); }
        catch (error) {
          if (!await confirmAction({ title: '체크포인트를 남기지 못했습니다', target: targetCwd, result: String(error?.message ?? error),
            note: '체크포인트 없이 합치면 되돌리기 어렵습니다.', confirmLabel: '그래도 합치기', danger: true })) return;
        }
      }
      const merged = await api.compareMergeFiles(targetCwd, picked);
      // v2 D4: 고르지 않은 후보(원본으로 쓰이지 않았고 대상도 아닌 worktree)를 바로 정리할 수 있게 한다.
      const used = new Set(picked.map(entry => entry.sourceCwd));
      const unchosen = group.filter(item => !item.open && item.worktree && !used.has(item.cwd) && item.cwd !== targetCwd);
      toast(`선별 병합 완료: 복사 ${merged.copied.length}개` + (merged.deleted.length ? ` · 삭제 ${merged.deleted.length}개` : '') + (checkpoint ? ' · 체크포인트 남김' : ''), {
        kind: 'info', timeout: unchosen.length ? 12000 : undefined,
        ...(unchosen.length ? { action: { label: `안 고른 worktree ${unchosen.length}개 정리`, run: async () => { for (const item of unchosen) await requestCloseTask(item); } } } : {})
      });
      // 병렬 단계의 고르기를 기다리는 파이프라인이 이 기록을 반영 근거로 쓴다(orchestrator.mjs).
      document.dispatchEvent(new CustomEvent('hermit-compare-merged', { detail: { targetCwd, copied: merged.copied, deleted: merged.deleted, at: Date.now() } }));
      refreshGit();
    } catch (error) { report(error); }
  });
  mergeSelected.id = 'compare-merge-selected';
  const scope = toolElement('p', '', 'tool-muted');
  const syncScope = () => {
    const profile = profiles.find(entry => entry.id === picker.value);
    scope.textContent = (profile ? group.length + '개 작업 검증 · ' + profile.command : '공통 검증 프로필 없음')
      + '  /  병합 대상 · ' + mergeTarget.value;
  };
  picker.onchange = mergeTarget.onchange = syncScope;
  syncScope();
  controls.replaceChildren(scope, picker, run, button('검증 상태 새로고침', () => openCompare(task)), mergeTarget, mergeSelected);
  if (!profiles.length) controls.append(button('공통 실행 프로필 설정', () => { dialog.close(); showRunProfiles(task.worktree.root); }));
  // 같은 조건 비교인지: 후보마다 시작(기준) 커밋이 같아야 diff·검증을 나란히 볼 수 있다.
  const bases = new Set(group.map(item => item.worktree?.head).filter(Boolean));
  const baseNote = byId('compare-base-note') ?? toolElement('p', '', 'compare-base-note');
  baseNote.id = 'compare-base-note';
  baseNote.dataset.warn = String(bases.size > 1);
  baseNote.textContent = bases.size > 1 ? '후보의 기준 커밋이 서로 다릅니다(' + [...bases].map(value => value.slice(0, 8)).join(', ') + ') — 같은 조건의 비교가 아닙니다.'
    : bases.size ? '모든 후보의 기준 커밋 ' + [...bases][0].slice(0, 8) : '기준 커밋 기록 없음';
  controls.after(baseNote);
  const shownFiles = 40;
  const previous = columns.querySelector('.compare-column[data-shown=true]')?.dataset.cwd;
  columns.replaceChildren(...group.map(item => {
    const column = document.createElement('section');
    column.className = 'compare-column';
    column.dataset.cwd = item.cwd;
    const head = document.createElement('header');
    const title = document.createElement('strong');
    title.textContent = nameOf(item);
    const state = document.createElement('small');
    state.textContent = item.state ?? (taskStatus(runtime(item)) || window.hermitStateNames.STATE_NAMES.idle);
    const baseLabel = document.createElement('small');
    baseLabel.className = 'compare-base';
    baseLabel.textContent = item.worktree?.head ? '기준 ' + item.worktree.head.slice(0, 8) : '기준 없음';
    baseLabel.title = [item.worktree?.branch, item.cwd].filter(Boolean).join('\n');
    if (bases.size > 1) baseLabel.dataset.warn = 'true';
    head.append(title, state, baseLabel);
    const files = document.createElement('div');
    files.className = 'compare-files';
    files.textContent = '변경을 확인하는 중…';
    const actions = document.createElement('div');
    actions.className = 'compare-actions';
    const open = button(item.open ? '이 채팅 열기' : '이 작업 열기', () => { dialog.close(); (item.open ?? (() => chooseTask(item)))(); });
    const keep = button('이 결과 남기기', async () => {
      dialog.close();
      for (const other of group.filter(entry => entry !== item)) await requestCloseTask(other);
      chooseTask(item);
    });
    keep.className = 'primary';
    actions.append(open, ...(item.open ? [] : [keep])); // 채팅은 하나를 남긴다고 다른 대화를 닫지 않는다
    column.append(head, files, actions);
    const verification = toolElement('details');
    const result = item.verification;
    const verdict = toolElement('summary', result ? [result.profile, result.result, CHECK_REASONS[result.reason], countText(result.counts)].filter(Boolean).join(' · ') +
      (Number.isFinite(result.duration) ? ' · ' + durationText(result.duration, { precise: true }) : '') : '검증 전');
    verdict.className = 'verification-result';
    verdict.dataset.label = verdict.textContent;
    verification.append(verdict);
    if (result) verification.append(toolElement('code', result.command), toolElement('pre', result.output));
    column.insertBefore(verification, actions);
    const base = item.worktree.head;
    (base ? api.treeReport(item.cwd, base, true) : api.gitStatus(item.cwd)).then(snapshot => {
      if (result?.tree && snapshot.tree && (result.treeAfter || result.tree) !== snapshot.tree) verdict.append(' · 변경 후 재실행 필요');
      const changed = snapshot.files ?? [];
      const { fileCount, added, removed } = summarizeDiffTotals(changed);
      const summary = document.createElement('p');
      summary.className = 'compare-summary';
      summary.textContent = changed.length ? '파일 ' + fileCount + '개 · +' + added + ' −' + removed : '아직 바뀐 파일이 없습니다.';
      const list = document.createElement('ul');
      for (const file of changed.slice(0, shownFiles)) {
        const row = document.createElement('li');
        const pick = document.createElement('label');
        pick.className = 'compare-file-pick';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.dataset.comparePick = '1';
        box.dataset.sourceCwd = item.cwd;
        box.dataset.file = file.name;
        const label = document.createElement('span');
        label.textContent = file.name + (Number.isFinite(file.added) ? '  +' + file.added + ' −' + file.removed : file.kind === 'new' ? '  (새 파일)' : '');
        pick.append(box, label);
        row.append(pick);
        list.append(row);
      }
      files.replaceChildren(summary, list);
      if (changed.length > shownFiles) files.append(toolElement('p', '+' + (changed.length - shownFiles) + '개 파일 더 있음 (diff에서 확인)', 'tool-muted'));
      if (base) {
        const diff = toolElement('details');
        diff.append(toolElement('summary', '기준 ' + base.slice(0, 8) + ' 대비 diff'), toolElement('pre', snapshot.diff));
        files.append(diff);
      } else files.prepend(toolElement('small', '시작 커밋 기록 없음 · 미커밋 변경'));
    }, () => { files.textContent = '변경을 읽지 못했습니다.'; });
    return column;
  }));
  dialog.querySelector('.compare-switch')?.remove();
  if (group.length > 1) {
    const picker = document.createElement('select');
    picker.className = 'compare-switch';
    picker.ariaLabel = '같은 항목으로 비교 대상 전환';
    group.forEach((item, i) => picker.add(new Option(nameOf(item), String(i))));
    picker.selectedIndex = Math.max(0, group.findIndex(item => item.cwd === previous));
    const show = () => {
      const current = columns.querySelector('[data-shown=true]');
      const children = [...(current?.children || [])];
      const index = children.findIndex(child => child.getBoundingClientRect().bottom > dialog.getBoundingClientRect().top);
      const top = children[index]?.getBoundingClientRect().top;
      [...columns.children].forEach((column, i) => { column.dataset.shown = String(i === picker.selectedIndex); });
      const next = columns.children[picker.selectedIndex]?.children[index];
      if (next && top != null) dialog.scrollTop += next.getBoundingClientRect().top - top;
    };
    picker.onchange = show;
    columns.before(picker);
    show();
  }
  if (!dialog.open) dialog.showModal();
  clearTimeout(dialog.verifyTimer);
  const refreshVerdicts = async () => {
    if (!dialog.open || dialog.dataset.group !== task.compareGroup) return;
    if (!document.hidden) await Promise.all(group.map(async (item, index) => { // 창이 숨은 동안에는 Git을 띄우지 않는다
      const saved = item.verification;
      const summary = columns.children[index]?.querySelector('.verification-result');
      if (!saved?.tree || !summary) return;
      try {
        const { tree } = await api.treeReport(item.cwd);
        if (summary.isConnected) summary.textContent = summary.dataset.label + (tree === saved.tree ? '' : ' · 변경 후 재실행 필요');
      } catch { if (summary.isConnected) summary.textContent = summary.dataset.label + ' · 현재 상태 확인 불가'; }
    }));
    if (dialog.open && columns.firstChild === firstColumn) dialog.verifyTimer = setTimeout(refreshVerdicts, 30000);
  };
  const firstColumn = columns.firstChild;
  dialog.verifyTimer = setTimeout(refreshVerdicts, 30000);
}

window.openCompare = openCompare;
