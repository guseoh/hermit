// Phase 5 프리셋 공유(F21): 파이프라인 프리셋·역할(hermit-pipeline-presets-v1), 저장된 터미널 배치(workbench-terminal-layouts-v1),
// 사용자 터미널 프로필(hermit-profiles-v1)을 JSON 묶음 하나로 내보내고 가져온다.
//  - 내보낼 때 프로필의 환경 변수는 뺀다(토큰·비밀번호가 들어 있을 수 있다). 몇 개를 뺐는지 묶음에 적는다.
//  - 가져올 때는 각 저장소의 정규화 함수로 다시 검사하고, 같은 ID(배치는 같은 폴더)는 가져온 것으로 바꾼다. 미리 개수를 보여 준다.
import { normalizePresetStore } from '../agents/orchestrator.mjs';
import { normalizeProfile } from './profiles.mjs';

export const bundleFormat = 'hermit-presets';
const maxLayoutLeaves = 16;
const launchers = new Set(['shell', 'pwsh', 'wsl', 'gitbash', 'cmd', 'custom', 'claude', 'codex', 'agy']);

// 저장된 배치 트리 검사. 잘못되면 null.
export function normalizeLayoutTree(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 8) return null;
  if (typeof node.cwd === 'string') {
    if (!/^[A-Za-z]:[\\/]/.test(node.cwd) || node.cwd.length > 400) return null;
    const leaf = { cwd: node.cwd, launcher: launchers.has(node.launcher) ? node.launcher : 'shell' };
    if (typeof node.profileId === 'string' && node.profileId.length <= 80) leaf.profileId = node.profileId;
    if (typeof node.name === 'string' && node.name.trim()) leaf.name = node.name.trim().slice(0, 60);
    if (node.focused === true) leaf.focused = true;
    return leaf;
  }
  const first = normalizeLayoutTree(node.first, depth + 1);
  const last = normalizeLayoutTree(node.last, depth + 1);
  if (!first || !last) return first ?? last;
  const ratio = Number(node.ratio);
  return { first, last, axis: node.axis === 'vertical' ? 'vertical' : 'horizontal', ratio: Number.isFinite(ratio) ? Math.min(95, Math.max(5, ratio)) : 50, resized: node.resized !== false };
}

export const layoutLeaves = node => !node ? 0 : node.cwd ? 1 : layoutLeaves(node.first) + layoutLeaves(node.last);

function normalizeLayouts(raw, keyOf) {
  const out = {};
  for (const entry of Object.values(raw && typeof raw === 'object' ? raw : {}).slice(0, 100)) {
    const tree = normalizeLayoutTree(entry?.tree);
    if (!tree || layoutLeaves(tree) > maxLayoutLeaves || typeof entry.cwd !== 'string' || !/^[A-Za-z]:[\\/]/.test(entry.cwd)) continue;
    out[keyOf(entry.cwd)] = { cwd: entry.cwd.slice(0, 400), tree, savedAt: Number.isFinite(entry.savedAt) ? entry.savedAt : Date.now() };
  }
  return out;
}

const defaultKey = cwd => cwd.replace(/[\\/]+$/, '').toLowerCase();

// sources: { pipelines, layouts, profiles(사용자 프로필 배열) }, include: 어느 것을 담을지.
export function buildBundle(sources = {}, { include = { pipelines: true, layouts: true, profiles: true }, now = Date.now(), keyOf = defaultKey } = {}) {
  const bundle = { format: bundleFormat, version: 1, exportedAt: new Date(now).toISOString() };
  if (include.pipelines) bundle.pipelines = normalizePresetStore(sources.pipelines);
  if (include.layouts) bundle.layouts = normalizeLayouts(sources.layouts, keyOf);
  if (include.profiles) {
    let envRemoved = 0;
    bundle.profiles = (Array.isArray(sources.profiles) ? sources.profiles : []).map(normalizeProfile).filter(Boolean).map(profile => {
      const { env, ...rest } = profile;
      envRemoved += Object.keys(env ?? {}).length;
      return rest;
    });
    bundle.envRemoved = envRemoved;
  }
  return bundle;
}

// 파일 글 → 묶음. 형식이 아니면 한국어 오류.
export function parseBundle(text) {
  let value;
  try { value = JSON.parse(String(text ?? '')); } catch { throw new Error('JSON 파일이 아닙니다.'); }
  if (!value || value.format !== bundleFormat) throw new Error('Hermit 프리셋 묶음이 아닙니다(format: hermit-presets).');
  if (value.version !== 1) throw new Error('이 Hermit이 읽을 수 없는 묶음 버전입니다: ' + value.version);
  return value;
}

// 지금 저장소(current: { pipelines, layouts, profiles })에 묶음을 합친다. 같은 ID·폴더는 가져온 것으로 바꾼다.
// 돌려주는 값: { next, counts: { presets, roles, layouts, profiles: { added, replaced } }, executables: 가져온 프로필의 실행 파일 }
export function mergeBundle(current = {}, bundle = {}, { keyOf = defaultKey } = {}) {
  const counts = {};
  const tally = (name, existing, incoming, idOf) => {
    const known = new Set(existing.map(idOf));
    counts[name] = { added: incoming.filter(item => !known.has(idOf(item))).length, replaced: incoming.filter(item => known.has(idOf(item))).length };
  };
  const next = { pipelines: normalizePresetStore(current.pipelines), layouts: { ...(current.layouts ?? {}) }, profiles: [...(current.profiles ?? [])] };
  const executables = [];
  if (bundle.pipelines) {
    const incoming = normalizePresetStore(bundle.pipelines);
    // 정규화가 잘못된 ID를 새로 지어내므로, 원래 ID가 맞는 것만 바꾸기로 센다.
    tally('presets', next.pipelines.presets, incoming.presets, item => item.id);
    tally('roles', next.pipelines.roles, incoming.roles, item => item.id);
    const merge = (list, add) => { const map = new Map(list.map(item => [item.id, item])); for (const item of add) map.set(item.id, item); return [...map.values()]; };
    next.pipelines = normalizePresetStore({ presets: merge(next.pipelines.presets, incoming.presets), roles: merge(next.pipelines.roles, incoming.roles) });
  }
  if (bundle.layouts) {
    const incoming = normalizeLayouts(bundle.layouts, keyOf);
    counts.layouts = { added: Object.keys(incoming).filter(key => !Object.hasOwn(next.layouts, key)).length, replaced: Object.keys(incoming).filter(key => Object.hasOwn(next.layouts, key)).length };
    Object.assign(next.layouts, incoming);
  }
  if (Array.isArray(bundle.profiles)) {
    const incoming = bundle.profiles.map(normalizeProfile).filter(Boolean);
    tally('profiles', next.profiles, incoming, item => item.id);
    const map = new Map(next.profiles.map(item => [item.id, item]));
    for (const profile of incoming) {
      map.set(profile.id, profile);
      if (profile.executable) executables.push(profile.name + ': ' + profile.executable);
    }
    next.profiles = [...map.values()].slice(0, 40);
  }
  return { next, counts, executables };
}

export function describeCounts(counts) {
  const labels = { presets: '파이프라인 프리셋', roles: '역할', layouts: '터미널 배치', profiles: '터미널 프로필' };
  return Object.entries(counts).filter(([, value]) => value.added || value.replaced)
    .map(([key, value]) => `${labels[key]} ${value.added}개 추가${value.replaced ? ` · ${value.replaced}개 바꿈` : ''}`);
}
