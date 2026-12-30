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
  if (!same(m[2], await sign(env, `s:${m[1]}`))) return false;
  // Sessions made before the owner logged out everywhere no longer count.
  return Number(m[1]) - MAX_AGE > Number((await env.NEWS?.get(SINCE)) || 0);
}

const SINCE = 'sessions-since';
export async function logoutAll(env, now = Date.now()) {
  if (!env.NEWS) return false;
  await env.NEWS.put(SINCE, String(Math.floor(now / 1000)));
  return true;
}

const MAX_TRIES = 5;
const LOCK_MS = 15 * 60000;
// KV can be a little late, so this server also remembers by itself.
const tries = new Map();
// One IPv6 user owns a whole /64, so only that part counts. "::" stands for the zeros left out.
function net64(ip) {
  const [left, right = []] = ip.split('::').map((half) => half.split(':').filter(Boolean));
  const zeros = Array(Math.max(0, 8 - left.length - right.length)).fill('0');
  return [...left, ...zeros, ...right].slice(0, 4).map((part) => parseInt(part, 16).toString(16)).join(':');
}
const tryKey = (ip) => `login:${ip.includes(':') ? net64(ip) : ip}`;

// Counts a login attempt before the password is checked. Returns the minutes left when locked, otherwise 0.
export async function takeTry(env, ip, now = Date.now()) {
  const key = tryKey(ip);
  const saved = await env.NEWS?.get(key, 'json').catch(() => null);
  const known = [tries.get(key), saved].filter((t) => t && t.until > now);
  const n = Math.max(0, ...known.map((t) => t.n));
  if (n >= MAX_TRIES) return Math.ceil((Math.max(...known.map((t) => t.until)) - now) / 60000);
  const next = { n: n + 1, until: now + LOCK_MS };
  if (tries.size >= 1000) tries.clear();
  tries.set(key, next);
  // A full KV must not keep the owner out.
  await env.NEWS?.put(key, JSON.stringify(next), { expirationTtl: LOCK_MS / 1000 }).catch(() => {});
  return 0;
}

export async function clearTries(env, ip) {
  tries.delete(tryKey(ip));
  await env.NEWS?.delete(tryKey(ip)).catch(() => {});
}
