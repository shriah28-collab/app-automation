// Web push without a payload: the service worker asks /api/news what happened.
const enc = new TextEncoder();
const HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$/;

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const EC = { name: 'ECDSA', namedCurve: 'P-256' };

async function keys(env) {
  const saved = await env.NEWS.get('vapid', 'json');
  if (saved) return saved;
  const pair = await crypto.subtle.generateKey(EC, true, ['sign', 'verify']);
  const made = {
    jwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
    public: b64(await crypto.subtle.exportKey('raw', pair.publicKey)),
  };
  await env.NEWS.put('vapid', JSON.stringify(made));
  return made;
}

export const publicKey = async (env) => (await keys(env)).public;

export function allowed(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && HOSTS.test(url.hostname);
  } catch {
    return false;
  }
}

export async function subscribe(env, endpoint) {
  if (!allowed(endpoint)) return false;
  const list = (await env.NEWS.get('subs', 'json')) || [];
  if (!list.includes(endpoint)) await env.NEWS.put('subs', JSON.stringify([...list, endpoint].slice(-10)));
  return true;
}

export async function unsubscribe(env, endpoint) {
  const list = (await env.NEWS.get('subs', 'json')) || [];
  if (list.includes(endpoint)) await env.NEWS.put('subs', JSON.stringify(list.filter((e) => e !== endpoint)));
}

export async function token(env, endpoint, now = Date.now()) {
  const { jwk } = await keys(env);
  const key = await crypto.subtle.importKey('jwk', jwk, EC, false, ['sign']);
  const part = (o) => b64(enc.encode(JSON.stringify(o)));
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 43200, sub: 'mailto:noreply@example.com' })}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(body));
  return `${body}.${b64(sig)}`;
}

export async function ping(env) {
  const list = (await env.NEWS.get('subs', 'json')) || [];
  const key = await publicKey(env);
  const gone = [];
  for (const endpoint of list) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { authorization: `vapid t=${await token(env, endpoint)}, k=${key}`, ttl: '86400', urgency: 'high' },
    });
    if (res.status === 404 || res.status === 410) gone.push(endpoint);
  }
  if (gone.length) await env.NEWS.put('subs', JSON.stringify(list.filter((e) => !gone.includes(e))));
}
