import { onlyMockups } from '../src/github.js';
import { markMerged, mergedBy, mergedIn } from '../src/auto.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { taskState, taskOfBranch } from '../src/tasks.js';
import { readBeat } from '../src/status.js';
import { previewLink, mockupLinks, mockupPage, revert } from '../src/release.js';
import { allowed, publicKey, subscribe, token, unsubscribe } from '../src/push.js';
import { checkNews } from '../src/news.js';

const at = '2026-01-01T00:00:00Z';
const c = (id, body, login = 'me') => ({ id, body, user: { login }, created_at: at });
const issue = { body: 'do it', created_at: at };

test('a task is working until the newest request is answered', () => {
  const state = (list) => taskState(issue, list, 'me').working;
  assert.equal(state([]), true);
  assert.equal(state([c(5, '<!-- task-done:0 -->')]), false);
  assert.equal(state([c(5, '<!-- task-done:0 -->'), c(6, '<!-- studio-msg -->\nmore')]), true);
  assert.equal(state([c(6, '<!-- studio-msg -->\nmore'), c(7, '<!-- task-failed:6 -->')]), false);
  assert.equal(state([c(5, '<!-- task-done:0 -->', 'stranger')]), true);
  assert.equal(taskOfBranch('claude/task-12'), 12);
  assert.equal(taskOfBranch('claude/other'), 0);
});

test('pc status and preview link', () => {
  const now = Date.parse(at);
  assert.deepEqual(readBeat(`${at} claude=1`, now + 60000), { online: true, claude: true, keyHash: '', data: false });
  assert.equal(readBeat(`${at} claude=1 key=${'a'.repeat(64)} data=1`, now).data, true);
  assert.equal(readBeat(`${at} claude=0`, now + 600000).online, false);
  assert.equal(readBeat('', now).online, false);
  const bot = (login) => [{ user: { login }, body: 'abcdef1 <a href="https://1-x.a.workers.dev">Preview</a>' }];
  assert.equal(previewLink(bot('cloudflare-workers-and-pages[bot]'), 'abcdef123'), 'https://1-x.a.workers.dev');
  assert.equal(previewLink(bot('stranger'), 'abcdef123'), '');
});

test('revert only undoes the latest merge', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ object: { sha: 'newer' } });
  const got = await revert({ TARGET_REPO: 'me/r' }, { base: { ref: 'main' }, merge_commit_sha: 'old' }).finally(() => (globalThis.fetch = real));
  assert.match(got, /শেষ মার্জ/);
});

const kv = (data = {}) => ({
  data,
  get: async (k, type) => (data[k] === undefined ? null : type === 'json' ? JSON.parse(data[k]) : data[k]),
  put: async (k, v) => { data[k] = v; },
});

test('push goes only to push services, signed with our key', async () => {
  assert.equal(allowed('https://fcm.googleapis.com/fcm/send/x'), true);
  assert.equal(allowed('https://evil.example/x'), false);
  assert.equal(allowed('http://fcm.googleapis.com/x'), false);
  const env = { NEWS: kv() };
  assert.equal((await publicKey(env)).length, 87);
  assert.equal((await token(env, 'https://fcm.googleapis.com/x')).split('.').length, 3);
});

test('the security policy lets the notification service worker load', async () => {
  const { readFile } = await import('node:fs/promises');
  const worker = await readFile(new URL('../src/worker.js', import.meta.url), 'utf8');
  assert.match(worker, /default-src 'self';.*worker-src 'self'/);
});

test('turning notifications off removes only that device', async () => {
  const env = { NEWS: kv() };
  const [a, b] = ['https://fcm.googleapis.com/a', 'https://fcm.googleapis.com/b'];
  await subscribe(env, a);
  await subscribe(env, b);
  await unsubscribe(env, a);
  assert.deepEqual(await env.NEWS.get('subs', 'json'), [b]);
});

test('news is pushed once, and not for what already existed', async () => {
  const real = globalThis.fetch;
  const issues = [{ number: 3, title: '[audit:money] টাকা', state: 'closed', comments: 2, user: { login: 'me' } }];
  let pushed = 0;
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).includes('fcm.googleapis.com')) { pushed++; return new Response(null, { status: 201 }); }
    if (String(url).includes('/comments')) return Response.json([]);
    const items = String(url).includes('is%3Apr') ? [] : issues.map((i) => ({ ...i, repository_url: 'https://api.github.com/repos/me/r' }));
    return Response.json({ items });
  };
  const env = { TARGET_REPO: 'me/r', NEWS: kv({ subs: '["https://fcm.googleapis.com/x"]' }) };
  try {
    assert.equal(await checkNews(env), 0);
    issues.push({ ...issues[0], number: 4 });
    assert.equal(await checkNews(env), 1);
    assert.equal(await checkNews(env), 0);
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(pushed, 1);
});

