// Kept in KV, never in the repository, which may be public.
const key = (env) => `instructions:${env.TARGET_REPO}`;
export const MAX = 8000;

export const readInstructions = async (env) => (await env.NEWS?.get(key(env))) || '';

export async function saveInstructions(env, text) {
  if (!env.NEWS || typeof text !== 'string' || text.length > MAX) return false;
  await env.NEWS.put(key(env), text.trim());
  return true;
}
