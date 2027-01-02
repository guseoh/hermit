// 모델 창에 보일 줄. Antigravity는 같은 모델을 추론 수준마다 따로 주므로('gemini-4-carbon-low') 한 줄로 모으고,
// 고른 모델과 수준을 다시 그 이름으로 되돌린다. 저장하고 CLI에 넘기는 값은 늘 CLI가 준 이름이다.
import efforts from './efforts.cjs';

const levelOf = (provider, id) => (provider === 'agy' ? efforts.joinedEffort(id) : null);

/** levels: 이름에 수준이 든 모델만 { 수준: 모델 ID }, 아니면 null. 순서는 CLI가 준 순서다. */
export function modelRows(provider, models = []) {
  const rows = new Map();
  for (const model of models) {
    const level = levelOf(provider, model.id);
    if (!level) { rows.set(model.id, { ...model, levels: null }); continue; }
    const key = model.id.slice(0, -level.length) + '*';
    const row = rows.get(key) ?? { ...model, label: String(model.label ?? model.id).replace(/\s*\([^()]*\)\s*$/, ''), removed: true, levels: {} };
    // 사라진 수준은 고를 수 없다. 남은 수준이 하나라도 있으면 줄은 살아 있다.
    if (!model.removed) Object.assign(row, { removed: false, levels: { ...row.levels, [level]: model.id } });
    row.ids = [...(row.ids ?? []), model.id];
    rows.set(key, row);
  }
  return [...rows.values()];
}

export const hasModel = (row, id) => Boolean(id) && (row.ids ?? [row.id]).includes(id);

/** 줄을 골랐을 때 쓸 모델 ID. 쓰던 수준이 있으면 지키고, 없으면 CLI가 먼저 적은 것을 쓴다. */
export function pickModel(row, level = null) {
  return row.levels ? row.levels[level] ?? Object.values(row.levels)[0] ?? row.id : row.id;
}

/** 지금 쓸 추론 수준. 이름에 든 수준과 따로 고른 수준이 다르면 어느 쪽인지 모르므로 null(다시 고르게 한다). */
export function effortInUse(provider, model, effort = null) {
  const level = levelOf(provider, model);
  return level && effort && effort !== level ? null : level ?? effort ?? null;
}

/** 고르지 않았을 때 CLI 설정이 쓰는 추론 수준. 모델의 버전까지 확인된 때만 말한다. */
export function settingEffort(config, model) {
  const id = String(model ?? '').replace(/\[1m\]$/i, '');
  return config?.efforts ? config.efforts[id] ?? null : config?.effort ?? null;
}
