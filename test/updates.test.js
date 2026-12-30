import test from 'node:test';
import assert from 'node:assert/strict';
import { updateState, readUpdates, sendUpdate, TITLE } from '../src/updates.js';
import { isTask } from '../src/tasks.js';

const c = (body, login = 'me') => ({ body, user: { login }, created_at: '2026-01-01T00:00:00Z' });

test('the update chat shows only the owner and knows when it is stopped', () => {
  const state = updateState([c('<!-- update:claude -->\ndone'), c('<!-- update:stop -->'), c('<!-- update:go -->', 'stranger'), c('plain')], 'me');
  assert.deepEqual(state.messages.map((m) => m.who), ['claude', 'me']);
  assert.equal(state.stopped, true);
  assert.equal(updateState([c('<!-- update:stop -->'), c('<!-- update:go -->')], 'me').stopped, false);
});

test('a hand-over receipt names its note and is not a note itself', () => {
  const [receipt] = updateState([c('<!-- update:me -->\nPC-র Claude-কে দেওয়া হয়েছে: চ্যাট #5\n<!-- handed:2026-01-01T00:00:00Z -->')], 'me').messages;
  assert.equal(receipt.handed, '2026-01-01T00:00:00Z');
  assert.equal(receipt.note, true);
  assert.equal(receipt.text.includes('handed'), false);
});

test('the PC never takes the update chat for a task, and a note wakes no bot', async () => {
  assert.equal(isTask({ title: TITLE }), false);
  const real = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init = {}) => {
    if (init.method !== 'POST') return Response.json([]);
    sent.push(JSON.parse(init.body));
    return Response.json({ number: 5 });
  };
  try {
    await sendUpdate({ TARGET_REPO: 'me/new' }, 'me', '@codex look');
  } finally { globalThis.fetch = real; }
  assert.equal(sent[0].title, TITLE);
  assert.match(sent[1].body, /^<!-- update:me -->\n@\u2060codex/);
});

test('a stop and a go in the same second keep the order they were written in', async () => {
  const at = '2026-01-01T00:00:00Z';
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const issue = String(url).match(/issues\/(\d+)\/comments/)?.[1];
    if (issue) return Response.json([{ id: issue === '1' ? 20 : 10, body: `<!-- update:${issue === '1' ? 'stop' : 'go'} -->`, user: { login: 'me' }, created_at: at }]);
    return Response.json(String(url).includes('page=2') ? [] : [1, 2].map((number) => ({ number, title: TITLE, comments: 1, user: { login: 'me' } })));
  };
  try {
    assert.equal((await readUpdates({ TARGET_REPO: 'me/two' })).stopped, true);
  } finally { globalThis.fetch = real; }
});
