import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readInstructions, saveInstructions } from '../src/instructions.js';

test('each project keeps its own instructions', async () => {
  const data = {};
  const NEWS = { get: async (k) => data[k] ?? null, put: async (k, v) => { data[k] = v; } };
  assert.equal(await saveInstructions({ NEWS, TARGET_REPO: 'me/a' }, ' বাংলায় '), true);
  assert.equal(await readInstructions({ NEWS, TARGET_REPO: 'me/a' }), 'বাংলায়');
  assert.equal(await readInstructions({ NEWS, TARGET_REPO: 'me/b' }), '');
  assert.equal(await saveInstructions({ NEWS, TARGET_REPO: 'me/a' }, 'x'.repeat(8001)), false);
});
