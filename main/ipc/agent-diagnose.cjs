// Phase 5 CLI 진단 및 U3-B CLI 지원 표(capabilities) IPC.
const path = require('node:path');
const { diagnose, capabilities, agyModels } = require('../agent-diagnose.cjs');
const { agyHooksStatus } = require('./agent-extra.cjs');

module.exports = ({ handle, app, probe, shellExe, modelCatalog, claudeAuthStatus, agentHooksReady }) => {
  const capCacheFile = () => (app?.getPath ? path.join(app.getPath('userData'), 'agent-capabilities.json') : null);

  handle('agent-diagnose', (options = {}) => diagnose({
    probe, shellExe, home: app.getPath('home'), claudeAuthStatus, agyHooksStatus,
    hookServer: agentHooksReady ? agentHooksReady() : true,
    profiles: Array.isArray(options?.profiles) ? options.profiles.slice(0, 30) : [],
    activity: options?.activity && typeof options.activity === 'object' ? options.activity : {},
    refresh: options?.refresh === true
  }));

  handle('model-catalog', (provider,refresh)=>modelCatalog(provider,refresh===true));

  handle('agy-models', async () => {
    const home = app.getPath('home');
    const found = await probe(shellExe, 'agy', home);
    return found?.file ? agyModels(found.file, home, shellExe) : [];
  });

  handle('agent-capabilities', (provider, options = {}) => capabilities(provider, {
    probe,
    shellExe,
    home: app.getPath('home'),
    cacheFile: capCacheFile(),
    refresh: options?.refresh === true
  }));
};
