import test from 'node:test';
import assert from 'node:assert/strict';
import { compose, targets, modeOf, taskState } from '../src/tasks.js';
import { holdReason } from '../src/auto.js';
import { toMessage } from '../src/chat.js';

test('the Mode button picks the AI and the work, and a typed name comes first', () => {
  assert.equal(compose('fix it', 'code', 'claude'), 'fix it');
  assert.deepEqual(targets(compose('a plan', 'plan', 'agy')), ['agy']);
  assert.equal(modeOf(compose('a plan', 'plan', 'agy')), 'plan');
  assert.deepEqual(targets(compose('@codex look', 'audit', 'agy')), ['codex']);
  assert.equal(modeOf(compose('x', 'other', 'nobody')), undefined);
  assert.equal(modeOf(compose('build', 'code', 'codex')), 'code');
  assert.equal(modeOf(compose('@codex check', 'code', 'claude')), undefined);
  assert.deepEqual(targets(compose('ideas', 'plan', ['agy', 'claude', 'codex'])), ['claude', 'codex', 'agy']);
  assert.deepEqual(targets(compose('check', 'audit', ['codex', 'agy'])), ['codex', 'agy']);
  assert.deepEqual(targets(compose('build', 'code', ['codex', 'agy'])), ['codex']);
  assert.equal(compose('ideas', 'plan', ['claude']), 'ideas\n<!-- studio-mode:plan -->');
  const issue = { body: compose('draw', 'mockup', 'codex'), created_at: '2026-01-01T00:00:00Z' };
  const state = taskState(issue, [], 'me');
  assert.deepEqual(state.waiting, ['codex']);
  assert.equal(state.messages[0].mode, 'mockup');
  assert.ok(!state.messages[0].text.includes('studio-mode'));
});

test('what the PC writes after a failed test shows in Bangla', () => {
  const at = '2026-01-01T00:00:00Z';
  const comments = [
    { id: 5, user: { login: 'me' }, created_at: at, body: '<!-- studio-msg -->\n<!-- studio-autofix:abc -->\nThe automatic tests failed.' },
    { id: 6, user: { login: 'me' }, created_at: at, body: '<!-- task-part -->\n<!-- studio-autofix-stop -->\nStill failing.' },
  ];
  const { messages, waiting } = taskState({ body: 'x', created_at: at }, comments, 'me');
  assert.match(messages[1].text, /টেস্ট ফেল করেছে/);
  assert.match(messages[2].text, /দুবার চেষ্টার পরও/);
  assert.deepEqual(waiting, ['claude']);
});

test('a mockup waits for the owner, and a Claude review shows as Claude', () => {
  assert.match(holdReason([{ filename: 'public/mockups/a.html', patch: '+x' }]), /মকআপ/);
  assert.match(holdReason([{ filename: 'src/x.js', patch: '+x' }, { filename: 'public/mockups/a.html', patch: '+x' }]), /মকআপ/);
  const c = (body) => toMessage({ body, user: { login: 'me' }, created_at: '2026-01-01T00:00:00Z' }, 'me').who;
  assert.equal(c('<!-- agy-review:1 -->\n### Claude Review\nVERDICT: PASS'), 'claude');
  assert.equal(c('<!-- agy-review:1 -->\n### Agy Review\nVERDICT: PASS'), 'agy');
});
