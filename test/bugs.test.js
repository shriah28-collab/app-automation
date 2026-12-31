import test from 'node:test';
import assert from 'node:assert/strict';
import { findings, fixSerious, readBugs } from '../src/bugs.js';
import { compose, taskState } from '../src/tasks.js';
import { nightlyAudit } from '../src/nightly.js';

test('each graded line of an AI answer is one bug, and only the owner account counts', () => {
  const c = (id, body, login = 'me') => ({ id, body, user: { login }, created_at: '2026-01-01T00:00:00Z' });
  const got = findings([
    c(1, '<!-- task-part -->\nদেখলাম।\nHIGH: a.ts:3 ভুল\nউদাহরণ\n**MEDIUM:** b.ts:9 ভুল'),
    c(2, '<!-- codex-chat-part:5 -->\nLOW: c.ts:1'),
    c(3, '<!-- task-part -->\nHIGH: x', 'stranger'),
    c(4, '<!-- studio-msg -->\nHIGH: typed by the owner'),
  ], 'me');
  assert.deepEqual(got.map((b) => [b.who, b.level]), [['claude', 'HIGH'], ['claude', 'MEDIUM'], ['codex', 'LOW']]);
  assert.equal(findings([c(9, '<!-- task-part -->\nLOW: c.ts:1')], 'me')[0].id, got[2].id);
  assert.match(got[0].text, /উদাহরণ/);
});

test('an old bug stays in the list, and the high ones go to one chat', async (t) => {
  const kv = new Map();
  const env = { TARGET_REPO: 'me/bugs', NEWS: { get: async (k) => (kv.has(k) ? JSON.parse(kv.get(k)) : null), put: async (k, v) => kv.set(k, v) } };
  const c = (day, body) => ({ body, user: { login: 'me' }, created_at: `2026-01-0${day}T00:00:00Z`, updated_at: `2026-01-0${day}T00:00:00Z` });
  let list = [c(1, '<!-- task-part -->\nHIGH: old one')];
  const asked = [];
  let made;
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    if (init.method === 'POST') { made = JSON.parse(init.body); return Response.json({ number: 7 }); }
    if (!String(url).includes('/issues/comments')) return Response.json([]);
    asked.push(new URL(url).searchParams.get('since'));
    return Response.json(list);
  });
  assert.equal((await readBugs(env)).length, 1);
  // GitHub gives only what is new, and the old one is still there.
  list = [c(2, '<!-- codex-chat-part:5 -->\nHIGH: new one\nLOW: small')];
  assert.deepEqual((await readBugs(env)).map((b) => b.text).sort(), ['new one', 'old one', 'small']);
  assert.deepEqual(asked, [null, '2026-01-01T00:00:00Z']);
  assert.deepEqual(await fixSerious(env), { ok: true, task: 7 });
  assert.match(made.body, /old one/);
  assert.doesNotMatch(made.body, /small/);
  assert.deepEqual((await readBugs(env)).map((b) => b.status).sort(), ['fixing', 'fixing', 'open']);
  assert.match((await fixSerious(env)).error, /নেই/);
});

test('a message keeps every picture and a failure tells its reason', () => {
  const ids = ['a'.repeat(32), 'b'.repeat(32)];
  const state = taskState({ body: compose('দেখো', 'code', ['claude'], ids), created_at: '2026-01-01T00:00:00Z' },
    [{ id: 1, body: '<!-- task-failed:0 -->\n<!-- why:limit -->', user: { login: 'me' }, created_at: '2026-01-01T00:01:00Z' }], 'me');
  assert.deepEqual(state.messages[0].img, ids);
  assert.match(state.messages[1].text, /লিমিট/);
  assert.equal(state.messages[1].note, true);
});

test('the night audit waits for its hour and runs once a day', async () => {
  const kv = new Map([['nightly', JSON.stringify({ 'me/app': { next: 0, day: '' } })]]);
  const env = { TARGET_REPO: 'me/app', NEWS: { get: async (k) => (kv.has(k) ? JSON.parse(kv.get(k)) : null), put: async (k, v) => kv.set(k, v) } };
  await nightlyAudit(env, new Date('2026-01-01T10:00:00Z'));
  assert.equal(JSON.parse(kv.get('nightly'))['me/app'].day, '');
  const fetched = globalThis.fetch;
  let made = 0;
  globalThis.fetch = async () => (made++, new Response(JSON.stringify({ number: 1 })));
  try {
    await nightlyAudit(env, new Date('2026-01-01T23:00:00Z'));
    await nightlyAudit(env, new Date('2026-01-01T23:02:00Z'));
  } finally { globalThis.fetch = fetched; }
  assert.equal(made, 1);
});
