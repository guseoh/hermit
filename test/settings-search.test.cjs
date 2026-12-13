// C7 설정 검색 동의어: 사용자가 쓰는 말이 설정 화면의 낱말로 이어진다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'settings-search.mjs')).href);

test('동의어: 시작 폴더·스크롤·인계 묶음으로 넓힌다', async () => {
  const { settingsQueryAlternatives, matchesSettingsQuery } = await load();
  assert.deepEqual(settingsQueryAlternatives('  '), []);
  assert.deepEqual(settingsQueryAlternatives('글꼴 크기'), [['글꼴', '크기']]);
  assert.deepEqual(settingsQueryAlternatives('기본 경로'), [['기본', '경로'], ['시작', '폴더']]);
  assert.deepEqual(settingsQueryAlternatives('새 터미널 위치'), [['새', '터미널', '위치'], ['시작', '폴더']]);
  assert.deepEqual(settingsQueryAlternatives('스크롤 안 됨'), [['스크롤', '안', '됨'], ['휠'], ['스크롤']]);
  assert.deepEqual(settingsQueryAlternatives('인계'), [['인계'], ['이어받']]);
  const profileRow = 'Windows PowerShell 5.1 기본 시작 폴더 새 터미널 기본 셸 프로필';
  assert.equal(matchesSettingsQuery(profileRow, settingsQueryAlternatives('기본 경로')), true);
  assert.equal(matchesSettingsQuery('전체 화면 앱에서 휠', settingsQueryAlternatives('스크롤 안 됨')), true);
  assert.equal(matchesSettingsQuery('한도 소진 시 에이전트 이어받기', settingsQueryAlternatives('핸드오프')), true);
  assert.equal(matchesSettingsQuery('컬러 스킴', settingsQueryAlternatives('기본 경로')), false);
});

test('진단은 지원 상태와 출처만 노출하고 시간 초과와 실행 실패를 구분한다',async()=>{
  const {describeSupport}=await load();
  const data={installed:true,file:'C:/Users/private',output:'?token=secret',model:{supported:true},effort:{supported:null}};
  assert.equal(describeSupport(data),'모델 지원 · 추론 미확인 · CLI 도움말');
  assert.match(describeSupport({...data,status:'failed'}),/실행 실패/);
  assert.match(describeSupport({...data,status:'unknown'}),/지원 미확인/);
});
