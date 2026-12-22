// Hermit에서 관리하는 테마 하나만 읽고 쓴다. CLI 설정이나 활성 테마는 변경하지 않는다.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const syntax = {
  keyword: ['키워드', '#c4b5fd'], string: ['문자열', '#86efac'],
  comment: ['주석', '#8593ab'], number: ['숫자', '#fdba74'],
  type: ['타입', '#67e8f9'], func: ['함수', '#93c5fd']
};
const roles = {
  claude: {
    claude: ['강조·스피너', '#fca580'], text: ['본문', '#e2e8f0'],
    inactive: ['힌트', '#94a3b8'], subtle: ['구분선', '#475569'],
    userMessageBackground: ['내 메시지 배경', '#292548'], permission: ['승인 테두리', '#fbbf24'],
    planMode: ['계획 모드', '#38bdf8'], diffAdded: ['추가 배경', '#14532d'], diffRemoved: ['삭제 배경', '#7f1d1d']
  },
  agy: {
    accent: ['강조·입력 기호', '#67e8f9'], fg: ['본문', '#e2e8f0'],
    dimFg: ['힌트', '#94a3b8'], border: ['구분선', '#475569'],
    userFg: ['내 메시지', '#c4b5fd'], agentFg: ['성공 표시', '#5eead4'],
    addBg: ['추가 배경', '#14532d'], removeBg: ['삭제 배경', '#7f1d1d'], ...syntax
  },
  codex: { foreground: ['코드 본문', '#e2e8f0'], background: ['코드 배경', '#101827'], ...syntax }
};

const scopes = {
  keyword: 'keyword, storage', string: 'string', comment: 'comment',
  number: 'constant.numeric', type: 'entity.name.type, support.type, storage.type',
  func: 'entity.name.function, support.function'
};

function encode(provider, colors) {
  if (provider === 'codex') {
    const entries = Object.entries(scopes).map(([key, scope]) =>
      `<dict><key>scope</key><string>${scope}</string><key>settings</key><dict><key>foreground</key><string>${colors[key]}</string></dict></dict>`);
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>name</key><string>Hermit Studio</string>
<key>settings</key><array>
<dict><key>settings</key><dict>
<key>foreground</key><string>${colors.foreground}</string>
<key>background</key><string>${colors.background}</string>
</dict></dict>
${entries.join('\n')}
</array></dict></plist>\n`;
  }
  const theme = provider === 'claude'
    ? { name: 'Hermit Studio', base: 'dark', overrides: colors }
    : { name: 'Hermit Studio', base: 'tokyo night', paintScreen: false, colors: {}, code: {} };
  if (provider === 'agy') {
    for (const [key, value] of Object.entries(colors)) {
      (Object.hasOwn(syntax, key) ? theme.code : theme.colors)[key] = value;
    }
  }
  return JSON.stringify(theme, null, 2) + '\n';
}

function createCliThemes(home = os.homedir(), env = process.env) {
  const roots = {
    claude: env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'),
    codex: env.CODEX_HOME || path.join(home, '.codex'),
    agy: path.join(home, '.gemini', 'antigravity-cli')
  };
  async function read(provider) {
    if (typeof provider !== 'string' || !Object.hasOwn(roles, provider)) throw new Error('지원하지 않는 CLI입니다.');
    const file = path.join(roots[provider], 'themes', provider === 'codex' ? 'hermit-studio.tmTheme' : 'hermit-studio.json');
    const fields = roles[provider];
    const result = { file, fields, colors: null };
    const stat = await fs.lstat(file).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!stat) return result;
    const conflict = new Error('기존 파일이 Hermit 형식과 다릅니다. 다른 이름으로 보관한 후 다시 시도하세요. ' + file);
    if (!stat.isFile() || stat.size > 16384) throw conflict;
    const source = (await fs.readFile(file, 'utf8')).replace(/\r\n/g, '\n');
    // 생성 순서대로 색을 복원한 뒤 전체 문서를 대조해 외부에서 추가한 설정을 보호한다.
    const palette = source.match(/#[0-9a-f]{6}/gi) || [];
    const colors = Object.fromEntries(Object.keys(fields).map((key, i) => [key, palette[i]]));
    if (palette.length !== Object.keys(fields).length || encode(provider, colors) !== source) throw conflict;
    return { ...result, colors };
  }
  async function save(provider, values, previous) {
    const { file, fields, colors } = await read(provider);
    if (JSON.stringify(previous) !== JSON.stringify(colors)) throw new Error('테마가 변경되었습니다. 설정을 다시 열어 주세요.');
    const next = {};
    for (const key of Object.keys(fields)) {
      const value = values?.[key];
      if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error('색상 형식은 #RRGGBB입니다.');
      next[key] = value;
    }
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = file + '.' + randomUUID() + '.tmp';
    try {
      await fs.writeFile(temp, encode(provider, next), { flag: 'wx' });
      if (colors) await fs.rename(temp, file);
      else await fs.link(temp, file);
    } finally {
      await fs.rm(temp, { force: true });
    }
    return next;
  }
  return { read, save };
}
module.exports = { createCliThemes };
