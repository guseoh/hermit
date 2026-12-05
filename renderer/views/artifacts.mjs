// Phase 5 리뷰 산출물 화면: 작업의 검증 로그·미리보기 캡처를 코드 상태(작업 트리 지문)별로 묶어 보여 주고,
// 캡처를 열면 바로 앞 코드 상태의 캡처를 옆에 두어 수정 전후를 비교한다. 저장·보존 한도는 main/artifacts.cjs.
// 검토 머리줄(review-header.mjs)이 검증을 마치면 로그를, 미리보기 탭(workbench-tools.js)의 '스크린샷'이 캡처를 남긴다.

// 코드 상태별 묶음. entries는 최근 것이 앞. 지문이 없는 항목은 '알 수 없음' 묶음 하나로.
export function groupByState(entries = []) {
  const groups = new Map();
  for (const entry of entries) {
    const key = entry.tree ?? 'unknown';
    if (!groups.has(key)) groups.set(key, { tree: entry.tree ?? null, head: entry.head ?? null, latest: entry.at, first: entry.at, entries: [] });
    const group = groups.get(key);
    group.entries.push(entry);
    group.latest = Math.max(group.latest, entry.at);
    group.first = Math.min(group.first, entry.at);
  }
  return [...groups.values()].sort((a, b) => b.latest - a.latest);
}

// 이 캡처보다 앞 코드 상태(다른 지문)에서 남긴 가장 최근 캡처. 수정 전 화면.
export function previousCapture(entries = [], entry) {
  return entries.filter(item => item.kind === 'capture' && item.id !== entry.id && item.at < entry.at && (item.tree ?? 'unknown') !== (entry.tree ?? 'unknown'))
    .sort((a, b) => b.at - a.at)[0] ?? null;
}

export function formatBytes(bytes = 0) {
  return bytes < 1024 ? bytes + 'B' : bytes < 1024 * 1024 ? (bytes / 1024).toFixed(1) + 'KB' : (bytes / 1024 / 1024).toFixed(1) + 'MB';
}

export function verificationLog(task, verification) {
  return [`$ ${verification.command ?? ''}`, `# ${verification.profile ?? ''} · ${verification.result ?? ''} · ${task.cwd ?? ''}`, '', String(verification.output ?? '')].join('\n');
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };
  const time = at => new Date(at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const short = tree => tree ? tree.slice(0, 8) : '알 수 없음';

  async function saveVerification(task, verification) {
    if (!task?.id || !verification) return null;
    return api.artifactSave({ taskId: task.id, kind: 'verify', label: verification.profile ?? '검증', result: verification.result ?? '',
      tree: verification.tree, head: verification.head, branch: verification.branch, cwd: task.cwd, text: verificationLog(task, verification) }).catch(() => null);
  }

  async function saveCapture(task, file, label = '미리보기') {
    if (!task?.id || !file) return null;
    const evidence = await api.workEvidence(task.cwd).catch(() => null);
    return api.artifactSave({ taskId: task.id, kind: 'capture', label, tree: evidence?.tree, head: evidence?.head, branch: evidence?.branch, cwd: task.cwd, source: file }).catch(() => null);
  }

  async function view(entry, entries, slot) {
    slot.replaceChildren(el('p', 'tool-muted', '여는 중…'));
    try {
      const shown = await api.artifactRead(entry.id);
      if (entry.kind === 'verify') { slot.replaceChildren(el('pre', 'artifact-log', shown.text)); return; }
      const pair = el('div', 'artifact-pair');
      const figure = (title, url) => { const box = el('figure'); const img = el('img'); img.src = url; img.alt = title; box.append(img, el('figcaption', '', title)); return box; };
      const before = previousCapture(entries, entry);
      if (before) {
        const old = await api.artifactRead(before.id).catch(() => null);
        if (old) pair.append(figure('수정 전 · ' + short(before.tree) + ' · ' + time(before.at), old.dataUrl));
      }
      pair.append(figure((before ? '수정 후 · ' : '') + short(entry.tree) + ' · ' + time(entry.at), shown.dataUrl));
      slot.replaceChildren(pair);
    } catch (error) { slot.replaceChildren(el('p', 'tool-error', ipcMessage(error))); }
  }

  async function open(task) {
    if (!task) { toast('작업을 먼저 고르세요.', { kind: 'warn' }); return; }
    const content = toolDialog('리뷰 산출물 · ' + task.name);
    content.classList.add('artifact-view');
    const [listed, evidence] = await Promise.all([api.artifactList(task.id), api.workEvidence(task.cwd).catch(() => null)]);
    const { entries, totalBytes, count, limits } = listed;
    content.append(el('p', 'tool-muted', `이 작업 ${entries.length}개 · 전체 ${count}개 ${formatBytes(totalBytes)} / ${formatBytes(limits.maxBytes)} · ${Math.round(limits.maxAgeMs / 86400000)}일 보존, 작업당 ${limits.perTask}개. 넘으면 오래된 것부터 지웁니다.`));
    if (!entries.length) { content.append(el('p', 'tool-muted', '아직 없습니다. 머리줄의 검증 실행이나 미리보기 탭의 스크린샷이 여기에 남습니다.')); return; }
    const groups = groupByState(entries);
    for (const group of groups) {
      const box = el('details', 'artifact-group');
      box.open = group === groups[0];
      const verifies = group.entries.filter(item => item.kind === 'verify').length;
      const captures = group.entries.length - verifies;
      const summary = el('summary', '', `코드 상태 ${short(group.tree)}${group.tree && group.tree === evidence?.tree ? ' (지금 코드)' : ''} · ${time(group.latest)} · 검증 ${verifies} · 캡처 ${captures}`);
      box.dataset.tree = group.tree ?? '';
      box.append(summary);
      for (const entry of group.entries) {
        const row = el('div', 'artifact-row');
        row.dataset.kind = entry.kind;
        row.dataset.id = entry.id;
        const text = el('span', '', (entry.kind === 'verify' ? '검증 · ' : '캡처 · ') + entry.label + (entry.result ? ' · ' + entry.result : '') + ' · ' + time(entry.at) + ' · ' + formatBytes(entry.bytes));
        if (entry.result) text.dataset.result = entry.result;
        const actions = el('span', 'tool-actions');
        const slot = el('div', 'artifact-slot');
        actions.append(button('보기', () => view(entry, entries, slot)), button('파일 열기', () => api.artifactOpen(entry.id).catch(report)),
          button('삭제', async () => { await api.artifactRemove(entry.id); row.remove(); slot.remove(); }));
        row.append(text, actions);
        box.append(row, slot);
      }
      content.append(box);
    }
  }

  window.hermitArtifacts = { saveVerification, saveCapture, open, groupByState, previousCapture };
}
