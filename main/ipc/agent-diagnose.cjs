// Phase 5 CLI 진단(main/agent-diagnose.cjs). 렌더러가 이번 실행의 에이전트 실행·상태 알림 횟수와 실행 파일을 적은 프로필을 넘긴다.
const { diagnose } = require('../agent-diagnose.cjs');
const { agyHooksStatus } = require('./agent-extra.cjs');

module.exports = ({ handle, app, probe, shellExe, claudeAuthStatus, agentHooksReady }) => {
  handle('agent-diagnose', (options = {}) => diagnose({
    probe, shellExe, home: app.getPath('home'), claudeAuthStatus, agyHooksStatus,
    hookServer: agentHooksReady ? agentHooksReady() : true,
    profiles: Array.isArray(options?.profiles) ? options.profiles.slice(0, 30) : [],
    activity: options?.activity && typeof options.activity === 'object' ? options.activity : {},
    refresh: options?.refresh === true
  }));
};
