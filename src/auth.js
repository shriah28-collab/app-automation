const enc = new TextEncoder();
const MAX_AGE = 60 * 60 * 24 * 30;

async function sign(env, value) {
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(`${env.APP_PASSWORD}|${env.GITHUB_TOKEN}`),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(value));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function same(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % b.length || 0);
  return diff === 0;
}

export async function login(env, password) {
  if (!env.APP_PASSWORD || env.APP_PASSWORD.length < 12) return null;
  if (!same(await sign(env, `pw:${password}`), await sign(env, `pw:${env.APP_PASSWORD}`))) {
    await new Promise((r) => setTimeout(r, 1500));
    return null;
  }
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  return `session=${exp}.${await sign(env, `s:${exp}`)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${MAX_AGE}`;
}

export async function loggedIn(env, request) {
  const m = (request.headers.get('cookie') || '').match(/(?:^|; )session=(\d+)\.([0-9a-f]{64})/);
  if (!m || Number(m[1]) < Date.now() / 1000) return false;
  return same(m[2], await sign(env, `s:${m[1]}`));
}
