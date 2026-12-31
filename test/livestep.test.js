import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Live, readLive, saveLive } from '../src/live.js';

test('what Claude is doing is kept even before it has written anything', async () => {
  const chats = new Map();
  const env = { LIVE: { idFromName: (n) => n, get: (n) => chats.get(n) || chats.set(n, ((o) => ({ fetch: (url, init) => o.fetch(new Request(url, init)) }))(new Live())).get(n) } };
  await saveLive(env, 'me/app', 5, { who: 'claude', req: 9, text: '', step: 'Read a.js' });
  assert.deepEqual(await readLive(env, 'me/app', 5), { claude: { req: 9, text: '', step: 'Read a.js' } });
  await saveLive(env, 'me/app', 5, { who: 'claude', req: 9, text: '' });
  assert.deepEqual(await readLive(env, 'me/app', 5), {});
});

test('the steps of Claude are put into words, the newest marked as going on', () => {
  const page = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const [code] = page.match(/function stepText\([\s\S]*?\n\}/);
  const stepText = new Function('t', `${code}; return stepText;`)((bn, en) => en);
  assert.equal(stepText('Read a.js\nGrep\nEdit b.js'), '✓ Reading a.js\n✓ Searching the code\n▶ Editing b.js…');
  assert.equal(stepText(), '');
});
