// 어댑터를 띄우는 첫 파일. 'Electron을 Node로 띄움' 표시를 지운다.
// 남겨 두면 에이전트가 띄우는 명령까지 물려받아, 그 안에서 Electron 앱을 실행할 때 창 없이 Node로 뜬다.
const { pathToFileURL } = require('node:url');

delete process.env.ELECTRON_RUN_AS_NODE;
process.argv.splice(1, 1);
import(pathToFileURL(process.argv[1]).href).catch(error => { console.error(error?.message ?? error); process.exit(1); });
