// T25 외부 공급자 호스트(창 프로세스): 등록 저장 → 어댑터 등록, 처음 보낼 때 확인, 기록, 호환성 점검(H5).
// 외부 공급자 채팅은 실행 서비스가 켜져 있어도 창 프로세스에서 돈다(자격 증명을 서비스로 넘기지 않는다).
const { createProviderStore } = require('./provider-store.cjs');
const { createProviderLedger } = require('./provider-ledger.cjs');
const { cliTransport, apiTransport } = require('./provider-transports.cjs');
const adapterModule = require('./provider-adapter.cjs');
const { greet } = require('./links/greet.cjs');

// control: control.json(외부 공급자 항목 providers, 기본 꺼짐·HERMIT_PROVIDER_ADAPTER=0이면 꺼짐). 없으면(단위 시험) 허용.
function createProviderHost({ root, secrets = null, providers = adapterModule.providers, fetchImpl, spawnImpl, control = null } = {}) {
  const store = createProviderStore(root, { secrets });
  const ledger = createProviderLedger(root);
  const registered = new Map(); // 이름 → {json, off}
  const confirmed = new Set();   // 이번 실행에서 확인한 공급자
  const lastResult = new Map();  // 이름 → {at, ok, message}

  function transportFor(spec) {
    const onOutbound = row => ledger.outbound({ provider: spec.name, ...row });
    if (spec.kind === 'cli') return cliTransport(spec, { onOutbound, ...(spawnImpl ? { spawnImpl } : {}) });
    return apiTransport(spec, { onOutbound, secret: () => store.secret(spec.name), ...(fetchImpl ? { fetchImpl } : {}) });
  }
  function sync() {
    const specs = store.list();
    const seen = new Set();
    for (const spec of specs) {
      seen.add(spec.name);
      const { hasSecret, ...plain } = spec;
      const json = JSON.stringify(plain) + ':' + hasSecret;
      if (registered.get(spec.name)?.json === json) continue;
      registered.get(spec.name)?.off();
      if (spec.kind === 'acp') { registered.delete(spec.name); continue; } // 한 번 묻고 답하는 어댑터가 아니라 대화 연결(main/links)로 돈다
      try { registered.set(spec.name, { json, off: providers.register(spec.name, spec.kind, transportFor(spec), { label: spec.label }) }); }
      catch { registered.delete(spec.name); }
    }
    for (const [name, entry] of registered) if (!seen.has(name)) { entry.off(); registered.delete(name); }
    return specs.length;
  }
  const agentSpec = name => { const spec = store.get(String(name)); return spec?.kind === 'acp' ? spec : null; };
  const OFF = '외부 공급자가 꺼져 있습니다. 설정 › 셸 & 에이전트 프로필 › 외부 공급자에서 켜세요(HERMIT_PROVIDER_ADAPTER=0이면 늘 꺼짐).';
  const scopeOf = spec => spec.kind === 'acp' ? { target: [spec.command, ...spec.args].join(' '), sends: '이 채팅에 쓴 글과 작업 폴더의 경로. 실행 파일은 그 폴더의 파일을 읽고 고칠 수 있고, 밖으로 무엇을 보내는지는 Hermit이 알 수 없습니다.' }
    : spec.kind === 'api'
    ? { target: new URL(spec.endpoint).host, endpoint: spec.endpoint, sends: '이 채팅 탭의 프롬프트와 대화 기록(최근 40개). 파일 내용은 직접 붙인 것만.' }
    : { target: spec.command, sends: '프롬프트(임시 파일로 전달). 실행 파일이 그 뒤에 무엇을 보내는지는 Hermit이 알 수 없습니다.' };

  sync();
  return {
    store, ledger, sync,
    isExternal: name => registered.has(String(name)),
    allowed: () => !control || control.allowed('providers'),
    list: () => store.list().map(spec => ({ ...spec, ...scopeOf(spec), last: lastResult.get(spec.name) ?? null, suggestions: suggestionsFor(spec) })),
    catalog: () => [...providers.catalog(), ...store.list().filter(spec => spec.kind === 'acp').map(({ name, kind, label, capabilities }) => ({ name, kind, label, capabilities }))],
    /** 등록한 ACP 에이전트. 없으면 null, 외부 공급자를 껐으면 오류. */
    agent(name) {
      const spec = agentSpec(name);
      if (spec && control && !control.allowed('providers')) throw Object.assign(new Error(OFF), { code: 'AGENT' });
      return spec;
    },
    /** 에이전트에게 보낸 요청을 기록한다(내용 없이 크기만). */
    sent: (name, { id, bytes }) => ledger.outbound({ provider: name, kind: 'acp', target: require('node:path').basename(agentSpec(name)?.command ?? ''), bytes, id }),
    // 처음 보낼 때 확인(설계 §4.3). 확인이 필요하면 화면에 보일 정보를, 아니면 null.
    needsConfirm(name) {
      const spec = store.get(name);
      if (!spec || spec.skipConfirm || confirmed.has(name)) return null;
      return { provider: name, label: spec.label, kind: spec.kind, ...scopeOf(spec) };
    },
    confirm(name, { skip = false } = {}) {
      const spec = store.get(name);
      if (!spec) return false;
      confirmed.add(name);
      if (skip) { store.save({ ...spec, skipConfirm: true }); sync(); }
      return true;
    },
    // 턴 사용량 기록. 채팅 요청에 모델이 없으면 등록한 모델 이름으로(가격표 어림에 쓴다).
    usage(row) {
      return ledger.usage({ provider: row.provider, id: row.chatId ?? row.id, model: row.model || store.get(row.provider)?.model || null,
        inputTokens: row.inputTokens, outputTokens: row.outputTokens, cachedTokens: row.cachedTokens, costUsd: row.costUsd });
    },
    note(name, result) { if (registered.has(name)) lastResult.set(name, { at: new Date().toISOString(), ...result }); },
    save(input, options) { const got = store.save(input, options); if (got.spec) { confirmed.delete(got.spec.name); sync(); } return got; },
    remove(name) { const had = store.remove(name); confirmed.delete(name); lastResult.delete(name); sync(); return had; },
    // H5 호환성 점검: 정한 프롬프트 한 건을 실제로 보내 선언과 실제 동작을 맞춰 본다(사용자가 버튼을 누를 때만).
    async check(name, options = {}) {
      if (!agentSpec(name)) return this.checkByPrompt(name, options);
      if (control && !control.allowed('providers')) return { ok: false, items: [{ ok: false, text: OFF }] };
      const got = await greet(agentSpec(name));
      lastResult.set(name, { at: new Date().toISOString(), ok: got.ok, message: got.items[0].text });
      return got;
    },
    async checkByPrompt(name, { prompt = 'Hermit 호환성 점검입니다. ok 한 단어로만 답하세요.', timeoutMs = 60000 } = {}) {
      const provider = providers.get(name), spec = store.get(name);
      if (!provider || !spec) return { ok: false, items: [{ ok: false, text: '등록되지 않은 공급자입니다.' }] };
      if (control && !control.allowed('providers')) return { ok: false, items: [{ ok: false, text: '외부 공급자가 꺼져 있습니다(설정에서 켜기, HERMIT_PROVIDER_ADAPTER=0이면 늘 꺼짐).' }] };
      const items = [], seen = { text: 0, usage: 0, tool: 0 };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const started = Date.now();
      let failure = null;
      try {
        await provider.execute({ id: 'hermit-check-' + name + '-' + started, input: { prompt, model: null }, signal: provider.capabilities.cancel ? controller.signal : undefined,
          approve: async () => { seen.tool++; return false; }, onEvent: event => { seen[event.type] = (seen[event.type] ?? 0) + 1; } });
      } catch (error) { failure = error; }
      finally { clearTimeout(timer); }
      const ms = Date.now() - started;
      items.push({ ok: !failure, text: failure ? '실행 실패: ' + (controller.signal.aborted ? `${timeoutMs / 1000}초 안에 끝나지 않음` : failure.message) + (failure.code ? ` (${failure.code})` : '') : `응답 완료 ${ms}ms` });
      items.push({ ok: seen.text > 0, text: seen.text > 0 ? `글 조각 ${seen.text}개` : '글 응답이 없습니다.' });
      if (provider.capabilities.usage) items.push({ ok: seen.usage > 0, text: seen.usage > 0 ? '사용량 사건 받음' : '사용량을 지원한다고 했지만 받지 못했습니다(선언에서 usage를 끄면 비용 칸이 비게 됩니다).' });
      if (seen.tool && !provider.capabilities.approval) items.push({ ok: false, text: '도구 사건이 왔지만 approval을 선언하지 않아 모두 거절됩니다.' });
      if (seen.tool && provider.capabilities.approval) items.push({ ok: true, text: `도구 사건 ${seen.tool}개 → 승인 묻기·거절 답 보냄` });
      const ok = items.every(i => i.ok);
      lastResult.set(name, { at: new Date().toISOString(), ok, message: items[0].text });
      return { ok, ms, items, seen };
    }
  };
  function suggestionsFor(spec) {
    const out = [];
    if (spec.kind === 'api' && !spec.hasSecret && !/^(127\.0\.0\.1|localhost|\[::1\])$/.test(new URL(spec.endpoint).hostname)) out.push('API 키가 없습니다. 대부분의 원격 공급자는 키가 필요합니다.');
    if (spec.kind === 'api' && !store.secure()) out.push('이 PC에서 safeStorage 암호화를 쓸 수 없어 키를 저장할 수 없습니다.');
    if (spec.kind === 'api' && /^http:/.test(spec.endpoint)) out.push('http는 이 PC 안(localhost)에서만 허용됩니다.');
    return out;
  }
}

// 창 프로세스에 하나: main/ipc/chat.cjs와 main/ipc/providers.cjs가 같은 것을 쓴다.
let shared = null;
function providerHostFor(app) {
  if (shared) return shared;
  const { safeStorage } = require('electron');
  const secrets = { available: () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } },
    encrypt: text => safeStorage.encryptString(text), decrypt: buffer => safeStorage.decryptString(buffer) };
  const { createControlStore } = require('./control-store.cjs');
  shared = createProviderHost({ root: app.getPath('userData'), secrets, control: createControlStore(app.getPath('userData')) });
  return shared;
}

module.exports = { createProviderHost, providerHostFor };
