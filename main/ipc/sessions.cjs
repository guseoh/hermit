// 작업 세션 도우미 IPC.
//  - task-legacy-session: 채팅 시절 Claude 작업의 대화 ID. 예전 채팅은 앱 데이터의 claude-history/<작업 ID>.json에
//    Claude 세션 ID를 남겼다. 이 ID로 claude를 열어 예전 대화를 그대로 이어 간다(파일은 읽기만 한다).
//  - open-in-explorer: 폴더를 Windows 탐색기로 연다(실제로 있는 절대 경로의 폴더만).
// claudeTranscriptExists는 spawn이 쓴다: 대화 기록이 있으면 --resume, 없으면 --session-id로 새 대화를 연다.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function legacySession(directory, taskId) {
  if (typeof taskId !== 'string' || !uuid.test(taskId)) throw new Error('잘못된 작업 ID입니다.');
  let history;
  try { history = JSON.parse(await fs.readFile(path.join(directory, taskId + '.json'), 'utf8')); }
  catch { return null; }
  const id = history?.sessionId ?? history?.tui?.sessionId ?? history?.reservedSessionId;
  return typeof id === 'string' && uuid.test(id) ? id : null;
}

// Claude Code는 대화를 ~/.claude/projects/<인코딩한 폴더>/<세션 ID>.jsonl에 쓴다. 버전·worktree에 따라 폴더 인코딩이
// 달라질 수 있어, 작업 폴더로 만든 이름을 먼저 보고 없으면 모든 프로젝트 폴더를 찾는다.
async function claudeTranscriptExists(cwd, sessionId, configDirectory = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')) {
  if (typeof sessionId !== 'string' || !uuid.test(sessionId)) return false;
  const projects = path.join(configDirectory, 'projects');
  const name = sessionId + '.jsonl';
  const exists = async folder => !!(await fs.stat(path.join(projects, folder, name)).catch(() => null))?.isFile();
  const encoded = typeof cwd === 'string' ? path.resolve(cwd).replace(/[^a-z0-9]/gi, '-') : '';
  if (encoded && await exists(encoded)) return true;
  const folders = await fs.readdir(projects, { withFileTypes: true }).catch(() => []);
  for (const folder of folders) if (folder.isDirectory() && folder.name !== encoded && await exists(folder.name)) return true;
  return false;
}

async function openableDirectory(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('절대 경로의 폴더만 열 수 있습니다.');
  const resolved = path.resolve(directory);
  const stat = await fs.stat(resolved).catch(() => null);
  if (!stat?.isDirectory()) throw new Error('폴더를 찾지 못했습니다: ' + resolved);
  return resolved;
}

module.exports = Object.assign(({ handle, app, shell }) => {
  handle('task-legacy-session', taskId => legacySession(path.join(app.getPath('userData'), 'claude-history'), taskId));
  handle('open-in-explorer', async directory => {
    const message = await shell.openPath(await openableDirectory(directory));
    if (message) throw new Error(message);
  });
}, { legacySession, claudeTranscriptExists, openableDirectory });
