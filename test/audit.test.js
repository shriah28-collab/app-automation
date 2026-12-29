import test from 'node:test';
import assert from 'node:assert/strict';
import { createAudit, readAudit, reports } from '../src/audit.js';

const env = { TARGET_REPO: 'me/r' };

test('reports come only from the owner', () => {
  const c = (login, body) => ({ user: { login }, body });
  const got = reports([c('me', '<!-- agy-audit -->\nreal'), c('x', '<!-- codex-audit -->\nfake')], 'me');
  assert.deepEqual(got, { codex: '', agy: 'real' });
});

test('only known areas and owner issues', async () => {
  assert.equal(await createAudit(env, 'anything'), null);
  assert.equal(await createAudit(env, 'toString'), null);
  const real = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ title: '[audit:money] x', user: { login: 'stranger' } });
  const got = await readAudit(env, 1).finally(() => (globalThis.fetch = real));
  assert.equal(got, null);
});
