// 상태 파이프(설계 §3.7, §14 6단계): 앱 밖 PowerShell의 `hermit` 명령이 앱에 묻고 알리는 곳.
//  - 인증·범위: 사용자 데이터 폴더(status\connection.json)에 파이프 이름과 앱을 켤 때마다 바뀌는 토큰을 적는다.
//    이 파일을 읽을 수 있는 사용자 프로세스만 말할 수 있다. 이름 있는 파이프(로컬)만 쓰고 네트워크 포트는 열지 않는다.
//  - 권한 구분: status(읽기)와 외부 실행 알림(run-start·run-end)은 늘 받는다. 터미널 제어(input·close)는 설정에서
//    켰을 때만 받는다(기본 꺼짐). 에이전트 터미널은 그와 별도로 '에이전트 터미널도 허용'을 켜야 받는다(기본 꺼짐):
//    앱 안의 에이전트도 같은 사용자로 돌아 토큰 파일을 읽을 수 있고(Windows에서는 mode 0o600이 효과가 없다),
//    그러면 다른 에이전트의 승인 화면에 입력하거나 그 터미널을 닫을 수 있기 때문이다.
//  - 외부 실행 식별: 실행 ID(HERMIT_RUN_ID)와 셸 pid로 등록한다. 같은 셸 pid에서 아직 끝나지 않은 실행이 있으면 다시 등록하지
//    않고 그 실행 ID를 돌려준다. 셸이 사라진 외부 실행은 읽을 때 끝낸다.
// 한 연결 = 요청 한 줄(JSON) → 응답 한 줄(JSON).
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, timingSafeEqual } = require('node:crypto');

const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const agents = new Set(['claude', 'codex', 'agy']);
const maxLine = 16 * 1024;

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

