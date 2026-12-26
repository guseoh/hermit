// 선택 기능(v3 7단계). 하나씩 켜고 끈다. 끄면 그 기능의 표시·타이머·구독이 없던 때와 같아야 한다.
// 동작을 바꾸는 것(재우기, 한도 회복 알림)은 꺼 둔 채로 시작한다.
export const featuresKey = 'hermit-features-v1';
export const features = Object.freeze([
  { id: 'workGroups', on: true, name: '작업에 세션 묶기', hint: '같은 작업에 붙인 구현·리뷰·셸 세션을 왼쪽 목록에서 한데 모읍니다.' },
  { id: 'editOverlap', on: true, name: '같은 파일 수정 경고', hint: '두 세션이 10분 안에 같은 파일을 고치면 양쪽에 알립니다. 막지는 않습니다.' },
  { id: 'instructionView', on: true, name: '지침 보기', hint: '세션이 어떤 지침 파일을 받았는지 대화 기록에서 확인합니다. 펼칠 때만 읽습니다.' },
  { id: 'limitResume', on: false, name: '한도 회복 알림', hint: '한도가 떨어진 세션을 기억했다가, 회복되면 이어 갈지 묻습니다. 앱을 껐다 켜도 기억합니다. 저절로 보내지 않습니다.' },
  { id: 'sleep', on: false, name: '쉬는 세션 재우기', hint: '일을 끝내고 가려진 에이전트를 30분 뒤 끝내 메모리를 돌려받습니다. 탭을 열면 같은 대화로 이어 갑니다.' }
]);

export function normalizeFeatures(saved) {
  const value = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  return Object.fromEntries(features.map(feature => [feature.id, typeof value[feature.id] === 'boolean' ? value[feature.id] : feature.on]));
}

if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  let now;
  try { now = normalizeFeatures(JSON.parse(localStorage.getItem(featuresKey) ?? '{}')); } catch { now = normalizeFeatures({}); }
  window.hermitFeatures = {
    list: features, isOn: id => now[id] === true, get: () => ({ ...now }),
    set(id, on) {
      if (!(id in now) || now[id] === Boolean(on)) return;
      now = { ...now, [id]: Boolean(on) };
      localStorage.setItem(featuresKey, JSON.stringify(now));
      document.dispatchEvent(new CustomEvent('hermit-features-change', { detail: { id, on: now[id] } }));
    }
  };
}
