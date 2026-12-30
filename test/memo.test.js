import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gh, ghJson } from '../src/github.js';

test('one request asks GitHub once, and a write empties the memo', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ n: ++calls })));
  const env = { TARGET_REPO: 'o/r', memo: new Map() };
  const [a, b] = await Promise.all([ghJson(env, '/x'), ghJson(env, '/x')]);
  assert.deepEqual([a.n, b.n, calls], [1, 1, 1]);
  await gh(env, '/x', { method: 'POST' });
  assert.equal((await ghJson(env, '/x')).n, 3);
});
