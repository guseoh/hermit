// 새로 만든 DOM을 화면의 DOM에 맞춰 넣는다. 같은 것은 그대로 두고 다른 속성·글자·자식만 바꿔,
// 목록을 다시 그려도 포커스·스크롤·마우스 올림·도는 아이콘이 끊기지 않게 한다.
//  - 형제는 data-key로 짝을 찾는다(없으면 같은 태그끼리 차례로).
//  - 동작은 부모에서 위임으로 받는다(노드에 붙인 onclick은 옮겨지지 않는다). 꼭 노드에 붙어야 하는 것은
//    data-live="값"을 달면 값이 같을 때 화면의 노드를 그대로 두고, 다르면 통째로 바꾼다.
const keyOf = node => (node.nodeType === 1 ? node.dataset?.key ?? null : null);

export function morph(from, to) {
  if (from === to) return from;
  if (from.nodeType !== to.nodeType || from.nodeName !== to.nodeName || keyOf(from) !== keyOf(to)) { from.replaceWith(to); return to; }
  if (from.nodeType !== 1) { if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue; return from; }
  const live = to.dataset?.live;
  if (live !== undefined || from.dataset?.live !== undefined) {
    if (live === from.dataset?.live) return from;
    from.replaceWith(to);
    return to;
  }
  if (from.isEqualNode(to)) return from;
  for (const { name } of [...from.attributes]) if (!to.hasAttribute(name)) from.removeAttribute(name);
  for (const { name, value } of to.attributes) if (from.getAttribute(name) !== value) from.setAttribute(name, value);
  morphChildren(from, [...to.childNodes]);
  return from;
}

export function morphChildren(host, nodes) {
  const keyed = new Map();
  for (const child of host.childNodes) { const key = keyOf(child); if (key !== null) keyed.set(key, child); }
  let at = host.firstChild;
  for (const node of nodes) {
    const key = keyOf(node);
    let match = null;
    if (key !== null) match = keyed.get(key) ?? null;
    else if (at && keyOf(at) === null && at.nodeName === node.nodeName) match = at;
    if (!match) { host.insertBefore(node, at); continue; }
    if (match === at) at = at.nextSibling;
    else host.insertBefore(match, at);
    const kept = morph(match, node);
    if (kept !== match && at === match) at = kept.nextSibling;
  }
  while (at) { const next = at.nextSibling; at.remove(); at = next; }
}

// 짧은 요소 만들기: el('span', { class: 'x', title: '…' }, '글', 노드…). 값이 null·false면 그 속성은 달지 않는다.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (name === 'class') node.className = value;
    else if (name === 'data') { for (const [key, item] of Object.entries(value)) if (item !== null && item !== undefined && item !== false) node.dataset[key] = String(item); }
    else if (name === 'style') node.style.cssText = value;
    else if (name.startsWith('on')) node[name] = value;
    else node.setAttribute(name, value === true ? '' : String(value));
  }
  if (tag === 'button' && !node.hasAttribute('type')) node.type = 'button';
  node.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false));
  return node;
}

export function icon(name, extra = '') {
  const node = document.createElement('span');
  node.className = ('nx-i ' + extra).trim();
  node.setAttribute('aria-hidden', 'true');
  window.setPanelIconSvg?.(node, name);
  return node;
}
