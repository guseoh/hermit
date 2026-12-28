// G4c 헝크·줄 단위 스테이징(T-D15): 검토 패널 diff(renderer/workspace openPatch)에서
// - 고른 줄: 떠 있는 줄 동작 막대(#patch-float)에 [스테이지]·[버리기](작업 트리) 또는 [스테이지 취소](스테이징됨)
// - 헝크: 헝크 머리 줄 오른쪽에 같은 단추
// patch는 diff.mjs의 selectionPatch(순수 함수)로 만들고, main의 git-apply-patch가 --check를 거쳐 적용한다.
// 버리기는 main이 먼저 자동 백업을 만들고, 기존 파일 버리기처럼 10초 동안 [되돌리기]를 준다.
import { confirmDiscard } from './discard.mjs';
const actionsFor = { unstaged: ['stage', 'discard'], staged: ['unstage'] };
const labels = {
  stage: ['스테이지', '고른 줄을 스테이지 (git apply --cached)', '이 헝크 스테이지'],
  unstage: ['스테이지 취소', '고른 줄을 스테이지에서 뺌 (git apply --cached --reverse)', '이 헝크 스테이지 취소'],
  discard: ['버리기…', '선택한 변경 버리기…', '이 변경 묶음 버리기…']
};

const current = () => (typeof chosenPatch === 'undefined' ? undefined : chosenPatch);

async function apply(action, indexes) {
  const patch = current();
  const area = document.getElementById('patch-lines');
  if (!patch?.content || !indexes.length || area.hasAttribute('aria-busy')) return;
  const reverse = action !== 'stage';
  const text = diffView.selectionPatch(patch.content, indexes, { reverse });
  if (!text) { toast('이 diff는 줄·헝크 단위로 적용할 수 없습니다 (새 파일·이름 변경·바이너리·모드 변경)', { kind: 'info', timeout: 4000 }); return; }
  const lock = busy => {
    if (busy) area.setAttribute('aria-busy', 'true');
    else area.removeAttribute('aria-busy');
    for (const item of document.querySelectorAll('.hunk-action, .patch-float-stage')) item.disabled = busy;
  };
  lock(true);
  try {
    if (action === 'discard') {
      const result = await confirmDiscard({
        cwd: patch.cwd, file: patch.name, kind: patch.kind, originalDiff: patch.content, count: indexes.length, anchor: area, retry: async () => {
          const latest = await api.gitDiff(patch.cwd, patch.name, patch.kind);
          const shown = current();
          if (shown?.cwd !== patch.cwd || shown?.name !== patch.name || shown?.kind !== patch.kind ||
              shown?.content !== patch.content || latest !== patch.content || window.reviewCwd?.() !== patch.cwd) {
            toast('파일이 바뀌었습니다. 최신 변경에서 줄을 다시 선택하세요.', { kind: 'warn' });
            if (window.reviewCwd?.() === patch.cwd && current()?.name === patch.name) {
              document.getElementById('patch-float-clear')?.click();
              await window.refreshGit?.(true);
            }
            return;
          }
          return apply(action, [...indexes]);
        },
        summary: text.split('\n').filter(s => /^[+-](?![+-]{2})/.test(s)).slice(0, 4).join('\n').slice(0, 280),
        valid: () => {
          // 강제 새로고침은 같은 diff도 새 객체로 그린다. 대상과 원문을 대조한다.
          const shown = current();
          return shown?.cwd === patch.cwd && window.reviewCwd?.() === patch.cwd &&
            shown.name === patch.name && shown.kind === patch.kind && shown.content === patch.content;
        },
        apply: (expected, discardId) => api.gitApplyPatch(patch.cwd, text, { reverse, expected, discardId })
      });
      if (!result || window.reviewCwd?.() !== patch.cwd || current()?.name !== patch.name) return;
    } else await api.gitApplyPatch(patch.cwd, text, { cached: true, reverse });
    if (current() !== patch && (action !== 'discard' || current()?.cwd !== patch.cwd ||
        current()?.name !== patch.name || current()?.kind !== patch.kind || current()?.content !== patch.content)) return;
    // 고른 줄을 비워야 새로고침이 diff를 새 내용으로 다시 연다(고른 줄이 있으면 보존한다).
    if (patch.selected?.size) document.getElementById('patch-float-clear')?.click();
    await window.refreshGit?.(true);
    window.hermitGitStatusbar?.refresh(true);
    if (action !== 'discard') toast(patch.name + ' ' + indexes.length + '줄' + (action === 'stage' ? ' 스테이지했습니다' : ' 스테이지에서 뺐습니다'), { kind: 'info', timeout: 2500 });
  } catch (error) { report(error); }
  finally { lock(false); }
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
        const item = button(labels[action][0], () => {
          const target = current();
          if (target?.content) apply(action, diffView.hunkChangeIndexes(target.content, Number(row.dataset.index)));
        });
        item.className = 'hunk-action';
        item.disabled = area.hasAttribute('aria-busy');
        item.dataset.stageAction = action;
        item.title = item.ariaLabel = patch.name + ' · ' + labels[action][2];
        group.append(item);
      }
      row.append(group);
    }
  };
  new MutationObserver(decorate).observe(area, { childList: true });
  window.hermitHunkStage = { apply, decorate };
}

if (typeof document !== 'undefined') setup();
