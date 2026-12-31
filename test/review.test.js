import test from 'node:test';
import assert from 'node:assert/strict';
import { agyOrSkip, agyReview, callClaude, canMerge, codexReview, ghAll, testStatus, verdict } from '../src/github.js';
import { mergeRule, setMergeRule } from '../src/auto.js';
import { login, loggedIn } from '../src/auth.js';

const SHA = 'abc';
const agy = (user, last, sha = SHA) => ({ user: { login: user }, body: `<!-- agy-review:${sha} -->\ntext\n${last}` });
const codex = (state) => ({
  user: { login: 'chatgpt-codex-connector[bot]' },
  body: `<!-- codex-review-state:v1 ${JSON.stringify({ code_review: state })} -->`,
});

test('agy verdict comes only from the owner and the current commit', () => {
  assert.equal(agyReview([agy('me', 'VERDICT: PASS')], SHA, 'me').status, 'pass');
  assert.equal(agyReview([agy('me', 'VERDICT: FAIL')], SHA, 'me').status, 'fail');
  assert.equal(agyReview([agy('other', 'VERDICT: PASS')], SHA, 'me').status, 'waiting');
  assert.equal(agyReview([agy('me', 'VERDICT: PASS', 'old')], SHA, 'me').status, 'waiting');
});

test('codex state', () => {
  const s = (o) => codexReview([codex({ commit_sha: SHA, status: 'completed', ...o })], [], SHA).status;
  assert.equal(s({ has_unresolved_findings: false }), 'pass');
  assert.equal(s({ has_unresolved_findings: true }), 'fail');
  assert.equal(s({ status: 'failed' }), 'error');
  assert.equal(s({ commit_sha: 'old' }), 'waiting');
});

test('overall verdict needs every check to pass', () => {
  assert.equal(testStatus([{ status: 'completed', conclusion: 'failure' }]), 'fail');
  assert.equal(testStatus([{ status: 'queued' }]), 'waiting');
  assert.equal(testStatus([]), 'waiting');
  assert.equal(testStatus([{ status: 'completed', conclusion: 'success' }], 2), 'waiting');
  assert.equal(verdict('pass', 'pass', 'pass'), 'pass');
  assert.equal(verdict('pass', 'waiting', 'pass'), 'waiting');
  assert.equal(verdict('pass', 'fail', 'waiting'), 'fail');
});

test('the merge rule can leave out reviews, but never the tests', () => {
  const can = (rule, codex, agy, tests, more) =>
    canMerge({ state: 'open', codex: { status: codex }, agy: { status: agy }, tests, verdict: verdict(codex, agy, tests), ...more }, rule);
  assert.equal(can('all', 'pass', 'pass', 'pass'), true);
  assert.equal(can('all', 'pass', 'waiting', 'pass'), false);
  assert.equal(can('one', 'waiting', 'pass', 'pass'), true);
  assert.equal(can('one', 'waiting', 'waiting', 'pass'), false);
  assert.equal(can('code', 'waiting', 'waiting', 'pass'), true);
  for (const tests of ['waiting', 'fail']) assert.equal(can('code', 'pass', 'pass', tests), false);
  for (const more of [{ draft: true }, { mockupOnly: true }, { conflict: true }, { state: 'closed' }]) assert.equal(can('code', 'pass', 'pass', 'pass', more), false);
});

test('each project keeps its own merge rule, and every review is the default', async () => {
  const data = {};
  const NEWS = { get: async (k) => data[k] ?? null, put: async (k, v) => { data[k] = v; } };
  const a = { TARGET_REPO: 'me/a', NEWS };
  assert.equal(await mergeRule(a), 'all');
  assert.equal(await setMergeRule(a, 'code'), true);
  assert.equal(await setMergeRule(a, 'none'), false);
  assert.equal(await mergeRule(a), 'code');
  assert.equal(await mergeRule({ TARGET_REPO: 'me/b', NEWS }), 'all');
  assert.equal(await mergeRule({ TARGET_REPO: 'me/a' }), 'all');
});

test('login and session',async () => {
  const env = { APP_PASSWORD: 'a-long-password-1', GITHUB_TOKEN: 't' };
  assert.equal(await login(env, 'wrong'), null);
  assert.equal(await login({ ...env, APP_PASSWORD: 'short' }, 'short'), null);
  const cookie = (await login(env, env.APP_PASSWORD)).split(';')[0];
  const req = (c) => new Request('https://x/', { headers: { cookie: c } });
  assert.equal(await loggedIn(env, req(cookie)), true);
  assert.equal(await loggedIn(env, req(cookie.slice(0, -1) + (cookie.endsWith('0') ? '1' : '0'))), false);
});

test('reads every page of comments', async () => {
  const real = globalThis.fetch;
  const pages = [Array(100).fill(1), [2]];
  globalThis.fetch = async () => Response.json(pages.shift());
  const all = await ghAll({ TARGET_REPO: 'o/r' }, '/x').finally(() => (globalThis.fetch = real));
  assert.equal(all.length, 101);
});

test('only a missing agy review is skipped, 15 minutes after codex passed', () => {
  const at = '2026-01-01T00:00:00Z';
  const after = (min) => Date.parse(at) + min * 60000;
  const got = (agy, codex, min) => agyOrSkip({ status: agy }, { status: codex, at }, after(min)).status;
  assert.equal(got('waiting', 'pass', 14), 'waiting');
  assert.equal(got('waiting', 'pass', 15), 'skipped');
  assert.equal(got('fail', 'pass', 60), 'fail');
  assert.equal(got('waiting', 'fail', 60), 'waiting');
  assert.equal(verdict('pass', 'skipped', 'pass'), 'pass');
  assert.equal(verdict('pass', 'skipped', 'fail'), 'fail');
});

test('claude is called once per commit and never merges', async () => {
  const real = globalThis.fetch;
  const comments = [];
  globalThis.fetch = async (url, init = {}) => {
    if (init.method !== 'POST') return Response.json(comments);
    comments.push({ user: { login: 'me' }, body: JSON.parse(init.body).body });
    return Response.json({});
  };
  const env = { TARGET_REPO: 'me/r' };
  try {
    assert.equal(await callClaude(env, 1, SHA), true);
    assert.equal(await callClaude(env, 1, SHA), false);
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(comments.length, 1);
  assert.match(comments[0].body, /Do not merge/);
  assert.doesNotMatch(comments[0].body, /@codex/);
});