test('an unchanged read is served from the cache', async () => {
  const { gh } = await import('../src/github.js');
  const real = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push(init.headers['if-none-match']);
    return sent.length === 1 ? new Response('[1]', { headers: { etag: 'v1' } }) : new Response(null, { status: 304 });
  };
  try {
    const env = { TARGET_REPO: 'me/cache' };
    assert.equal(await (await gh(env, '/x')).text(), '[1]');
    assert.equal(await (await gh(env, '/x')).text(), '[1]');
    assert.deepEqual(sent, [undefined, 'v1']);
  } finally {
    globalThis.fetch = real;
  }
});

test('a screenshot is stored privately and only this PC can fetch it', async () => {
  const { validImage, imageMark, imageOf, isPc } = await import('../src/images.js');
  assert.equal(validImage('/9j/4AAQ'), true);
  assert.equal(validImage('iVBORw0KGgo='), false);
  assert.equal(validImage('/9j/' + 'A'.repeat(2_000_000)), false);
  const id = 'a'.repeat(32);
  assert.equal(imageOf(`text${imageMark(id)}`), id);
  assert.equal(taskState({ body: `do it${imageMark(id)}`, created_at: at }, [], 'me').messages[0].text, 'do it');
  const key = 'b'.repeat(64);
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const real = globalThis.fetch;
  globalThis.fetch = async () => Response.json([{ title: '[setting] pc-status', body: `${at} claude=1 key=${hash}`, user: { login: 'me' } }]);
  try {
    assert.equal(await isPc({ TARGET_REPO: 'me/pc' }, key), true);
    assert.equal(await isPc({ TARGET_REPO: 'me/pc' }, 'c'.repeat(64)), false);
  } finally {
    globalThis.fetch = real;
  }
});

test('a mockup opens directly', () => {
  const link = 'https://1-x.a.workers.dev';
  const mock = { filename: 'public/mockups/shop.html', status: 'added' };
  const one = [{ name: '', url: '/mockup?repo=me%2Fa&sha=abc&path=public%2Fmockups%2Fshop.html' }];
  const links = (files, preview = link) => mockupLinks(files, preview, 'me/a', 'abc');
  assert.deepEqual(links([mock]), { preview: '', mockups: one });
  assert.deepEqual(links([mock, { filename: 'src/a.tsx' }]), { preview: link, mockups: one });
  assert.deepEqual(links([{ filename: 'src/a.tsx' }]), { preview: link, mockups: [] });
  assert.deepEqual(links([{ filename: 'public/mockups/../x.html' }]), { preview: link, mockups: [] });
  assert.deepEqual(links([mock], ''), { preview: '', mockups: one });
  const many = [{ filename: 'public/mockups/a-codex.html' }, { filename: 'public/mockups/a-agy.html' }];
  assert.deepEqual(links(many).mockups.map((m) => m.name), ['Codex', 'Agy']);
  assert.equal(onlyMockups(many), true);
  assert.equal(onlyMockups([...many, { filename: 'src/a.js' }]), false);
  assert.equal(onlyMockups([{ filename: 'public/mockups/x.js' }]), false);
  assert.equal(onlyMockups([{ filename: 'public/mockups/a.html', previous_filename: 'src/a.html' }]), false);
  assert.equal(onlyMockups(many, 3), false);
});

test('a mockup is served sandboxed, and nothing else is served', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response('<p>hi</p>');
  try {
    const env = { TARGET_REPO: 'me/a' };
    const res = await mockupPage(env, 'a'.repeat(40), 'public/mockups/shop.html');
    assert.match(res.headers.get('content-security-policy'), /^sandbox allow-scripts allow-modals allow-forms;/);
    assert.doesNotMatch(res.headers.get('content-security-policy'), /allow-same-origin/);
    assert.equal(await res.text(), '<p>hi</p>');
    assert.equal(await mockupPage(env, 'a'.repeat(40), 'src/auth.js'), null);
    assert.equal(await mockupPage(env, 'main', 'public/mockups/shop.html'), null);
  } finally { globalThis.fetch = real; }
});

test('the studio remembers who merged', async () => {
  const saved = new Map();
  const env = { NEWS: {
    get: async (k) => saved.get(k)?.value ?? null,
    put: async (k, value, o) => saved.set(k, { value, ...o }),
    list: async ({ prefix }) => ({ keys: [...saved].filter(([k]) => k.startsWith(prefix)).map(([name, v]) => ({ name, metadata: v.metadata })) }),
  } };
  await Promise.all([markMerged(env, 'me/a', 1, 'you'), markMerged(env, 'me/a', 2, 'auto'), markMerged(env, 'me/b', 1, 'auto')]);
  assert.deepEqual(await mergedIn(env, 'me/a'), { 1: 'you', 2: 'auto' });
  assert.equal(await mergedBy(env, 'me/b', 1), 'auto');
  assert.equal(await mergedBy({}, 'me/a', 1), '');
  assert.deepEqual(await mergedIn({}, 'me/a'), {});
});
