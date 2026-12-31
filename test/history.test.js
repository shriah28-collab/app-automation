import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { history, latestChats } from '../src/history.js';
import { taskState } from '../src/tasks.js';

const at = '2026-01-01T00:00:00Z';
const pr = (number, ref, merged_at, state = 'closed', login = 'me') => ({ number, title: `PR ${number}`, head: { ref }, merged_at, state, user: { login }, updated_at: at, closed_at: at });

test('history tells whether each task went live', () => {
  const issues = [1, 2, 3].map((n) => ({ number: n, title: `[task] t${n}`, state: 'open', updated_at: at }));
  const rows = history(issues, [pr(10, 'claude/task-1', at), pr(11, 'claude/task-2', null, 'open'), pr(12, 'x', null), pr(13, 'y', at, 'closed', 'stranger')], 'me');
  assert.deepEqual(rows.map((r) => [r.id, r.state]).sort((a, b) => a[0] - b[0]), [[1, 'live'], [2, 'merge'], [3, 'chat'], [12, 'cancelled']]);
});

test('Home gets the newest open chats of every project, the last used project first', async (t) => {
  let asked;
  const issue = (repo, number, day, title = `[task] t${number}`) => ({ number, title, updated_at: `2026-01-0${day}T00:00:00Z`, repository_url: `https://api.github.com/repos/me/${repo}` });
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked = new URL(url).searchParams.get('q');
    return Response.json({ items: [issue('main', 9, 9, '[setting] pc-status'), issue('b', 1, 5), issue('main', 2, 4), issue('b', 3, 3), issue('b', 4, 2)] });
  });
  const got = await latestChats({ TARGET_REPO: 'me/main' }, 2);
  assert.equal(asked, 'user:me author:me is:issue is:open');
  assert.deepEqual(got.map((p) => [p.repo, p.name, p.chats.map((c) => c.id)]), [['me/b', 'b', [1, 3]], ['', 'main', [2]]]);
});

test('a chat of another project opens in that project', () => {
  const page = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const [code] = page.match(/function openIn\([\s\S]*?\n\}/);
  const did = [];
  new Function('did', `let tab; const finds = {}, setRepo = (r) => did.push(r), nameProject = (n) => did.push(n), openChat = (type, id) => did.push(tab, type, id); ${code}; openIn({ repo: 'me/b', name: 'b' }, 7);`)(did);
  assert.deepEqual(did, ['me/b', 'b', 'open', 'task', 7]);
});

test('a stopped request is no longer working, and only for that AI', () => {
  const c = (id, body) => ({ id, body, user: { login: 'me' }, created_at: at });
  const issue = { body: '@codex audit @claude fix', created_at: at };
  const state = taskState(issue, [c(5, '<!-- task-stopped:0 -->')], 'me');
  assert.deepEqual(state.waiting, ['codex']);
  assert.equal(state.messages.at(-1).text, 'থামানো হয়েছে।');
  assert.equal(taskState(issue, [c(5, '<!-- task-stopped:0 -->'), c(6, '<!-- codex-chat-stopped:0 -->')], 'me').working, false);
});
