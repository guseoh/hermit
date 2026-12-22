// 화면(렌더러) 프로세스가 죽었을 때 무엇을 할지 정한다(순수 함수, 창은 main.cjs가 다룬다).
//  - ignore: 정상 종료이거나 앱을 끄는 중
//  - reload: 화면을 다시 띄운다
//  - ask: 짧은 시간에 되풀이해 죽어서 사용자에게 묻는다(끝없이 다시 띄우지 않게)
function createCrashRecovery({ limit = 3, windowMs = 5 * 60 * 1000, now = Date.now } = {}) {
  let times = [];
  return {
    decide(reason, { quitting = false } = {}) {
      if (quitting || reason === 'clean-exit') return 'ignore';
      const at = now();
      times = times.filter(time => at - time < windowMs);
      times.push(at);
      return times.length > limit ? 'ask' : 'reload';
    },
    reset() { times = []; }
  };
}

module.exports = { createCrashRecovery };
