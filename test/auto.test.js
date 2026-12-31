import test from 'node:test';
import assert from 'node:assert/strict';
import { holdReason, autoMerge, autoOn, setAuto, batch } from '../src/auto.js';

const file = (filename, patch = '@@\n+<div className="gap-2" />') => ({ filename, patch });

test('money, database, permission and unreadable changes are held', () => {
  assert.equal(holdReason([file('src/components/date-pill.tsx')]), '');
  assert.ok(holdReason([file('supabase/migrations/1.sql')]));
  assert.ok(holdReason([file('src/lib/employee-wallet.ts')]));
  assert.ok(holdReason([file('.github/workflows/audit-checks.yml')]));
  assert.ok(holdReason([file('src/a.tsx', '@@\n-const total = a + b;')]));
  assert.ok(holdReason([file('src/a.tsx', '@@\n+await db.from("x")')]));
  assert.ok(holdReason([{ filename: 'public/logo.png' }]));
  assert.ok(holdReason([file('src/ui.tsx')], 2));
  assert.ok(holdReason([]));
  assert.ok(holdReason([{ ...file('src/b.tsx'), previous_filename: 'src/lib/rba/a.ts' }]));
});

test('short money words count only where a word starts', () => {
  const line = (text) => holdReason([file('src/a.tsx', `@@\n+${text}`)]);
  for (const text of ['private x', 'syntax', 'avatar', 'headerBar', 'dataX', 'author', 'residue']) assert.equal(line(text), '', text);
  for (const text of ['vat', 'totalVat', 'vat_rate', 'TAX_RATE', 'getVATRate', 'isRba', 'RBAC', 'overdue', 'dueDate', 'oauth', 'authorize']) assert.ok(line(text), text);
  assert.equal(holdReason([file('src/swipe.tsx')]), '');
  assert.ok(holdReason([file('src/lib/vatReturn.ts')]));
});

