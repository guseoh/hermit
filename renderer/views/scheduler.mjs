// 예약·반복 작업(Scheduled Tasks) 관리 화면(renderer/views/scheduler.mjs).
export async function showSchedulerDialog(defaultCwd) {
  const content = toolDialog('예약·반복 작업');
  const cwd = defaultCwd || actionTask()?.cwd || reviewCwd() || await api.home();

  const listBox = toolElement('div', '', 'scheduler-list');
  listBox.id = 'scheduler-list';

  const form = document.createElement('form');
  form.className = 'scheduler-form';
  const nameInput = document.createElement('input');
  nameInput.id = 'scheduler-name';
  nameInput.placeholder = '작업 이름 (예: 정기 단위 테스트)';
  nameInput.required = true;
  nameInput.maxLength = 80;
  nameInput.setAttribute('aria-label', '작업 이름');

  const cmdInput = document.createElement('input');
  cmdInput.id = 'scheduler-command';
  cmdInput.placeholder = 'PowerShell 명령 한 줄 (예: npm test)';
  cmdInput.required = true;
  cmdInput.maxLength = 500;
  cmdInput.setAttribute('aria-label', 'PowerShell 명령');

  const intervalInput = document.createElement('input');
  intervalInput.id = 'scheduler-interval';
  intervalInput.type = 'number';
  intervalInput.min = '1';
  intervalInput.max = '1440';
  intervalInput.value = '60';
  intervalInput.setAttribute('aria-label', '실행 주기(분)');

  const cwdInput = document.createElement('input');
  cwdInput.id = 'scheduler-cwd';
  cwdInput.value = cwd;
  cwdInput.required = true;
  cwdInput.setAttribute('aria-label', '실행 폴더');
  const pickFolder = button('폴더 선택…', async () => {
    const folder = await api.folder();
    if (folder) cwdInput.value = folder;
  });
  pickFolder.className = 'ghost';
  const cwdRow = toolElement('div', '', 'scheduler-form-row');
  cwdRow.append(cwdInput, pickFolder);

  const feedback = toolElement('p', '', 'tool-error');
  feedback.hidden = true;

  const addBtn = document.createElement('button');
  addBtn.type = 'submit';
  addBtn.id = 'scheduler-add';
  addBtn.className = 'primary';
  addBtn.textContent = '예약 추가';

  const row1 = toolElement('div', '', 'scheduler-form-row');
  row1.append(nameInput, intervalInput, toolElement('small', '분마다'));
  form.append(row1, cmdInput, cwdRow, feedback, addBtn);

  const render = async () => {
    const jobs = await api.schedulerList();
    if (!jobs.length) {
      listBox.replaceChildren(toolElement('p', '등록된 예약 작업이 없습니다. 아래에서 정기 테스트·점검 명령을 추가하세요.', 'tool-muted'));
      return;
    }
    listBox.replaceChildren(...jobs.map(job => {
      const card = toolElement('div', '', 'scheduler-card');
      const head = toolElement('div', '', 'scheduler-card-head');
      const title = toolElement('strong', `${job.name} (매 ${job.intervalMinutes}분)`);
      const badge = toolElement('span', job.running ? '실행 중' : !job.enabled ? '일시정지' : job.lastStatus === 'ok' ? '성공' : job.lastStatus === 'failed' ? '실패' : '대기', 'pipeline-badge');
      badge.dataset.status = job.running ? 'running' : job.lastStatus === 'ok' ? 'completed' : job.lastStatus === 'failed' ? 'failed' : 'pending';
      if (job.lastRunAt) badge.title = '마지막 실행 ' + new Date(job.lastRunAt).toLocaleString('ko-KR');
      head.append(title, badge);
      const meta = toolElement('small', `${job.cwd} · ${job.command}`, 'tool-muted');
      const actions = toolElement('div', '', 'scheduler-card-actions');
      const toggle = button(job.enabled ? '일시정지' : '활성화', async () => {
        await api.schedulerSave({ ...job, enabled: !job.enabled });
        await render();
      });
      const run = button('지금 실행', async () => {
        run.disabled = true;
        run.textContent = '실행 중…';
        try {
          const res = await api.schedulerRun(job.id);
          toast(`${job.name}: ${res.ok ? '성공' : '실패'}`, { kind: res.ok ? 'info' : 'warn' });
        } catch (error) { report(error); }
        await render();
      });
      const del = button('삭제', async () => {
        if (!await confirmAction({ title: '예약 작업을 지울까요?', target: job.name, details: [job.command], confirmLabel: '삭제', danger: true })) return;
        await api.schedulerDelete(job.id);
        await render();
      });
      del.className = 'ghost';
      actions.append(toggle, run, del);
      card.append(head, meta, actions);
      if (job.lastOutput) {
        const details = toolElement('details', '');
        details.append(toolElement('summary', '최근 실행 출력'), toolElement('pre', job.lastOutput));
        card.append(details);
      }
      return card;
    }));
  };

  form.onsubmit = async event => {
    event.preventDefault();
    feedback.hidden = true;
    try {
      await api.schedulerSave({
        name: nameInput.value.trim(),
        command: cmdInput.value.trim(),
        cwd: cwdInput.value.trim(),
        intervalMinutes: Number(intervalInput.value) || 60,
        enabled: true
      });
      nameInput.value = '';
      cmdInput.value = '';
      await render();
    } catch (error) {
      feedback.textContent = ipcMessage(error);
      feedback.hidden = false;
    }
  };

  const closeBtn = button('닫기', () => toolsDialog.close());
  closeBtn.className = 'ghost';
  const footer = toolElement('div', '', 'actions');
  footer.append(closeBtn);
  content.append(listBox, form, footer);
  await render();
}

window.workbench?.onScheduleRan?.(result => {
  toast(`예약 작업 "${result.name}" ${result.ok ? '완료' : '실패'}`, { kind: result.ok ? 'info' : 'warn' });
});

window.showSchedulerDialog = showSchedulerDialog;
