// 진단 파일: 문제를 알릴 때 붙일 수 있는 글 하나. 버전·환경·상태 요약과 앱 로그의 끝부분만 담는다.
// 터미널 출력, 입력한 글, 작업·폴더 이름, 대화 내용은 넣지 않는다. 자동으로 보내지 않고, 저장 전에 내용을 볼 수 있다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { redact } = require('./app-log.cjs');

const DATA_FILES = ['workbench-state.json', 'control.json', 'service-settings.json', 'agents.json', 'runs/runs.json', 'runs/handoffs-v2.json', 'scrollback/index.json'];
const mb = bytes => (bytes / 1024 / 1024).toFixed(1) + ' MB';

function dataFiles(root) {
  return DATA_FILES.map(name => {
    let stat;
    try { stat = fs.statSync(path.join(root, name)); } catch { return name + ': 없음'; }
    let state = '';
    try { JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')); } catch { state = ' · 읽을 수 없는 JSON'; }
    return name + ': ' + (stat.size / 1024).toFixed(1) + ' KB' + state;
  });
}

function buildReport({ app = /** @type {{ version?: string, packaged?: boolean }} */ ({}), versions = process.versions, state = {}, metrics = [], gpu = {}, dataRoot = null, log = '', now = new Date(), home = undefined } = {}) {
  const lines = (title, items) => ['', '## ' + title, ...items];
  const list = value => Object.entries(value ?? {}).map(([key, item]) => key + ': ' + (item ?? '—'));
  const text = [
    '# Hermit 진단',
    '만든 때: ' + now.toISOString(),
    '터미널 출력, 입력한 글, 대화 내용은 들어 있지 않습니다. 보내기 전에 한 번 읽어 보세요.',
    ...lines('버전', [
      'Hermit: ' + (app.version ?? '—') + (app.packaged ? ' (설치본)' : ' (개발 실행)'),
      'Electron: ' + (versions.electron ?? '—') + ' · Chromium: ' + (versions.chrome ?? '—') + ' · Node: ' + (versions.node ?? '—'),
      'Windows: ' + os.release() + ' · ' + os.arch(),
      'CPU: ' + (os.cpus()[0]?.model.trim() ?? '—') + ' × ' + os.cpus().length + ' · 메모리: ' + mb(os.totalmem()) + ' (남음 ' + mb(os.freemem()) + ')'
    ]),
    ...lines('상태', list(state)),
    ...lines('프로세스', metrics.map(item => [item.type, item.name, mb((item.memory?.workingSetSize ?? 0) * 1024), 'CPU ' + (item.cpu?.percentCPUUsage ?? 0).toFixed(1) + '%'].filter(Boolean).join(' · '))),
    ...lines('그래픽', list(gpu)),
    ...(dataRoot ? lines('데이터 파일', dataFiles(dataRoot)) : []),
    ...lines('로그(끝부분)', [log.trimEnd() || '기록 없음'])
  ].join('\n') + '\n';
  return redact(text, { home });
}

module.exports = { buildReport };