test('merges only when switched on, passing and not held', async () => {
  const real = globalThis.fetch;
  const kv = {};
  const env = { TARGET_REPO: 'me/r', NEWS: { get: async (k) => kv[k] ?? null, put: async () => {} } };
  const pr = { number: 7, title: 't', changed_files: 1, draft: false, state: 'open', base: { ref: 'main', repo: { default_branch: 'main' } }, user: { login: 'me' }, head: { sha: 'abc', repo: { full_name: 'me/r' } } };
  let on, patch, codexOpen, codex, agy, tests, name, merged, base;
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname.replace('/repos/me/r', '');
    if (init.method === 'PUT') { merged++; return Response.json({}); }
    if (path === '/issues') return Response.json([{ number: 1, title: '[setting] auto-merge', state: on ? 'open' : 'closed', user: { login: 'me' } }]);
    if (path === '/search/issues') return Response.json({ items: [{ number: 7, repository_url: 'https://api.github.com/repos/me/r' }] });
    if (path === '/pulls/7') return Response.json({ ...pr, base: { ...pr.base, ref: base } });
    if (path === '/pulls/7/files') return Response.json([file(name, patch)]);
    if (path === '/actions/runs') return Response.json({ total_count: 1, workflow_runs: [{ status: 'completed', conclusion: tests }] });
    if (path === '/issues/7/comments') {
      const state = { code_review: { commit_sha: 'abc', status: codex, has_unresolved_findings: codexOpen } };
      return Response.json([
        { user: { login: 'chatgpt-codex-connector[bot]' }, updated_at: '2026-01-01T00:00:00Z', body: `<!-- codex-review-state:v1 ${JSON.stringify(state)} -->` },
        ...(agy ? [{ user: { login: 'me' }, body: `<!-- agy-review:abc -->\nVERDICT: ${agy}` }] : []),
      ]);
    }
    return Response.json([]);
  };
  const run = async (o) => {
    ({ on, patch, codexOpen, codex, agy, tests, name, base } = { on: true, patch: '+gap', codexOpen: false, codex: 'completed', agy: 'PASS', tests: 'success', name: 'src/ui.tsx', base: 'main', ...o });
    kv['merge-rule:me/r'] = o.rule;
    kv['auto-sensitive:me/r'] = o.sensitive;
    merged = 0;
    await autoMerge(env);
    return merged;
  };
  try {
    assert.equal(await run({}), 1);
    assert.equal(await run({ on: false }), 0);
    assert.equal(await run({ codexOpen: true }), 0);
    assert.equal(await run({ patch: '+const price = 1' }), 0);
    assert.equal(await run({ base: 'release' }), 0);
    // The rule of the project counts, but a problem found by any AI, or a failed test, stops it.
    assert.equal(await run({ codex: 'failed' }), 0);
    assert.equal(await run({ rule: 'one', codex: 'failed' }), 1);
    assert.equal(await run({ rule: 'one', codex: 'running', agy: '' }), 0);
    assert.equal(await run({ rule: 'one', codexOpen: true }), 0);
    assert.equal(await run({ rule: 'one', agy: 'FAIL' }), 0);
    assert.equal(await run({ rule: 'one', tests: 'failure' }), 0);
    assert.equal(await run({ rule: 'code', codex: 'running', agy: '' }), 1);
    assert.equal(await run({ rule: 'code', agy: 'FAIL' }), 0);
    // Sensitive changes need the switch and a real pass from both, whatever the rule says. A mockup always waits.
    const money = { patch: '+const price = 1', sensitive: 'on' };
    assert.equal(await run({ ...money, sensitive: 'off' }), 0);
    assert.equal(await run(money), 1);
    assert.equal(await run({ ...money, agy: '' }), 0);
    assert.equal(await run({ ...money, rule: 'one', codex: 'failed' }), 0);
    assert.equal(await run({ ...money, rule: 'code', agy: '' }), 0);
    assert.equal(await run({ sensitive: 'on', name: 'public/mockups/a.html' }), 0);
    // So does a file without a patch, also one with a sensitive name.
    assert.equal(await run({ sensitive: 'on', patch: null, name: 'public/payload.wasm' }), 0);
    assert.equal(await run({ sensitive: 'on', patch: null, name: 'supabase/migrations/1.sql' }), 0);
    // With "rule" they follow the rule of the project like any other change, but a found problem and unreadable files still stop.
    const free = { ...money, sensitive: 'rule' };
    // Codex passed long ago here, so the missing Agy review is skipped.
    assert.equal(await run({ ...free, agy: '' }), 1);
    assert.equal(await run({ ...free, codex: 'failed' }), 0);
    assert.equal(await run({ ...free, rule: 'one', codex: 'failed' }), 1);
    assert.equal(await run({ ...free, rule: 'code', codex: 'running', agy: '' }), 1);
    assert.equal(await run({ ...free, rule: 'one', agy: 'FAIL' }), 0);
    assert.equal(await run({ ...free, rule: 'code', tests: 'failure' }), 0);
    assert.equal(await run({ ...free, rule: 'code', name: 'public/mockups/a.html' }), 0);
    assert.equal(await run({ ...free, rule: 'code', patch: null, name: 'public/payload.wasm' }), 0);
    on = true;
    assert.equal(await autoOn(env), true);
  } finally {
    globalThis.fetch = real;
  }
});

test('every open pull request gets a turn', () => {
  const list = [...Array(19).keys()];
  const seen = [0, 1, 2].flatMap((run) => batch(list, run * 120000));
  assert.deepEqual(seen, list);
  assert.deepEqual(batch([], 0), []);
});

test('turning off closes every switch issue', async () => {
  const real = globalThis.fetch;
  const closed = [];
  const issue = (number) => ({ number, title: '[setting] auto-merge', state: 'open', user: { login: 'me' } });
  globalThis.fetch = async (url, init = {}) => {
    if (init.method === 'PATCH') { closed.push(new URL(url).pathname.split('/').pop()); return Response.json({}); }
    return Response.json([issue(2), issue(1)]);
  };
  try {
    await setAuto({ TARGET_REPO: 'me/two' }, false);
    assert.deepEqual(closed, ['2', '1']);
  } finally {
    globalThis.fetch = real;
  }
});
