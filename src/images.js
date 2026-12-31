import { pcStatus } from './status.js';

// Screenshots can show business data and the repository is public, so they are kept in KV only.
const DAYS = 30;
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

export const imageMark = (ids) => [ids].flat().filter(Boolean).map((id) => `\n<!-- studio-img:${id} -->`).join('');
// One picture gives its id, several give a list.
export const imageOf = (body = '') => {
  const ids = [...body.matchAll(/<!-- studio-img:([0-9a-f]{32}) -->/g)].map((m) => m[1]);
  return ids.length > 1 ? ids : ids[0];
};

// A JPEG in base64, already made small by the phone.
export const validImage = (data) => typeof data === 'string' && data.length <= 2_000_000 && /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(data);

export async function saveImage(env, data) {
  const id = hex(crypto.getRandomValues(new Uint8Array(16)));
  await env.NEWS.put(`img:${id}`, data, { expirationTtl: DAYS * 86400 });
  return id;
}

export async function readImage(env, id) {
  const data = await env.NEWS?.get(`img:${id}`);
  return data ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) : null;
}

// The PC keeps a secret and publishes only its hash, in the owner's pc-status issue.
export async function isPc(env, key) {
  if (!/^[0-9a-f]{64}$/.test(key || '')) return false;
  const { keyHash } = await pcStatus(env);
  return keyHash === hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
}
