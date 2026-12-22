// G4c 헝크·줄 단위 스테이징(T-D15): 검토 패널 diff(renderer/workspace openPatch)에서
// - 고른 줄: 떠 있는 줄 동작 막대(#patch-float)에 [스테이지]·[버리기](작업 트리) 또는 [스테이지 취소](스테이징됨)
// - 헝크: 헝크 머리 줄 오른쪽에 같은 단추
// patch는 diff.mjs의 selectionPatch(순수 함수)로 만들고, main의 git-apply-patch가 --check를 거쳐 적용한다.
// 버리기는 main이 먼저 자동 백업을 만들고, 기존 파일 버리기처럼 10초 동안 [되돌리기]를 준다.
const actionsFor = { unstaged: ['stage', 'discard'], staged: ['unstage'] };
const labels = {
  stage: ['스테이지', '고른 줄을 스테이지 (git apply --cached)', '이 헝크 스테이지'],
  unstage: ['스테이지 취소', '고른 줄을 스테이지에서 뺌 (git apply --cached --reverse)', '이 헝크 스테이지 취소'],
  discard: ['버리기', '고른 줄의 변경을 작업 트리에서 버림 (자동 백업, 되돌리기 가능)', '이 헝크 버리기 (자동 백업)']
};

const current = () => (typeof chosenPatch === 'undefined' ? undefined : chosenPatch);

async function apply(action, indexes) {
  const patch = current();
  if (!patch?.content || !indexes.length) return;
  const reverse = action !== 'stage';
  const text = diffView.selectionPatch(patch.content, indexes, { reverse });
  if (!text) { toast('이 diff는 줄·헝크 단위로 적용할 수 없습니다 (새 파일·이름 변경·바이너리·모드 변경)', { kind: 'info', timeout: 4000 }); return; }
  try {
    const result = await api.gitApplyPatch(patch.cwd, text, { cached: action !== 'discard', reverse });
    // 고른 줄을 비워야 새로고침이 diff를 새 내용으로 다시 연다(고른 줄이 있으면 보존한다).
    if (patch.selected?.size) document.getElementById('patch-float-clear')?.click();
    window.refreshGit?.(true);
    window.hermitGitStatusbar?.refresh(true);
    const count = indexes.length + '줄';
    if (action === 'discard') {
      toast(result.file + ' ' + count + ' 변경을 버렸습니다', {
        timeout: 10000,
        action: result.backupRef ? {
          label: '되돌리기',
          run: async () => {
            await api.checkpointRestore(result.root, result.backupTaskId, result.backupRef);
            window.refreshGit?.(true);
            toast(result.file + ' 변경을 복원했습니다', { kind: 'info', timeout: 2500 });
          }
        } : undefined
      });
    } else toast(result.file + ' ' + count + (action === 'stage' ? ' 스테이지했습니다' : ' 스테이지에서 뺐습니다'), { kind: 'info', timeout: 2500 });
  } catch (error) { report(error); }
}

function setup() {
  const area = document.getElementById('patch-lines');
  const float = document.getElementById('patch-float');
  if (!area || !float) return;
  const floatButtons = {};
  for (const action of ['stage', 'unstage', 'discard']) {
    const item = button(labels[action][0], () => {
      const patch = current();
      if (patch?.selected?.size) apply(action, [...patch.selected.keys()]);
    });
    item.className = 'patch-float-stage';
    item.dataset.stageAction = action;
    item.title = labels[action][1];
    item.hidden = true;
    floatButtons[action] = item;
  }
  const clear = document.getElementById('patch-float-clear');
  for (const item of Object.values(floatButtons)) float.insertBefore(item, clear);

  // diff를 다시 그릴 때마다(새 파일을 열거나 새로고침) 지금 종류에 맞는 단추를 단다.
  const decorate = () => {
    const patch = current();
    const actions = actionsFor[patch?.kind] ?? [];
    for (const [action, item] of Object.entries(floatButtons)) item.hidden = !actions.includes(action);
    for (const row of area.querySelectorAll('.patch-row.hunk')) {
      if (row.querySelector('.hunk-actions') || !actions.length || row.dataset.index === undefined) continue;
      const group = document.createElement('span');
      group.className = 'hunk-actions';
      for (const action of actions) {
        const item = button(action === 'discard' ? '버리기' : labels[action][0], () => {
          const target = current();
          if (target?.content) apply(action, diffView.hunkChangeIndexes(target.content, Number(row.dataset.index)));
        });
        item.className = 'hunk-action';
        item.dataset.stageAction = action;
        item.title = item.ariaLabel = labels[action][2];
        group.append(item);
      }
      row.append(group);
    }
  };
  new MutationObserver(decorate).observe(area, { childList: true });
  window.hermitHunkStage = { apply, decorate };
}

if (typeof document !== 'undefined') setup();
