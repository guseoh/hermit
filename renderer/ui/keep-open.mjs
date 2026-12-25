// 다시 그려도 펼친 채로 두는 <details>. 펼친 것의 이름은 부르는 쪽이 가진 Set(opened)에 남긴다.
// toggle 사건은 다음 프레임보다 늦을 수 있어, 그 사이 다시 그리면 방금 누른 것이 사라진다. 속성 변화는 누른 직후에 온다.
export function keepOpen(details, opened, key, onOpen) {
  details.open = opened.has(key);
  new MutationObserver(() => {
    if (details.open) { opened.add(key); onOpen?.(); } else opened.delete(key);
  }).observe(details, { attributes: true, attributeFilter: ['open'] });
  return details;
}
