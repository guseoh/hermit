// Phase 5 프리셋 공유(F21): 설정 › 작업공간의 '프리셋 공유' 카드와 명령 팔레트가 쓴다.
// 묶음 만들기·검사·합치기는 renderer/core/preset-bundle.mjs, 파일 고르기·읽기·쓰기는 main/ipc/presets.cjs.
// 전역 스크립트(workbench-tools.js)의 layoutKey·loadToolSettings·terminalFolderKey를 쓴다.
import { buildBundle, parseBundle, mergeBundle, describeCounts } from '../core/preset-bundle.mjs';
import { storageKey as profilesKey, normalizeProfile } from '../core/profiles.mjs';

const keyOf = cwd => terminalFolderKey(cwd);
function currentSources() {
  let profiles = [];
  try { profiles = JSON.parse(localStorage.getItem(profilesKey) ?? 'null')?.customProfiles ?? []; } catch {}
  return { pipelines: window.hermitOrchestrator?.presetStore.get() ?? {}, layouts: loadToolSettings(layoutKey), profiles };
}

async function exportBundle(include = { pipelines: true, layouts: true, profiles: true }) {
  const bundle = buildBundle(currentSources(), { include, keyOf });
  const saved = await api.presetExport(JSON.stringify(bundle, null, 2));
  if (!saved) return null;
  const parts = [include.pipelines && `파이프라인 프리셋 ${bundle.pipelines.presets.length}·역할 ${bundle.pipelines.roles.length}`,
    include.layouts && `배치 ${Object.keys(bundle.layouts).length}`, include.profiles && `프로필 ${bundle.profiles.length}`].filter(Boolean);
  toast(`프리셋을 내보냈습니다: ${parts.join(' · ')}${bundle.envRemoved ? ` (프로필 환경 변수 ${bundle.envRemoved}개는 뺌)` : ''}`, { kind: 'info', timeout: 6000 });
  return { file: saved.file, bundle };
}

// 가져오기: 파일을 고르고 → 개수와 실행 파일을 보여 주고 → 확인하면 합친다.
async function importBundle(picked) {
  const file = picked ?? await api.presetImport();
  if (!file) return null;
  const bundle = parseBundle(file.text);
  const current = currentSources();
  const { next, counts, executables } = mergeBundle(current, bundle, { keyOf });
  const lines = describeCounts(counts);
  if (!lines.length) { toast('가져올 항목이 없습니다.', { kind: 'warn' }); return { counts, applied: false }; }
  const accepted = await confirmAction({
    title: '프리셋을 가져올까요?', target: file.file,
    details: [['가져올 것', lines.join(' · ')], ...executables.slice(0, 8).map(item => ['실행 파일', item])],
    note: (executables.length ? '가져오는 프로필이 위 실행 파일을 실행합니다. 믿을 수 있는 묶음인지 확인하세요. ' : '') + '같은 ID·같은 폴더의 항목은 가져온 것으로 바뀝니다.',
    confirmLabel: '가져오기'
  });
  if (!accepted) return { counts, applied: false };
  if (bundle.pipelines) window.hermitOrchestrator?.presetStore.set(next.pipelines);
  if (bundle.layouts) localStorage.setItem(layoutKey, JSON.stringify(next.layouts));
  if (Array.isArray(bundle.profiles)) for (const profile of bundle.profiles.map(normalizeProfile).filter(Boolean)) window.hermitProfiles?.save(profile);
  toast('프리셋을 가져왔습니다: ' + lines.join(' · '), { kind: 'info', timeout: 6000 });
  return { counts, applied: true };
}

window.hermitPresetShare = { exportBundle, importBundle };
