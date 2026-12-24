// 공식 Hermit 에이전트 오케스트레이션 Skill(hermit-orchestrator/SKILL.md) 생성 및 Claude·Codex·Antigravity 원클릭 설치.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const agents = require('../agents.js');

const SKILL_NAME = 'hermit-orchestrator';
const SKILL_VERSION = '1.2.0';

function skillMarkdown() {
  return `---
name: ${SKILL_NAME}
description: Orchestrate sibling terminals and AI agents inside Hermit using event-driven hermit agent commands. Use only when HERMIT_ENV=1 is set.
---
<!-- hermit-skill-version: ${SKILL_VERSION} -->

# Hermit Agent Orchestrator

Use the local \`hermit\` PowerShell CLI to inspect, prompt, and await sibling panes inside the current Hermit workspace without \`sleep\` polling.

## Mandatory Safety Guard (Check First)
1. Before running any control command, verify \`$env:HERMIT_ENV -eq '1'\`.
   - If \`HERMIT_ENV\` is missing or not \`1\`, STOP immediately and inform the user: "Not running inside a Hermit-managed terminal."
   - Never pass \`-External\` unless the user explicitly asks to control Hermit from an outside shell.
2. Never send prompts, keys, or close commands to your own pane (\`$env:HERMIT_PANE_ID\`).

## Discovery (Always Read-Only)
- List spaces and panes: \`hermit spaces -Json\`
- Full status snapshot: \`hermit status -Json\`
- Target format: exact pane ID, unique ID prefix, tab/task alias, \`Space:agent\` (e.g. \`api:claude\`, \`web:codex\`), or unique Space name.

## Agent Control & Event-Driven Wait (Zero \`sleep\` Polling)
- Start an agent in an existing shell pane:
  \`hermit agent start <target> <claude|codex|agy> -WaitReady\`
- Send a multi-line prompt safely (bracketed paste + Enter) and wait until done:
  \`hermit agent prompt <target> "<prompt>" -Wait done,waiting,failed -Timeout 180 -Json\`
  (For long prompts, write to a file and pass \`-File <path>\`.)
- Wait for one or multiple panes (event-driven, instant wakeup on state transition):
  \`hermit agent wait api:claude,web:codex -Until done,waiting,failed -Timeout 180 -Json\`
  (Add \`-All\` to wait until every listed pane matches.)
- Send special keys (e.g., approve/interrupt):
  \`hermit agent send-keys <target> esc\` or \`hermit agent send-keys <target> y enter\`
- Read clean recent output (ANSI stripped):
  \`hermit agent read <target> -Lines 80 -Clean\`
- Assign a memorable alias to a pane:
  \`hermit agent rename <target> <alias>\`

## Runs, Output and Headless Terminals (new path, works even when the Hermit window is closed)
These go through the Hermit execution service when it runs, otherwise through the window. They print JSON with \`-Json\`.
Exit codes: 0 ok, 1 failed, 2 usage, 3 uncertain, 4 offline, 5 denied (control off / token), 6 conflict or busy, 124 timeout.
- List every run (terminals, chats, background jobs): \`hermit runs -Json\`
- Read output from a character offset (continue from the returned \`to\`): \`hermit run output <id> -After <n> -Json\`; stream until exit: \`hermit run output <id> -Follow\`
- Wait for a state: \`hermit run wait <id> -Until exit,waiting,done -Timeout 120 -Json\`; result and exit code: \`hermit run result <id> -Json\`
- Type into a run (needs the user's "input" control; agent terminals also need "agentPanes"): \`hermit run input <id> "<text>"\` (add \`-NoSubmit\` to skip Enter)
- Open a new Hermit terminal (needs the "start" control): \`hermit run start <shell|claude|codex|agy> -Cwd <absolute folder> -Json\`
- End a run: \`hermit run cancel <id>\`; live events, one JSON per line: \`hermit events -Json\`
- If \`$env:HERMIT_TOKEN\` is set you hold a scoped token: only its project and allowed actions work; do not try to widen it.
- Never change the user's control settings (\`hermit control set\`) or create tokens unless the user asks.

## MCP Tools (when the user registered the Hermit MCP server)
Prefer these structured tools over shell strings: \`hermit_runs\`, \`hermit_inspect\`, \`hermit_output\`, \`hermit_wait\`, \`hermit_input\`, \`hermit_start\`, \`hermit_cancel\`, \`hermit_events\`, \`hermit_doctor\`.
They obey the same controls; a \`control-off\` result means the user has not allowed it, so tell the user instead of retrying.

## Lead Mode (\`$env:HERMIT_CAP\` is set)
When Hermit runs you as a lead chat with "CLI thread control" turned on, \`HERMIT_CAP\` holds a capability token.
Every \`hermit\` command then sees and controls ONLY the threads (DAG node panes) this lead started; other panes answer \`cap-denied\`.
- Prefer the plan card: propose work as a \`hermit-plan\` fence so the user approves it. Use the commands below only for small follow-ups inside an approved run.
- Inspect your threads: \`hermit status -Json\`, \`hermit agent read <thread> -Lines 80 -Clean\`, \`hermit agent wait <thread> -Until done,waiting,failed -Json\`
- Nudge a thread: \`hermit agent prompt <thread> "<text>"\` or \`hermit agent send-keys <thread> enter\`
- Add a temporary node to your run (no write-scope limit, runs alone, checked and receipted like any node):
  \`hermit spawn <claude|codex|agy> "<instruction>" -Parent [-Run <runId>] [-Title <name>] [-File <path>]\`
  (Without \`-Run\` it goes to your most recent run.)
- Restart an agent in one of your thread panes: \`hermit agent start <thread> <agent> -Run <runId> -Node <nodeId>\`
- You cannot close panes, type raw input, or touch the user's own terminals in this mode.
`;
}

