// 에이전트 설정 허브 IPC: 허용된 지침·규칙 파일 목록/읽기/쓰기, MCP 서버 조회, Hermit 오케스트레이션 Skill 설치.
const agentHub = require('../agent-hub.cjs');
const { listLoaded } = require('../agent-load.cjs');
const hermitSkill = require('../hermit-skill.cjs');

module.exports = ({ handle }) => {
  handle('agent-hub-instructions', cwd => agentHub.listInstructions(cwd));
  handle('agent-hub-read', (cwd, filePath) => agentHub.readInstructionFile(cwd, filePath));
  handle('agent-hub-write', (cwd, filePath, content) => agentHub.writeInstructionFile(cwd, filePath, content));
  handle('agent-hub-mcp', cwd => agentHub.listMcpServers(cwd));
  handle('agent-hub-loaded', cwd => listLoaded(cwd));
  handle('agent-skill-status', () => hermitSkill.skillStatus());
  handle('agent-skill-install', ids => hermitSkill.installSkill(ids));
  handle('agent-skill-uninstall', ids => hermitSkill.uninstallSkill(ids));
};
