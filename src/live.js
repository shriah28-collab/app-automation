// What an AI is writing right now. It is kept in memory only: the finished message comes from GitHub.
// KV is too slow for this and allows too few writes, so each chat has a small Durable Object.
const STALE_MS = 30000;
const MAX = 20000;

export class Live {
  constructor() {
    this.texts = {};
  }

  async fetch(request) {
    if (request.method === 'POST') {
      const { who, req, text, step } = await request.json();
      this.texts[who] = { req, text, step, at: Date.now() };
      return Response.json({ ok: true });
    }
    // A job that was stopped cannot clear its text, so an old one is left out.
    const fresh = Object.entries(this.texts).filter(([, t]) => (t.text || t.step) && Date.now() - t.at < STALE_MS);
    return Response.json(Object.fromEntries(fresh.map(([who, { req, text, step }]) => [who, { req, text, ...(step && { step }) }])));
  }
}

const chat = (env, repo, number) => env.LIVE.get(env.LIVE.idFromName(`${repo}|${number}`.toLowerCase()));

export async function readLive(env, repo, number) {
  return env.LIVE ? (await chat(env, repo, number).fetch('https://live/')).json() : {};
}

// req is the message being answered, so the text never shows up under a later one.
export async function saveLive(env, repo, number, { who, req, text, step } = {}) {
  if (!env.LIVE || !['claude', 'codex', 'agy'].includes(who) || !Number.isSafeInteger(req) || typeof text !== 'string') return false;
  await chat(env, repo, number).fetch('https://live/', { method: 'POST', body: JSON.stringify({ who, req, text: text.slice(0, MAX), ...(typeof step === 'string' && { step: step.slice(0, 1000) }) }) });
  return true;
}