// runs: main/runs.cjs의 저장소, snapshot(): 렌더러가 보낸 터미널 목록,
// control: { enabled(), isPane(id), isAgentPane(id), agentsAllowed(), paneRule(id) → 'allow'|'deny'|null, input(id, text), close(id) }
// 터미널별 규칙(Phase 4, F19): 사용자가 터미널 메뉴에서 '허용'한 터미널은 에이전트 터미널이어도 받고, '차단'한 터미널은 늘 거절한다.
// 파이프라인 조회(OR-13·F18): status와 같은 읽기 권한으로 'pipeline' 한 건의 단계·최근 사건을 돌려준다(제어는 없다).
function createStatusServer({ folder, runs, snapshot, control, isAlive = alive, now = Date.now }) {
  const token = randomBytes(24).toString('hex');
  const name = 'hermit-status-' + process.pid + '-' + randomBytes(6).toString('hex');
  const pipe = '\\\\.\\pipe\\' + name;
  const file = path.join(folder, 'connection.json');
  const expected = Buffer.from(token);

  // 셸이 사라진 외부 실행을 끝낸다(앱이 꺼져 있는 동안 끝난 셸, 창을 닫아 run-end를 못 보낸 셸).
  function sweep() {
    for (const run of runs.list()) {
      if (run.source !== 'shell' || run.status === 'ended' || !Number.isInteger(run.shellPid)) continue;
      if (!isAlive(run.shellPid)) runs.report({ kind: 'run-end', runId: run.id, at: now() });
    }
  }

  function externalRuns() {
    return runs.list().filter(run => run.source === 'shell' && run.status !== 'ended')
      .map(run => ({ id: run.id, agent: run.agent, status: run.status, cwd: run.cwd, startedAt: run.startedAt, shellPid: run.shellPid }));
  }

  function answer(message) {
    const given = Buffer.from(String(message?.token ?? ''));
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, error: 'unauthorized' };
    switch (message.op) {
      case 'status': {
        sweep();
        const view = snapshot() ?? {};
        // 목록에는 단계·사건을 빼고 요약만(상세는 'pipeline').
        const pipelines = (view.pipelines ?? []).map(({ steps, events, ...rest }) => rest);
        return { ok: true, at: now(), terminals: view.terminals ?? [], pipelines, external: externalRuns(), control: control.enabled() };
      }
      case 'pipeline': {
        const id = String(message.id ?? '');
        if (!id || id.length > 80) return { ok: false, error: 'invalid' };
        const list = (snapshot() ?? {}).pipelines ?? [];
        const found = list.filter(item => String(item.id).toLowerCase().startsWith(id.toLowerCase()));
        if (found.length > 1 && !found.some(item => item.id === id)) return { ok: false, error: 'ambiguous' };
        const pipeline = found.find(item => item.id === id) ?? found[0];
        return pipeline ? { ok: true, at: now(), pipeline } : { ok: false, error: 'unknown-pipeline' };
      }
      case 'run-start': {
        if (!agents.has(message.agent) || !Number.isInteger(message.shellPid) || message.shellPid <= 0) return { ok: false, error: 'invalid' };
        sweep();
        const existing = runs.list().find(run => run.source === 'shell' && run.status !== 'ended' && run.shellPid === message.shellPid);
        if (existing) return { ok: true, runId: existing.id, duplicate: true };
        const runId = idPattern.test(message.runId ?? '') ? message.runId : undefined;
        const result = runs.report({
          kind: 'run-start', source: 'shell', agent: message.agent, runId,
          cwd: typeof message.cwd === 'string' ? message.cwd : undefined,
          shellPid: message.shellPid, shellStartedAt: Number.isFinite(message.shellStartedAt) ? message.shellStartedAt : undefined
        });
        return result ? { ok: true, runId: result.run.id, duplicate: false } : { ok: false, error: 'rejected' };
      }
      case 'run-end': {
        const run = idPattern.test(message.runId ?? '') ? runs.get(message.runId.toLowerCase()) : null;
        // 외부 셸이 등록한 실행만 외부에서 끝낼 수 있다(앱 터미널의 실행은 건드리지 않는다).
        if (!run || run.source !== 'shell') return { ok: false, error: 'unknown-run' };
        runs.report({ kind: 'run-end', runId: run.id, exitCode: Number.isInteger(message.exitCode) ? message.exitCode : undefined });
        return { ok: true };
      }
      case 'spaces': {
        sweep();
        const terms = (snapshot() ?? {}).terminals ?? [];
        const byProject = new Map();
        for (const t of terms) {
          const name = t.project || '기타';
          if (!byProject.has(name)) byProject.set(name, { project: name, total: 0, counts: {}, terminals: [] });
          const g = byProject.get(name);
          g.total++;
          if (t.state && t.state !== 'idle') g.counts[t.state] = (g.counts[t.state] ?? 0) + 1;
          g.terminals.push({ id: t.id, agent: t.agent, state: t.state, branch: t.branch });
        }
        return { ok: true, at: now(), spaces: [...byProject.values()] };
      }
      case 'spawn':
      case 'focus':
      case 'layout': {
        if (!control.enabled()) return { ok: false, error: 'control-disabled' };
        if (message.op === 'layout') {
          const mode = String(message.mode ?? '');
          if (!['mux', 'board', 'mission', 'review'].includes(mode)) return { ok: false, error: 'invalid' };
          control.layout?.(mode);
          return { ok: true, mode };
        }
        if (message.op === 'focus') {
          if (typeof message.pane !== 'string' || !control.isPane(message.pane)) return { ok: false, error: 'unknown-pane' };
          control.focus?.(message.pane);
          return { ok: true };
        }
        const launcher = String(message.launcher ?? 'shell');
        if (!['shell', 'pwsh', 'claude', 'codex', 'agy'].includes(launcher)) return { ok: false, error: 'invalid' };
        const split = ['tab', 'right', 'down'].includes(message.split) ? message.split : 'tab';
        const cwd = typeof message.cwd === 'string' && message.cwd.length <= 400 ? message.cwd : '';
        control.spawn?.({ launcher, split, cwd, worktree: message.worktree === true });
        return { ok: true };
      }
      case 'tail': {
        if (!control.enabled()) return { ok: false, error: 'control-disabled' };
        if (typeof message.pane !== 'string' || !control.isPane(message.pane)) return { ok: false, error: 'unknown-pane' };
        const rule = control.paneRule?.(message.pane) ?? null;
        if (rule === 'deny') return { ok: false, error: 'pane-denied' };
        if (rule !== 'allow' && !control.agentsAllowed?.() && control.isAgentPane?.(message.pane) !== false) return { ok: false, error: 'agent-pane' };
        const lines = Math.max(1, Math.min(200, Number(message.lines) || 25));
        const text = control.tail?.(message.pane, lines) ?? '';
        return { ok: true, pane: message.pane, text };
      }
      case 'input':
      case 'close': {
        if (!control.enabled()) return { ok: false, error: 'control-disabled' };
        if (typeof message.pane !== 'string' || !control.isPane(message.pane)) return { ok: false, error: 'unknown-pane' };
        const rule = control.paneRule?.(message.pane) ?? null;
        if (rule === 'deny') return { ok: false, error: 'pane-denied' };
        if (rule !== 'allow' && !control.agentsAllowed?.() && control.isAgentPane?.(message.pane) !== false) return { ok: false, error: 'agent-pane' };
        if (message.op === 'close') { control.close(message.pane); return { ok: true }; }
        if (typeof message.text !== 'string' || !message.text || message.text.length > 8000) return { ok: false, error: 'invalid' };
        control.input(message.pane, message.text);
        return { ok: true };
      }
      default:
        return { ok: false, error: 'unknown-op' };
    }
  }

  const server = net.createServer(socket => {
    let buffer = '';
    let done = false;
    socket.setEncoding('utf8');
    socket.setTimeout(3000, () => socket.destroy());
    const reply = line => {
      if (done) return;
      done = true;
      let message = null;
      try { message = JSON.parse(line.replace(/^﻿/, '')); } catch {}
      let result;
      try { result = message ? answer(message) : { ok: false, error: 'invalid' }; }
      catch (error) { result = { ok: false, error: String(error?.message ?? error) }; }
      socket.end(JSON.stringify(result) + '\n');
    };
    socket.on('data', chunk => {
      buffer += chunk;
      if (buffer.length > maxLine) { socket.destroy(); return; }
      const newline = buffer.indexOf('\n');
      if (newline >= 0) reply(buffer.slice(0, newline).trim());
    });
    socket.on('end', () => { if (!done && buffer.trim()) reply(buffer.trim()); });
    socket.on('error', () => {});
  });
  server.on('error', () => {});
  server.listen(pipe);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 1, pipe: name, token, pid: process.pid, startedAt: now() }), { mode: 0o600 });

  return {
    pipe, name, token, file, answer, sweep,
    close() {
      server.close();
      // 다른 Hermit이 같은 파일을 새로 썼으면 지우지 않는다.
      try { if (JSON.parse(fs.readFileSync(file, 'utf8')).token === token) fs.rmSync(file, { force: true }); } catch {}
    }
  };
}

module.exports = { createStatusServer, alive };
