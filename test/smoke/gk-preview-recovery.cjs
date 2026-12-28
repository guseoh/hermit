// 주소 문법 오류와 실제 포트 연결 실패를 구분하고 성공한 문서에만 도구를 연다.
module.exports = async ({ evaluate, waitFor, assert, shot }) => {
  const http = require('node:http');
  const server = http.createServer((_, response) => {
    response.setHeader('Content-Type', 'text/plain');
    response.end('Hermit preview');
  });
  const listen = port => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const stop = () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  const state = () => evaluate(`(() => {
    const host = window.previewProbe.host;
    return [host.querySelector('.preview-capture-btn').hidden, host.querySelector('.tool-error').textContent, host.querySelector('.tool-error').hidden];
  })()`);
  try {
    await listen(0);
    const port = server.address().port;
    const url = 'http://127.0.0.1:' + port;
    await stop();
    await evaluate(`window.previewProbe = openPreviewPanel(); previewProbe.navigate('${url}'); true`);
    await waitFor(async () => (await state())[1].includes('포트 ' + port), '포트 오류 안내', 35000);
    assert.ok((await state())[0]);
    await shot('gk-port-offline');
    await listen(port);
    await evaluate('previewProbe.host.querySelector("form").requestSubmit(); true');
    await waitFor(async () => !(await state())[0], '연결 뒤 도구 노출');
    assert.ok((await state())[2]);
    await shot('gk-port-recovered');
    await evaluate('previewProbe.navigate("https://example.invalid"); true');
    assert.ok((await state())[0], '잘못된 주소에 이전 도구를 노출하지 않는다');
  } finally {
    if (server.listening) await stop();
    await evaluate('if (window.previewProbe) closeDocumentTab(previewProbe); delete window.previewProbe; true');
  }
};
