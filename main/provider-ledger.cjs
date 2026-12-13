// T25 기록 두 가지(설계 6단계 §4.4, H7).
//  - runs/outbound.jsonl: 외부 공급자로 보낸 요청마다 {at, provider, kind, target(호스트·실행 파일 이름), bytes, id}. 내용은 남기지 않는다.
//    G5 '무단 데이터 전송 0건'의 근거다.
//  - runs/provider-usage.jsonl: 턴이 끝날 때 {at, provider, id, model?, inputTokens, outputTokens, cachedTokens, costUsd, estimated}.
//    공급자가 비용을 주지 않으면 가격표(pricing.cjs)에 있는 모델만 어림하고, 없으면 토큰만 둔다.
const fs = require('node:fs');
const path = require('node:path');
const { estimateCost } = require('./pricing.cjs');

const LIMIT = 1024 * 1024;
const fileOf = (root, name) => path.join(root, 'runs', name);

function append(root, name, row) {
  const file = fileOf(root, name);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { if (fs.statSync(file).size > LIMIT) fs.renameSync(file, file + '.1'); } catch {}
    fs.appendFileSync(file, JSON.stringify(row) + '\n');
    return true;
  } catch { return false; }
}

function readRows(root, name) {
  const rows = [];
  for (const file of [fileOf(root, name) + '.1', fileOf(root, name)]) {
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) { if (!line.trim()) continue; try { rows.push(JSON.parse(line)); } catch {} }
  }
  return rows;
}

const int = v => Number.isFinite(v) && v >= 0 ? Math.floor(v) : null;

function createProviderLedger(root, { now = Date.now } = {}) {
  return {
    outbound({ provider, kind, target, bytes, id }) {
      return append(root, 'outbound.jsonl', { at: new Date(now()).toISOString(), provider: String(provider), kind, target: String(target ?? '').slice(0, 200), bytes: int(bytes) ?? 0, id: String(id ?? '').slice(0, 80) });
    },
    usage({ provider, id, model = null, inputTokens = null, outputTokens = null, cachedTokens = null, costUsd = null }) {
      let cost = Number.isFinite(costUsd) && costUsd >= 0 ? costUsd : null, estimated = false;
      if (cost === null && (int(inputTokens) || int(outputTokens)) && model) {
        const guess = estimateCost({ inputTokens: int(inputTokens) ?? 0, outputTokens: int(outputTokens) ?? 0, cacheReadTokens: int(cachedTokens) ?? 0, model });
        if (guess.costUsd !== null) { cost = guess.costUsd; estimated = true; }
      }
      return append(root, 'provider-usage.jsonl', { at: new Date(now()).toISOString(), provider: String(provider), id: String(id ?? '').slice(0, 80),
        model: model ? String(model).slice(0, 100) : null, inputTokens: int(inputTokens), outputTokens: int(outputTokens), cachedTokens: int(cachedTokens), costUsd: cost, estimated });
    },
    readOutbound: ({ last = 50, provider = null } = {}) => readRows(root, 'outbound.jsonl').filter(r => !provider || r.provider === provider).slice(-Math.max(1, Math.min(1000, last))),
    // 공급자별 합계(기본 최근 30일). 비용을 모르는 턴이 하나라도 있으면 costPartial.
    summary({ days = 30 } = {}) {
      const since = now() - days * 86400000;
      const out = {};
      for (const r of readRows(root, 'provider-usage.jsonl')) {
        if (Date.parse(r.at) < since) continue;
        const s = out[r.provider] ??= { provider: r.provider, turns: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: 0, costPartial: false, estimated: false };
        s.turns++;
        s.inputTokens += r.inputTokens ?? 0; s.outputTokens += r.outputTokens ?? 0; s.cachedTokens += r.cachedTokens ?? 0;
        if (Number.isFinite(r.costUsd)) s.costUsd += r.costUsd; else s.costPartial = true;
        if (r.estimated) s.estimated = true;
      }
      for (const s of Object.values(out)) s.costUsd = Math.round(s.costUsd * 1e6) / 1e6;
      return Object.values(out).sort((a, b) => b.turns - a.turns);
    }
  };
}

module.exports = { createProviderLedger, files: { outbound: root => fileOf(root, 'outbound.jsonl'), usage: root => fileOf(root, 'provider-usage.jsonl') } };
