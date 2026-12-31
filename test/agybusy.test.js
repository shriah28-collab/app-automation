import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agyHolder, jobTag } from '../src/status.js';

const items = [
  { repo: 'me/shop', number: 3, title: '[task] a' },
  { repo: 'me/App', number: 54, title: 'change', pull_request: {} },
  { repo: 'me/shop', number: 9, title: '[audit:money] b' },
];

test('the job that holds Agy is named by project, number and kind', async () => {
  for (const [i, kind, project] of [[0, 'agy', 'shop'], [1, 'review', 'App'], [2, 'audit', 'shop']]) {
    const run = [await jobTag(items[i].repo, items[i].number, kind)];
    assert.deepEqual(await agyHolder({ run }, items), { project, number: items[i].number, kind });
  }
});

test("another AI's job does not count as Agy's", async () => {
  assert.equal(await agyHolder({ run: [await jobTag('me/shop', 3, 'codex')] }, items), null);
});
