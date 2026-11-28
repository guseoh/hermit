// 예약·반복 작업(Scheduled Tasks) 엔진(main/scheduler.cjs).
// 트레이 상주 앱에서 정기 테스트·PR 점검·빌드 확인 명령을 주기적으로 실행하고 최근 결과를 기록한다.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const MIN_INTERVAL_MIN = 1;
const MAX_INTERVAL_MIN = 1440; // 24시간
const MAX_JOBS = 50;
const RUN_TIMEOUT_MS = 60000;

function normalizeJob(input) {
  if (!input || typeof input !== 'object') throw new Error('예약 작업 정보가 필요합니다.');
  const name = String(input.name ?? '').trim().slice(0, 80);
  if (!name) throw new Error('작업 이름을 입력하세요.');
  const command = String(input.command ?? '').trim();
  if (!command || command.length > 500 || /[\r\n]/.test(command)) {
    throw new Error('실행할 PowerShell 명령을 한 줄(500자 이하)로 입력하세요.');
  }
  const cwd = String(input.cwd ?? '').trim();
  if (!cwd || !path.isAbsolute(cwd)) throw new Error('실행 폴더(절대 경로)를 지정하세요.');
  const intervalMinutes = Math.round(Number(input.intervalMinutes));
  if (!Number.isFinite(intervalMinutes) || intervalMinutes < MIN_INTERVAL_MIN || intervalMinutes > MAX_INTERVAL_MIN) {
    throw new Error(`실행 주기는 ${MIN_INTERVAL_MIN}~${MAX_INTERVAL_MIN}분 사이여야 합니다.`);
  }
  return {
    id: typeof input.id === 'string' && input.id ? input.id : randomUUID(),
    name,
    cwd,
    command,
    intervalMinutes,
    enabled: input.enabled !== false,
    lastRunAt: Number.isFinite(input.lastRunAt) ? input.lastRunAt : null,
    lastStatus: input.lastStatus ?? null, // 'ok' | 'failed' | null
    lastOutput: typeof input.lastOutput === 'string' ? input.lastOutput.slice(0, 8000) : ''
  };
}

function isDue(job, now = Date.now()) {
  if (!job?.enabled) return false;
  if (!Number.isFinite(job.lastRunAt)) return true;
  return now - job.lastRunAt >= job.intervalMinutes * 60 * 1000;
}

function loadJobs(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.map(item => { try { return normalizeJob(item); } catch { return null; } }).filter(Boolean);
  } catch {
    return [];
  }
}

function saveJobs(file, jobs) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(jobs.slice(0, MAX_JOBS), null, 2), 'utf8');
  fs.renameSync(temp, file);
}

function runCommand(shellExe, job) {
  return new Promise(resolve => {
    const started = Date.now();
    execFile(shellExe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', job.command], {
      cwd: job.cwd,
      windowsHide: true,
      timeout: RUN_TIMEOUT_MS,
      maxBuffer: 1024 * 1024
    }, (error, stdout, stderr) => {
      const combined = [stdout, stderr].filter(Boolean).join('\n').trim();
      const output = combined.length > 8000 ? combined.slice(-8000) : combined;
      resolve({
        ok: !error,
        durationMs: Date.now() - started,
        output: output || (error ? error.message : '(출력 없음)'),
        at: Date.now()
      });
    });
  });
}

function createScheduler({ file, shellExe, onRun }) {
  let jobs = loadJobs(file);
  const running = new Set();

  const persist = () => saveJobs(file, jobs);

  const list = () => jobs.map(j => ({ ...j, running: running.has(j.id) }));

  const upsert = input => {
    const normalized = normalizeJob(input);
    const index = jobs.findIndex(j => j.id === normalized.id);
    if (index >= 0) {
      jobs[index] = {
        ...jobs[index],
        name: normalized.name,
        cwd: normalized.cwd,
        command: normalized.command,
        intervalMinutes: normalized.intervalMinutes,
        enabled: normalized.enabled
      };
    } else {
      if (jobs.length >= MAX_JOBS) throw new Error(`예약 작업은 최대 ${MAX_JOBS}개까지 등록할 수 있습니다.`);
      jobs.push(normalized);
    }
    persist();
    return list();
  };

  const remove = id => {
    jobs = jobs.filter(j => j.id !== id);
    persist();
    return list();
  };

  const runNow = async id => {
    const job = jobs.find(j => j.id === id);
    if (!job) throw new Error('예약 작업을 찾지 못했습니다.');
    if (running.has(id)) throw new Error('이미 실행 중인 예약 작업입니다.');
    running.add(id);
    try {
      const result = await runCommand(shellExe, job);
      job.lastRunAt = result.at;
      job.lastStatus = result.ok ? 'ok' : 'failed';
      job.lastOutput = result.output;
      persist();
      const payload = { id: job.id, name: job.name, ...result };
      onRun?.(payload);
      return payload;
    } finally {
      running.delete(id);
    }
  };

  const tick = (now = Date.now()) => {
    for (const job of jobs) {
      if (running.has(job.id) || !isDue(job, now)) continue;
      runNow(job.id).catch(() => {});
    }
  };

  return { list, upsert, remove, runNow, tick };
}

module.exports = { normalizeJob, isDue, loadJobs, saveJobs, createScheduler };
