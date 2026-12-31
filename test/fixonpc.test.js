import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixOnPc, handedChats, ownsBranch, taskState } from '../src/tasks.js';

test('a failed pull request of another session gets one chat on its own branch', async () => {
  const real = globalThis.fetch;
  const issues = [];
  const comments = [];
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname.replace('/repos/me/r', '');
    if (init.method === 'POST') {
      const sent = JSON.parse(init.body);
      if (path === '/issues') {
        issues.push({ ...sent, number: 7, state: 'open', user: { login: 'me' } });
        return Response.json({ number: 7 });
      }
      comments.push({ user: { login: 'me' }, body: sent.body });
      return Response.json({});
    }
    return Response.json(path === '/issues' ? issues : comments);
  };
  const env = { TARGET_REPO: 'me/r' };
  const pr = { number: 3, title: 'Export', head: { ref: 'claude/pdf', sha: 'abc' }, base: { ref: 'main', repo: { default_branch: 'main' } } };
  try {
    assert.equal(await fixOnPc(env, pr), 7);
    assert.equal(await fixOnPc(env, pr), 7);
    assert.deepEqual(await handedChats(env, 3), [7]);
    await assert.rejects(fixOnPc(env, { ...pr, head: { ref: 'main', sha: 'def' } }));
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(issues.length, 1);
  assert.equal(comments.length, 1);
  assert.equal(ownsBranch(issues[0], 'claude/pdf'), true);
  assert.equal(ownsBranch(issues[0], 'claude/other'), false);
  assert.deepEqual(taskState(issues[0], [], 'me').waiting, ['claude']);
});
