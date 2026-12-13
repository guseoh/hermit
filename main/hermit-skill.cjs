// 공식 Hermit 에이전트 오케스트레이션 Skill(hermit-orchestrator/SKILL.md) 생성 및 Claude·Codex·Antigravity 원클릭 설치.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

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

function skillTargets(home = os.homedir()) {
  return [
    { id: 'claude', label: 'Claude Code', file: path.join(home, '.claude', 'skills', SKILL_NAME, 'SKILL.md') },
    { id: 'codex', label: 'Codex', file: path.join(home, '.codex', 'skills', SKILL_NAME, 'SKILL.md') },
    { id: 'agy', label: 'Antigravity (agy)', file: path.join(home, '.agents', 'skills', SKILL_NAME, 'SKILL.md') }
  ];
}

function skillStatus(home = os.homedir()) {
  const expected = skillMarkdown();
  return skillTargets(home).map(target => {
    let installed = false;
    let upToDate = false;
    try {
      if (fs.existsSync(target.file)) {
        installed = true;
        upToDate = fs.readFileSync(target.file, 'utf8') === expected;
      }
    } catch {}
    return { ...target, installed, upToDate };
  });
}

function installSkill(ids, home = os.homedir()) {
  const wanted = Array.isArray(ids) && ids.length ? new Set(ids) : null;
  const content = skillMarkdown();
  const results = [];
  for (const target of skillTargets(home)) {
    if (wanted && !wanted.has(target.id)) continue;
    fs.mkdirSync(path.dirname(target.file), { recursive: true });
    fs.writeFileSync(target.file, content, 'utf8');
    results.push({ id: target.id, file: target.file, installed: true });
  }
  return { ok: true, results, status: skillStatus(home) };
}

function uninstallSkill(ids, home = os.homedir()) {
  const wanted = Array.isArray(ids) && ids.length ? new Set(ids) : null;
  for (const target of skillTargets(home)) {
    if (wanted && !wanted.has(target.id)) continue;
    try {
      if (fs.existsSync(target.file)) fs.rmSync(target.file, { force: true });
      const dir = path.dirname(target.file);
      if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
    } catch {}
  }
  return { ok: true, status: skillStatus(home) };
}

module.exports = { SKILL_NAME, SKILL_VERSION, skillMarkdown, skillTargets, skillStatus, installSkill, uninstallSkill };
