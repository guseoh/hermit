const {createHash} = require('node:crypto');
const {statSync} = require('node:fs');
const path = require('node:path');
const agents = require('../agents.js');
const {isEffort,effortChoices,joinedEffort} = require('../renderer/core/efforts.cjs');
const {isModelId} = require('../renderer/core/model-id.cjs');
const {readCliConfig} = require('./cli-config-reader.cjs');

function accountKey(provider, home, executable, env = process.env) {
  const dir = provider === 'codex' ? env.CODEX_HOME || path.join(home,'.codex')
    : provider === 'claude' ? env.CLAUDE_CONFIG_DIR || path.join(home,'.claude')
    : env.AGY_HOME || path.join(home,'.gemini','antigravity');
  const files = provider === 'codex' ? ['auth.json','config.toml']
    : provider === 'claude' ? ['.credentials.json','settings.json'] : ['auth.json','settings.json'];
  // 로그인 파일의 교체만 감지한다. 파일 내용과 사용자 경로는 렌더러에 전달하지 않는다.
  const stamps = files.map(name=>{
    try {
      const s = statSync(path.join(dir,name),{bigint:true});
      return [s.ino,s.mtimeNs,s.ctimeNs,s.size].join('/');
    } catch { return null; }
  });
  return createHash('sha256').update(JSON.stringify([provider,dir,executable,stamps,
    env.OPENAI_API_KEY,env.ANTHROPIC_API_KEY,env.CLAUDE_CODE_OAUTH_TOKEN,env.GOOGLE_API_KEY])).digest('hex');
}

function normalize(provider, rows) {
  const models = new Map();
  for (const row of rows) {
    const id = row?.id?.trim?.();
    if (!isModelId(provider,id) || models.has(id)) continue;
    // agy의 'gemini-4-carbon-low'처럼 이름에 든 수준은 따로 고르지 못한다.
    const joined = provider === 'agy' ? joinedEffort(id) : null;
    const levels = joined ? [joined] : Array.isArray(row.efforts) ? row.efforts.filter(v=>isEffort(provider,v)) : [];
    models.set(id,{id,label:String(row.label || '').trim() || id,desc:row.desc || '',
      alias:agents.isModelAlias(provider,id), hidden:!!row.hidden,removed:!!row.removed,...(row.recommended ? {recommended:true} : {}),
      efforts:levels.length ? effortChoices(provider,levels) : null});
  }
  return [...models.values()];
}

function createCatalog({home, probe, loaders, key = accountKey, now = Date.now, ttl = 300000}) {
  const cache = new Map();
  const executables = new Map();
  const requests = new Map();
  return async function lookup(provider, refresh = false) {
    if (!agents.isAgent(provider)) throw new Error('지원하지 않는 공급자');
    const ticket = Symbol();
    requests.set(provider,ticket);
    const found = await probe(provider,refresh).catch(()=>null);
    if (requests.get(provider)!==ticket) throw new Error('새 조회로 대체됨');
    if (found?.file) executables.set(provider,[found.file,found.version]);
    const identity = () => key(provider,home,executables.get(provider));
    const account = identity();
    const previous = cache.get(provider);
    if (previous?.accountKey !== account) cache.delete(provider);
    const hit = cache.get(provider);
    if (!refresh && found?.file && hit && hit.expiresAt > now()) return hit;
    let rows;
    try {
      if (provider === 'claude') {
        const {model} = readCliConfig(provider,{homeDir:home,bypassCache:true});
        rows = [...agents.models(provider),...(model ? [{id:model,desc:'CLI 설정'}] : [])];
      } else if (found?.file) rows = await loaders[provider](found.file);
    } catch { rows = []; }
    if (requests.get(provider)!==ticket || identity() !== account) throw new Error('조회 중 계정 변경');
    const models = normalize(provider,rows || []);
    if (!models.length) return {...(hit || {provider,accountKey:account,models:normalize(provider,agents.models(provider)),
      fetchedAt:null,expiresAt:0}),source:'fallback'};
    const ids = new Set(models.map(m=>m.id));
    for (const old of hit?.models || []) if (!ids.has(old.id)) models.push({...old,removed:true});
    const fetchedAt = now();
    const result = {provider,accountKey:account,source:provider==='claude'?'config':'cli',
      fetchedAt,expiresAt:fetchedAt+ttl,models};
    cache.set(provider,result);
    return result;
  };
}
module.exports = {createCatalog,accountKey,normalize};
