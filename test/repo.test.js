import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickRepo } from '../src/github.js';

const env = { TARGET_REPO: 'me/main' };

test('only the owner’s repositories can be picked', () => {
  assert.equal(pickRepo(env, null), 'me/main');
  assert.equal(pickRepo(env, 'me/other.app'), 'me/other.app');
  for (const bad of ['you/x', 'me/..', 'me/.', 'me/a/b', 'me/', 'me', 'me/a?x=1']) assert.equal(pickRepo(env, bad), null);
});
