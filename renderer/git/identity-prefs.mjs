// G1·G3 설정: '내 이메일 목록'(잔디의 신원)과 '저장소별 기대 이메일'(커밋 이메일 규칙, T-D17 기본 비어 있음).
// localStorage 'hermit-git-identity-v1'(상태 파일로 함께 저장됨) = { emails: [...], expected: { <저장소 키>: email } }
export const identityPrefsKey = 'hermit-git-identity-v1';
const EMAIL = /^[^\s@]{1,100}@[^\s@]{1,150}$/;

export const repoKey = root => String(root ?? '').replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase();

export function normalizeEmails(input) {
  const list = Array.isArray(input) ? input : String(input ?? '').split(/[\s,;]+/);
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const value = String(item ?? '').trim();
    if (!EMAIL.test(value) || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());
    out.push(value);
    if (out.length >= 20) break;
  }
  return out;
}

export function loadIdentityPrefs(storage = globalThis.localStorage) {
  let raw = null;
  try { raw = JSON.parse(storage?.getItem(identityPrefsKey) ?? 'null'); } catch { raw = null; }
  const expected = {};
  for (const [key, value] of Object.entries(raw?.expected ?? {})) {
    if (typeof value === 'string' && EMAIL.test(value.trim())) expected[key] = value.trim();
  }
  return { emails: normalizeEmails(raw?.emails ?? []), expected };
}

export function saveIdentityPrefs(prefs, storage = globalThis.localStorage) {
  const value = { emails: normalizeEmails(prefs?.emails ?? []), expected: { ...(prefs?.expected ?? {}) } };
  storage?.setItem(identityPrefsKey, JSON.stringify(value));
  if (globalThis.document && globalThis.CustomEvent) globalThis.document.dispatchEvent(new globalThis.CustomEvent('hermit-git-identity-prefs'));
  return value;
}

export function expectedEmailFor(root, storage) {
  return root ? loadIdentityPrefs(storage).expected[repoKey(root)] ?? '' : '';
}

export function setExpectedEmail(root, email, storage) {
  const prefs = loadIdentityPrefs(storage);
  const value = String(email ?? '').trim();
  if (value && !EMAIL.test(value)) throw new Error('이메일 형식이 올바르지 않습니다.');
  if (value) prefs.expected[repoKey(root)] = value; else delete prefs.expected[repoKey(root)];
  return saveIdentityPrefs(prefs, storage);
}

if (typeof window !== 'undefined') {
  window.hermitGitIdentityPrefs = { load: loadIdentityPrefs, save: saveIdentityPrefs, expectedFor: expectedEmailFor, setExpected: setExpectedEmail, repoKey };
}
