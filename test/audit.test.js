import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AREAS, createAudit, createFullAudit, readAudit, transcript, running } from '../src/audit.js';

const env = { TARGET_REPO: 'me/r' };

test('transcript takes parts from the owner and knows who has finished', () => {
  const c = (login, body) => ({ user: { login }, body });
  const got = transcript([c('me', '<!-- agy-audit-part -->\none'), c('x', '<!-- codex-audit -->\nfake'), c('me', '<!-- codex-audit -->\nold')], 'me');
  assert.deepEqual(got.messages.map((m) => [m.who, m.text]), [['agy', 'one'], ['codex', 'old']]);
  assert.deepEqual(got.done, { codex: true, agy: false });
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

test('only unfinished open audits count as running, finished ones get closed', async () => {
  const real = globalThis.fetch;
  const closed = [];
  globalThis.fetch = async (url, init = {}) => {
    if (init.method === 'PATCH') { closed.push(url.split('/').pop()); return Response.json({}); }
    const bodies = url.includes('/issues/1/') ? ['<!-- agy-audit -->\na', '<!-- codex-audit-done -->'] : ['<!-- codex-audit-part -->\nb'];
    return Response.json(bodies.map((body) => ({ body, user: { login: 'me' } })));
  };
  const got = await running(env, [{ number: 1, open: true }, { number: 2, open: true }, { number: 3, open: false }]).finally(() => (globalThis.fetch = real));
  assert.deepEqual(got.map((a) => a.number), [2]);
  assert.deepEqual(closed, ['1']);
});
