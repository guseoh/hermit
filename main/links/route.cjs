// 대화를 어디서 돌릴지 정하고, 부르는 쪽에는 한 모양으로 보인다(명세 6절 B-3).
//  - 실행 서비스를 쓸 수 있으면 서비스에서 돈다. 창을 닫아도 요청이 이어지고, 기다리던 승인에는 다시 켠 창에서 답한다.
//  - 서비스가 꺼져 있거나 대화를 맡을 줄 모르는 옛 판이면 창에서 돈다. 복사나 그 CLI를 모르는 판이면 그런 대화만 창에서 돈다.
//  - 등록한 ACP 에이전트(local)는 늘 창에서 돈다. 등록과 허용은 창이 가지고 있고, 외부 공급자 채팅도 그렇다.
//  - 한 번 정한 자리는 바꾸지 않는다. 답은 그 요청을 들고 있는 쪽으로만 간다.
//  - 답하다 'disconnected'로 끝나면 갔는지 모르는 것이다. 다시 보내지 않고, 다시 붙을 때 오는 지금 상태로 안다.
const { coded } = require('./rpc.cjs');

const METHODS = ['load', 'send', 'steer', 'answer', 'cancel', 'set', 'close', 'snapshot'];

/**
 * createLocal: 창에서 돌릴 연결을 만든다(links.cjs의 createLinks). 처음 쓸 때 한 번 부른다. service: 쓸 수 있는 서비스(host.cjs) 또는 null.
 * emit: 바뀐 것 { id, seq, events }, 또는 서비스에 붙을 때 받는 지금 상태 { id, seq, snapshot }.
 */
function createLinkRoute({ createLocal, service = () => null, emit = _event => {} }) {
  const places = new Map(); // 대화 → { host, cwd, seq }. host가 null이면 창에서 돈다.
  let local = null;
  const here = () => local ??= Promise.resolve(createLocal({ emit })).catch(error => { local = null; throw error; });

  async function open({ local: inWindow = false, ...spec }) {
    if (places.has(spec.id)) throw coded('이미 열린 대화입니다.', 'BUSY');
    const place = { host: null, cwd: spec.cwd, seq: 0 };
    places.set(spec.id, place);
    try {
      const host = inWindow ? null : service();
      if (host && await host.takesLinks(spec)) place.host = host;
      return place.host ? await place.host.link('open', [spec], place.cwd) : (await here()).open(spec);
    } catch (error) {
      if (places.get(spec.id) === place) places.delete(spec.id); // 그 사이 서비스가 이미 가진 대화라고 알려 왔으면 둔다
      throw error;
    }
  }
  async function call(name, id, args) {
    const place = places.get(id);
    if (!place) throw coded('열려 있지 않은 대화입니다.', 'MISSING');
    const result = place.host ? await place.host.link(name, [id, ...args], place.cwd) : await (await here())[name](id, ...args);
    if (name === 'close') places.delete(id);
    return result;
  }
  /** 서비스가 보낸 것(host의 onLink). */
  function receive(data) {
    if (data.snapshot) places.set(data.id, { host: service(), cwd: data.snapshot.cwd, seq: data.seq });
    else if (places.has(data.id)) places.get(data.id).seq = data.seq;
    emit(data);
  }
  /** 서비스가 끝났다(host의 onLinkLost). 거기서 돌던 대화의 결과는 모르고, 기다리던 요청은 만료다. */
  function lost() {
    for (const [id, place] of places) {
      if (!place.host) continue;
      places.delete(id);
      emit({ id, seq: place.seq + 1, events: [{ type: 'link', status: 'lost', at: Date.now() }] });
    }
  }
  /** 창이 끝날 때. 창에서 돌던 것만 끝낸다. */
  const shutdown = async () => { if (local) await (await local).shutdown(); };
  return { open, receive, lost, shutdown, ...Object.fromEntries(METHODS.map(name => [name, (id, ...args) => call(name, id, args)])) };
}

module.exports = { createLinkRoute };