// Codex와 agy는 ~/.agents/skills를 함께 읽는다. 예전 판은 Codex용을 ~/.codex/skills에 깔았다(legacy).
// 파일 하나를 여럿이 쓰므로 누가 켰는지 표식에 적고, 쓰는 곳이 남아 있거나 사용자가 고친 파일은 지우지 않는다.
const OWNERS_FILE = '.hermit-install.json';
// 지난 판의 본문 지문(줄바꿈을 \n으로 맞춘 sha256). 본문을 바꿀 때 지금 판의 지문을 여기에 더한다.
const PAST_HASHES = new Set([
  '92877686c3a20f35a7399878c44c9157334a9901e44c29174f3eb40a53de5669', // 1.0.0
  '873693086580a4f7557cbe8aceb98ab0c8d40ca4fc16c8668612aff9ec4f2d79', // 1.1.0
  'a255f87fc56632412e27b5ad25ca1983e910611712266729149cdbaee1873b71' // 1.2.0
]);
const plain = text => text.replace(/\r\n/g, '\n');
const hashOf = text => crypto.createHash('sha256').update(plain(text)).digest('hex');

function skillTargets(home = os.homedir()) {
  const file = dir => path.join(home, dir, 'skills', SKILL_NAME, 'SKILL.md');
  return agents.list.map(agent => {
    /** @type {{ dir: string, legacy?: string }} */
    const skills = agent.skills;
    return { id: agent.id, label: agent.id === 'agy' ? agent.name + ' (agy)' : agent.name, file: file(skills.dir), ...(skills.legacy ? { legacy: file(skills.legacy) } : {}) };
  });
}

