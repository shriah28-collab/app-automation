import test from 'node:test';
import assert from 'node:assert/strict';
import { autoData, setAutoData } from '../src/autodata.js';

test('permission goes by itself only after an AI asked, when switched on, and at most twice', async () => {
  const kv = new Map();
  const env = { TARGET_REPO: 'me/app', STUDIO_DB_URL: 'x', NEWS: { get: async (k) => (kv.has(k) ? JSON.parse(kv.get(k)) : null), put: async (k, v) => kv.set(k, v) } };
  const issue = { number: 1, title: '[task] a', body: 'কত বিক্রি?', state: 'open', user: { login: 'me' }, created_at: '2026-01-01T00:00:00Z' };
  const comments = [];
  let id = 0;
  const add = (body) => comments.push({ id: ++id, body, user: { login: 'me' }, created_at: '2026-01-01T00:00:00Z' });
  const answer = (req) => add(`<!-- task-part -->\n[[NEED-DATA]] sales\n`) && add(`<!-- task-done:${req} -->`);
  const fetched = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    if (options.method === 'POST') add(JSON.parse(options.body).body);
    const body = options.method === 'POST' ? comments.at(-1) : /\/comments/.test(url) ? comments : issue;
    return new Response(JSON.stringify(body));
  };
  try {
    answer(0);
    assert.equal(await autoData(env, 1), false);
    await setAutoData(env, true);
    for (const expected of [true, true, false]) {
      assert.equal(await autoData(env, 1), expected);
      if (expected) answer(id);
    }
    // A new message starts the count again, but not after Stop or in an audit that fixes by itself.
    for (const [ask, stop, expected] of [['আবার', false, true], ['আবার', true, false], ['অডিট\n<!-- studio-loop -->', false, false]]) {
      add(`<!-- studio-msg -->\n${ask}`);
      const req = id;
      answer(req);
      if (stop) add(`<!-- task-stopped:${req} -->`);
      assert.equal(await autoData(env, 1), expected);
      if (expected) answer(id);
    }
  } finally { globalThis.fetch = fetched; }
});
