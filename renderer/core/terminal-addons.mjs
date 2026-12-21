// xterm 애드온 불러오기: 검색(@xterm/addon-search), 웹 링크(@xterm/addon-web-links), Unicode 11 폭(@xterm/addon-unicode11).
// CSP(script-src 'self') 때문에 node_modules의 UMD 파일을 <script>로 읽는다. 파일이 없거나 읽지 못해도 앱은 그대로 돌고,
// 그 기능만 빠진다(terminal-webgl.mjs와 같은 방식). 다 읽으면 window.hermitTerminalAddons.ready가 풀린다.
export const addonScripts = {
  search: { src: 'node_modules/@xterm/addon-search/lib/addon-search.js', global: 'SearchAddon' },
  webLinks: { src: 'node_modules/@xterm/addon-web-links/lib/addon-web-links.js', global: 'WebLinksAddon' },
  unicode11: { src: 'node_modules/@xterm/addon-unicode11/lib/addon-unicode11.js', global: 'Unicode11Addon' },
  image: { src: 'node_modules/@xterm/addon-image/lib/addon-image.js', global: 'ImageAddon' }
};

// UMD 번들은 window.<이름>.<이름>으로 클래스를 내보낸다.
export function addonClass(scope, name) {
  const value = scope?.[name];
  return typeof value?.[name] === 'function' ? value[name] : null;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const available = {};
  const status = {};
  const load = ([key, { src, global }]) => new Promise(resolve => {
    if (addonClass(window, global)) { available[key] = addonClass(window, global); status[key] = 'ready'; resolve(); return; }
    const tag = document.createElement('script');
    tag.src = src;
    tag.onload = () => {
      available[key] = addonClass(window, global);
      status[key] = available[key] ? 'ready' : '애드온을 읽지 못함';
      resolve();
    };
    tag.onerror = () => { status[key] = src.split('/').slice(1, 3).join('/') + '이 설치되지 않음'; resolve(); };
    document.head.append(tag);
  });
  const ready = Promise.all(Object.entries(addonScripts).map(load)).then(() => available);
  window.hermitTerminalAddons = {
    ready,
    get: key => available[key] ?? null,
    status: () => ({ ...status })
  };
}
