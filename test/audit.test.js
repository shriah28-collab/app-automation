import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AREAS, createAudit, createFullAudit, readAudit, reports } from '../src/audit.js';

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

test('full audit opens one issue per area, and the PC agent has a prompt for each', async () => {
  const script = readFileSync(new URL('../agent/agy-review.ps1', import.meta.url), 'utf8');
  for (const key of Object.keys(AREAS)) assert.match(script, new RegExp(`^\\s+${key}\\s+= '`, 'm'));
  const titles = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    titles.push(JSON.parse(init.body).title);
    return Response.json({ number: titles.length });
  };
  const got = await createFullAudit(env).finally(() => (globalThis.fetch = real));
  assert.equal(got.count, Object.keys(AREAS).length);
  assert.equal(titles.length, got.count);
});
