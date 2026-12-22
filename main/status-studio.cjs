const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { normalize } = require('./status-format.cjs');
const { claudeSettings } = require('../agent-hooks.cjs');

const providers = ['claude','codex','agy'];
function findNode() {
  if (!process.versions.electron) return process.execPath;
  const dirs = [path.join(process.env.ProgramFiles || 'C:\\Program Files','nodejs'), ...(process.env.PATH || '').split(path.delimiter)];
  return dirs.map(dir => path.join(dir,'node.exe')).find(file => path.isAbsolute(file) && fs.existsSync(file));
}

function createStudio(directory, node = findNode()) {
  const file = name => path.join(directory,name+'.json');
  function write(name, data) {
    const target = file(name);
    const temp = target + '.' + randomUUID();
    try {
      fs.writeFileSync(temp, JSON.stringify(data), {flag:'wx'});
      fs.renameSync(temp,target);
    } finally { fs.rmSync(temp,{force:true}); }
  }
  function save(id, value) {
    if (!providers.includes(id)) throw new Error('지원하지 않는 CLI입니다.');
    const cfg = normalize(value);
    fs.mkdirSync(directory,{recursive:true});
    if (id !== 'codex' && cfg.enabled) {
      if (!node) throw new Error('상태줄 명령을 실행하려면 Node.js가 필요합니다.');
      const script = path.join(__dirname,'cli-status.cjs');
      const quote = s => '"' + s.replaceAll('\\','/') + '"';
      const statusLine = { type:'command', command:quote(node)+' '+quote(script)+' '+id };
      if (id === 'claude') {
        const settings = { ...claudeSettings(path.join(__dirname,'..','agent-hook.ps1')), statusLine };
        write('claude-settings',settings);
        write('claude-settings-wheel',{...settings,wheelScrollAccelerationEnabled:false});
      } else write('agy-settings',{ statusLine });
    }
    write(id,cfg);
    return cfg;
  }
  function read(id) {
    if (!providers.includes(id)) throw new Error('지원하지 않는 CLI입니다.');
    try { return normalize(JSON.parse(fs.readFileSync(file(id),'utf8'))); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return normalize({enabled:id==='codex' || Boolean(node)});
    }
  }
  return { read, save, initialize() { for (const id of providers) save(id,read(id)); } };
}
module.exports = { createStudio };
