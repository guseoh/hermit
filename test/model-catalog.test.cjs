const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const agents=require('../agents.js');
const {normalize,accountKey,createCatalog}=require('../main/model-catalog.cjs');

test('모델 별칭과 공백 표시명, 지원 수준과 숨김·최근 목록',()=>{
  const [a,b]=normalize('claude',[{id:'opus',label:' Opus 4 ',efforts:['low','low','???']},{id:'other',hidden:true}]);
  assert.deepEqual([a.label,a.alias,a.efforts,b.efforts],['Opus 4',true,['low'],null]);
  assert.deepEqual(agents.visibleModels('claude',[a,b]),[a]);
  // Codex 목록이 주는 단계는 버리지 않는다. 다른 CLI가 못 받는 단계와 모르는 글자는 버린다.
  assert.deepEqual(normalize('codex',[{id:'gpt-6.3-astra',efforts:['persistent','low','ultra','x y']}])[0].efforts,['low','ultra','persistent']);
  assert.equal(normalize('claude',[{id:'opus',efforts:['ultra']}])[0].efforts,null);
  assert.ok(agents.models('claude').some(m=>m.id==='fable') && agents.isModelAlias('claude','fable'));
  const storage=new Map();
  const prev=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)}});
  try {
    storage.set('hermit-model-list-prefs-v1',JSON.stringify({claude:{hidden:['opus'],added:['my-model']}}));
    agents.rememberCustomModel('claude','opus');
    agents.rememberCustomModel('claude','other');
    agents.rememberCustomModel('claude','recent');
    assert.deepEqual(agents.visibleModels('claude',[a,b]).map(m=>m.id),['my-model']);
    assert.deepEqual(agents.visibleRecentModels('claude',[a,b]),['recent']);
  } finally {
    if(prev)Object.defineProperty(globalThis,'localStorage',prev);else delete globalThis.localStorage;
  }
});

test('만료, 강제 갱신, 제거, 오프라인 대체 및 계정 변경',async()=>{
  let now=1, account='a', calls=0, rows=[{id:'old'}];
  const list=createCatalog({probe:async()=>({file:'cli'}),key:()=>account,now:()=>now,ttl:10,
    loaders:{codex:async()=>{calls++;return rows;}}});
  const preset=JSON.stringify(agents.models('codex'));
  const a=await list('codex');
  assert.equal(a.expiresAt,11);
  assert.equal(await list('codex'),a);
  assert.equal(calls,1);
  now=11;
  rows=[{id:'new'}];
  const b=await list('codex');
  assert.equal(b.models[1].removed,true);
  rows=[];
  const offline=await list('codex',true);
  assert.equal(offline.source,'fallback');
  assert.equal(offline.fetchedAt,11);
  assert.equal(offline.models[0].id,'new');
  account='b';
  const fresh=await list('codex');
  assert.equal(fresh.fetchedAt,null);
  assert.equal(fresh.models.some(m=>m.id==='new'),false);
  assert.equal(JSON.stringify(agents.models('codex')),preset);
});

test('임시 설정 폴더, 로그인 파일 교체 및 실행 파일 격리',t=>{
  const home=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'catalog-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const key=(dir,exe='cli')=>accountKey('codex',home,exe,{CODEX_HOME:dir});
  const a=key(home);
  assert.notEqual(a,key(home+'2'));
  assert.notEqual(a,key(home,'other'));
  fs.writeFileSync(path.join(home,'auth.json'),'{}');
  assert.notEqual(a,key(home));
  assert.ok(!a.includes(home));
});

test('조회 도중 로그인 전환 시 이전 응답 폐기',async()=>{
  let id=1;
  const query=createCatalog({probe:async()=>({file:'agy'}),key:()=>id,loaders:{agy:async()=>{id++;return [{id:'old'}];}}});
  await assert.rejects(query('agy'),/계정 변경/);
});