// { exists, modified, upToDate, owners }. 표식이 없는 공유 파일은 예전 판이 agy용으로 깐 것이다.
function readSkill(file, fallbackOwners) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return { exists: false, modified: false, upToDate: false, owners: [] }; throw error; }
  const upToDate = plain(text) === plain(skillMarkdown());
  let owners = fallbackOwners;
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(path.dirname(file), OWNERS_FILE), 'utf8'));
    if (Array.isArray(saved.owners)) owners = saved.owners.filter(id => typeof id === 'string');
  } catch { /* 표식이 없거나 깨졌으면 예전 판으로 본다 */ }
  return { exists: true, modified: !upToDate && !PAST_HASHES.has(hashOf(text)), upToDate, owners };
}
const fallbackOwners = target => [target.file.includes(path.sep + '.agents' + path.sep) ? 'agy' : target.id];

function skillStatus(home = os.homedir()) {
  return skillTargets(home).map(target => {
    try {
      const main = readSkill(target.file, fallbackOwners(target));
      const old = target.legacy ? readSkill(target.legacy, [target.id]) : null;
      const own = main.exists && main.owners.includes(target.id);
      const from = own ? main : old?.exists ? old : null;
      return { id: target.id, label: target.label, file: own || !old?.exists ? target.file : target.legacy, installed: Boolean(from), upToDate: Boolean(from?.upToDate), modified: Boolean(from?.modified) };
    } catch (error) { return { id: target.id, label: target.label, file: target.file, installed: false, upToDate: false, modified: false, error: error.message }; }
  });
}

function writeOwners(file, owners) {
  fs.writeFileSync(path.join(path.dirname(file), OWNERS_FILE), JSON.stringify({ owners: [...new Set(owners)].sort(), version: SKILL_VERSION }) + '\n', 'utf8');
}
function removeSkill(file) {
  const dir = path.dirname(file);
  fs.rmSync(file, { force: true });
  fs.rmSync(path.join(dir, OWNERS_FILE), { force: true });
  if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
}
const wantedTargets = (ids, home) => skillTargets(home).filter(target => !Array.isArray(ids) || !ids.length || ids.includes(target.id));

// 돌려주는 값: ok(모두 됐는가), kept(사용자가 고쳐서 손대지 않은 파일), errors, status.
function change(ids, home, work) {
  const kept = new Map(), errors = [];
  for (const target of wantedTargets(ids, home)) {
    try { work(target, file => kept.set(file, { id: target.id, file })); }
    catch (error) { errors.push({ id: target.id, file: target.file, message: error.message }); }
  }
  return { ok: !errors.length, kept: [...kept.values()], errors, status: skillStatus(home) };
}

function installSkill(ids, home = os.homedir()) {
  return change(ids, home, (target, keep) => {
    const now = readSkill(target.file, fallbackOwners(target));
    if (now.exists && now.modified) keep(target.file);
    else {
      fs.mkdirSync(path.dirname(target.file), { recursive: true });
      if (!now.upToDate) fs.writeFileSync(target.file, skillMarkdown(), 'utf8');
    }
    writeOwners(target.file, [...now.owners, target.id]);
    if (!target.legacy) return;
    // 예전 자리에 같은 스킬이 남으면 Codex에 두 번 보인다. 그대로인 것만 치운다.
    const old = readSkill(target.legacy, [target.id]);
    if (old.exists && old.modified) keep(target.legacy);
    else if (old.exists) removeSkill(target.legacy);
  });
}

function uninstallSkill(ids, home = os.homedir()) {
  return change(ids, home, (target, keep) => {
    const now = readSkill(target.file, fallbackOwners(target));
    if (now.exists && now.owners.includes(target.id)) {
      const left = now.owners.filter(id => id !== target.id);
      if (left.length) writeOwners(target.file, left);
      else if (now.modified) { keep(target.file); fs.rmSync(path.join(path.dirname(target.file), OWNERS_FILE), { force: true }); }
      else removeSkill(target.file);
    }
    if (!target.legacy) return;
    const old = readSkill(target.legacy, [target.id]);
    if (old.exists && old.modified) keep(target.legacy);
    else if (old.exists) removeSkill(target.legacy);
  });
}

module.exports = { SKILL_NAME, SKILL_VERSION, skillMarkdown, skillTargets, skillStatus, installSkill, uninstallSkill };
