// T25 모의 openai-compatible 서버(시험 중에만 127.0.0.1에 뜬다). 마지막 user 메시지로 동작을 고른다:
//  retry503(첫 요청 503, 다음 성공) · limit429(429 retry-after 120) · auth(401) · cut(조각 하나 뒤 끊김) · slow(느린 스트림) · 그 밖은 정상.
// 정상 응답: 'hello ' 'world' + usage(prompt 11, completion 2) + [DONE]. 받은 요청(본문·인증 머리글)은 requests에 쌓는다.
const http = require('node:http');

function startMockApi({ port = 0 } = {}) {
  const requests = [];
  const seen = new Map();
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', async () => {
      let json = null;
      try { json = JSON.parse(body); } catch {}
      requests.push({ url: req.url, method: req.method, authorization: req.headers.authorization ?? null, body: json });
      const last = json?.messages?.filter(m => m.role === 'user').at(-1)?.content ?? '';
      const count = (seen.get(last) ?? 0) + 1;
      seen.set(last, count);
      if (req.url !== '/v1/chat/completions') { res.writeHead(404); return res.end(); }
      if (last === 'retry503' && count === 1) { res.writeHead(503, { 'retry-after': '0' }); return res.end('busy'); }
      if (last === 'limit429') { res.writeHead(429, { 'retry-after': '120' }); return res.end('limit'); }
      if (last === 'auth') { res.writeHead(401); return res.end('no'); }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const send = obj => res.write('data: ' + JSON.stringify(obj) + '\n\n');
      const chunk = text => send({ choices: [{ index: 0, delta: { content: text } }] });
      if (last === 'cut') { chunk('partial'); setTimeout(() => res.socket.destroy(), 30); return; }
      if (last === 'slow') {
        for (let i = 0; i < 200 && !res.destroyed; i++) { chunk('.'); await new Promise(r => setTimeout(r, 40)); }
      } else { chunk('hello '); chunk('world'); }
      send({ choices: [], usage: { prompt_tokens: 11, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 3 } } });
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => {
    const { port: bound } = server.address();
    resolve({ url: `http://127.0.0.1:${bound}/v1`, requests, close: () => new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); }) });
  }));
}

module.exports = { startMockApi };
