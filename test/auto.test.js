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

test('merges only when switched on, passing and not held', async () => {
  const real = globalThis.fetch;
  const env = { TARGET_REPO: 'me/r' };
  const pr = { number: 7, title: 't', changed_files: 1, draft: false, state: 'open', base: { ref: 'main', repo: { default_branch: 'main' } }, user: { login: 'me' }, head: { sha: 'abc', repo: { full_name: 'me/r' } } };
  let on, patch, codexOpen, merged, base;
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname.replace('/repos/me/r', '');
    if (init.method === 'PUT') { merged++; return Response.json({}); }
    if (path === '/issues') return Response.json([{ number: 1, title: '[setting] auto-merge', state: on ? 'open' : 'closed', user: { login: 'me' } }]);
    if (path === '/search/issues') return Response.json({ items: [{ number: 7, repository_url: 'https://api.github.com/repos/me/r' }] });
    if (path === '/pulls/7') return Response.json({ ...pr, base: { ...pr.base, ref: base } });
    if (path === '/pulls/7/files') return Response.json([file('src/ui.tsx', patch)]);
    if (path === '/actions/runs') return Response.json({ total_count: 1, workflow_runs: [{ status: 'completed', conclusion: 'success' }] });
    if (path === '/issues/7/comments') {
      const state = { code_review: { commit_sha: 'abc', status: 'completed', has_unresolved_findings: codexOpen } };
      return Response.json([
        { user: { login: 'chatgpt-codex-connector[bot]' }, body: `<!-- codex-review-state:v1 ${JSON.stringify(state)} -->` },
        { user: { login: 'me' }, body: '<!-- agy-review:abc -->\nVERDICT: PASS' },
      ]);
    }
    return Response.json([]);
  };
  const run = async (o) => {
    ({ on, patch, codexOpen, base } = { on: true, patch: '+gap', codexOpen: false, base: 'main', ...o });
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
