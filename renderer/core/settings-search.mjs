// 설정 검색(C7): 사용자가 쓰는 말을 설정 화면의 낱말로 잇는 동의어 표와 검색어 풀이(순수 함수).
// 예: '기본 경로' → '시작 폴더'(셸 프로필), '스크롤 안 됨' → '휠'·'스크롤'(터미널), '인계' → '이어받'(에이전트 이어받기).
export const settingsAliases = [
  { phrases: ['링크 안', '링크가 안', '외부 사이트', '크롬'], terms: ['링크', 'Ctrl'] },
  { phrases: ['모델 변경', '추론 수준', '모델 선택'], terms: ['모델', '추론'] },
  { phrases: ['자동 완성', '다음 요청', 'prompt suggestion', 'suggestion'], terms: ['프롬프트 제안'] },
  { phrases: ['알림창', '알림 안', '토스트'], terms: ['알림'] },
  { phrases: ['새 터미널 위치', '기본 경로', '시작 경로', '기본 폴더', '시작 위치', '시작 폴더'], terms: ['시작 폴더'] },
  { phrases: ['스크롤 안 됨', '스크롤 안됨', '스크롤 안 되', '스크롤이 안', '휠', 'wheel', 'scroll'], terms: ['휠', '스크롤'] },
  { phrases: ['이어 받기', '이어받기', '인계', '핸드오프', 'handoff'], terms: ['이어받', '인계'] },
  { phrases: ['noreply', '커밋 신원', '커밋 이메일', 'user.email', '신원'], terms: ['이메일'] }
];

const squash = text => String(text ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const tokensOf = text => squash(text).split(' ').filter(Boolean);

// 검색어를 '모두 들어 있어야 하는 낱말 묶음'의 목록으로 푼다. 첫 묶음은 친 그대로다. 빈 검색어는 [].
export function settingsQueryAlternatives(raw) {
  const query = squash(raw);
  if (!query) return [];
  const out = [tokensOf(query)];
  const seen = new Set([out[0].join(' ')]);
  for (const group of settingsAliases) {
    // 긴 말부터 본다('스크롤 안 됨'이 '스크롤'보다 먼저).
    const phrase = [...group.phrases].sort((a, b) => b.length - a.length).find(item => query.includes(squash(item)));
    if (!phrase) continue;
    for (const term of group.terms) {
      const tokens = tokensOf(query.replace(squash(phrase), ' ' + term + ' '));
      const key = tokens.join(' ');
      if (tokens.length && !seen.has(key)) { seen.add(key); out.push(tokens); }
    }
  }
  return out;
}

// 진단 화면은 정해진 상태만 번역한다. 경로·명령 출력·오류 문자열은 렌더링하지 않는다.
export function describeSupport(caps) {
  if (caps?.status==='failed') return '⚠ CLI 도움말 실행 실패';
  if (!caps?.installed || caps.status==='unknown') return '? 지원 미확인 · 설치 또는 응답 확인 필요';
  const label = v=>v===true?'지원':v===false?'미지원':'미확인';
  return '모델 '+label(caps.model?.supported)+' · 추론 '+label(caps.effort?.supported)+
    (caps.cached?' · CLI 도움말 캐시':' · CLI 도움말');
}

export function matchesSettingsQuery(haystack, alternatives) {
  const text = String(haystack ?? '').toLowerCase();
  return alternatives.some(tokens => tokens.every(token => text.includes(token)));
}
