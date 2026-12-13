// Claude 사용량 팝오버가 쓰는 모델 단가 어림값(로컬 추정용, 실제 청구액과 다를 수 있다).
// USD per 1,000,000 tokens (standard API reference rates; used for local estimation only).
const MODEL_PRICING = [
  { key: 'claude-opus-4', match: /claude.*opus|opus/i, input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  { key: 'claude-sonnet-4', match: /claude.*sonnet|sonnet/i, input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  { key: 'claude-haiku-3.5', match: /claude.*haiku|haiku/i, input: 0.8, output: 4, cacheRead: 0.08, cacheWrite: 1.0 },
  { key: 'gpt-5-mini', match: /gpt-?5.*mini|o4-mini|o3-mini/i, input: 0.25, output: 2.0, cacheRead: 0.025, cacheWrite: 0.25 },
  { key: 'gpt-5', match: /gpt-?5|codex/i, input: 1.25, output: 10.0, cacheRead: 0.125, cacheWrite: 1.25 },
  { key: 'o3', match: /\bo3\b/i, input: 2.0, output: 8.0, cacheRead: 0.5, cacheWrite: 2.0 },
  { key: 'gpt-4.1-mini', match: /gpt-?4\.1.*mini|gpt-?4o.*mini/i, input: 0.4, output: 1.6, cacheRead: 0.1, cacheWrite: 0.4 },
  { key: 'gpt-4.1', match: /gpt-?4\.1|gpt-?4o/i, input: 2.0, output: 8.0, cacheRead: 0.5, cacheWrite: 2.0 }
];

const PROVIDER_DEFAULTS = {
  claude: MODEL_PRICING[1], // claude-sonnet-4
  codex: MODEL_PRICING[4]   // gpt-5
};
const FALLBACK_PRICING = { key: 'default', input: 2.0, output: 8.0, cacheRead: 0.2, cacheWrite: 2.5 };

function resolvePricing(model, provider) {
  const name = String(model ?? '').trim();
  if (name) {
    for (const entry of MODEL_PRICING) {
      if (entry.match.test(name)) return entry;
    }
  }
  const prov = String(provider ?? '').trim().toLowerCase();
  if (PROVIDER_DEFAULTS[prov]) return PROVIDER_DEFAULTS[prov];
  return FALLBACK_PRICING;
}

function nonNegativeInt(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
}

function estimateCost({ inputTokens = 0, outputTokens = 0, cacheReadTokens = 0, cacheWriteTokens = 0, model = '', provider = '' } = {}) {
  const rates = resolvePricing(model, provider);
  const input = nonNegativeInt(inputTokens);
  const output = nonNegativeInt(outputTokens);
  const cacheRead = nonNegativeInt(cacheReadTokens);
  const cacheWrite = nonNegativeInt(cacheWriteTokens);
  const costUsd = (
    input * rates.input +
    output * rates.output +
    cacheRead * rates.cacheRead +
    cacheWrite * rates.cacheWrite
  ) / 1_000_000;
  return {
    costUsd: MODEL_PRICING.some(rate=>rate.match.test(String(model ?? ''))) ?
      Math.round(costUsd * 1_000_000) / 1_000_000 : null,
    pricingKey: rates.key,
    rates: { input: rates.input, output: rates.output, cacheRead: rates.cacheRead, cacheWrite: rates.cacheWrite }
  };
}

module.exports = { MODEL_PRICING, resolvePricing, estimateCost };
