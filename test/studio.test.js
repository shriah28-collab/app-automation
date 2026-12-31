import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { login, loggedIn, logoutAll, takeTry, clearTries } from '../src/auth.js';
import { readBeat, jobTag, stage } from '../src/status.js';
import { autoFor, setProject } from '../src/auto.js';
import { forRepo, giveGrant, readGrant } from '../src/data.js';
import { needsData, taskState } from '../src/tasks.js';
import { readAreas, saveAreas } from '../src/audit.js';
import { checkNews, saveOff } from '../src/news.js';
import { searchTasks } from '../src/history.js';
import { changedFiles } from '../src/github.js';
import { Live, readLive, saveLive } from '../src/live.js';

const at = '2026-01-01T00:00:00Z';
const kv = (data = {}) => ({
  data,
  get: async (k, type) => (data[k] === undefined ? null : type === 'json' ? JSON.parse(data[k]) : data[k]),
  put: async (k, v) => { data[k] = v; },
  delete: async (k) => { delete data[k]; },
});

test('the page script and the PC script have no syntax error', () => {
  const page = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  for (const [, code] of page.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(code);
  // Questions and messages use the app's own sheet and toast, not the browser's boxes.
  assert.doesNotMatch(page, /\b(confirm|alert)\(/);
  new Function(readFileSync(new URL('../src/sw.txt', import.meta.url), 'utf8'));
  const file = fileURLToPath(new URL('../agent/agy-review.ps1', import.meta.url));
  const check = `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${file}', [ref]$null, [ref]$e); if ($e) { $e | Out-String; exit 1 }`;
  const ran = spawnSync('pwsh', ['-NoProfile', '-Command', check], { encoding: 'utf8' });
  // Not every computer has PowerShell 7.
  if (!ran.error) assert.equal(ran.status, 0, ran.stdout);
});

test('a chat opened from the audit page is not read as an audit report', () => {
  const page = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const [code] = page.match(/function openChat\([\s\S]*?\n\}/);
  const open = new Function('tab', `let kind, current; const settle = () => {}, load = () => {}; ${code}; openChat('task', 7); return [tab, kind, current];`);
  assert.deepEqual(open('audit'), ['open', 'task', 7]);
  assert.deepEqual(open('closed'), ['closed', 'task', 7]);
});

test('review results and merges stand after the message they followed', () => {
  const page = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const [code] = page.match(/function placed\([\s\S]*?\n\}/);
  const placed = new Function(`${code}; return placed;`)();
  const day = (n) => `2026-01-0${n}T00:00:00Z`;
  const messages = [{ who: 'me', at: day(1) }, { who: 'agy', at: day(2), verdict: 'pass' }, { who: 'me', at: day(5) }];
  const got = placed(messages, [{ mark: 'pass', text: 'merged', at: day(4) }, false, { mark: 'pass', text: 'tests', at: day(3) }, { mark: 'fail', text: 'late', at: day(6) }]);
  assert.deepEqual(got.map((m) => m.text || (m.review ? `${m.review} ${m.mark}` : m.who)), ['me', 'agy', 'agy pass', 'tests', 'merged', 'me', 'late']);
});

test('five wrong passwords lock that address for a while', async () => {
  const env = { NEWS: kv() };
  const now = Date.parse(at);
  for (let i = 0; i < 5; i++) assert.equal(await takeTry(env, '1.1.1.1', now), 0);
  assert.equal(await takeTry(env, '1.1.1.1', now + 60000), 14);
  assert.equal(await takeTry(env, '2.2.2.2', now), 0);
  assert.equal(await takeTry(env, '1.1.1.1', now + 16 * 60000), 0);
  await clearTries(env, '1.1.1.1');
  assert.equal(env.NEWS.data['login:1.1.1.1'], undefined);
});

test('every address of one IPv6 /64 shares the same lock', async () => {
  const env = { NEWS: kv() };
  const now = Date.parse(at);
  for (const ip of ['2001:db8::1', '2001:db8::2', '2001:db8::a:3', '2001:db8:0:0:1:2:3:4', '2001:0db8::5']) assert.equal(await takeTry(env, ip, now), 0);
  assert.equal(await takeTry(env, '2001:db8::6', now), 15);
  assert.equal(await takeTry(env, '2001:db8:0:1::1', now), 0);
  assert.equal(await takeTry(env, '::1', now), 0);
  assert.deepEqual(Object.keys(env.NEWS.data), ['login:2001:db8:0:0', 'login:2001:db8:0:1', 'login:0:0:0:0']);
});

test('logging out everywhere ends the sessions made before it', async () => {
  const env = { APP_PASSWORD: 'a-long-password-1', GITHUB_TOKEN: 't', NEWS: kv() };
  const cookie = (await login(env, env.APP_PASSWORD)).split(';')[0];
  const request = new Request('https://x/', { headers: { cookie } });
  assert.equal(await loggedIn(env, request), true);
  await logoutAll(env, Date.now() - 60000);
  assert.equal(await loggedIn(env, request), true);
  await logoutAll(env, Date.now() + 1000);
  assert.equal(await loggedIn(env, request), false);
});

test('the PC tells which jobs run, without naming them', async () => {
  const now = Date.parse(at);
  const tag = await jobTag('me/App', 35, 'claude');
  assert.equal(tag, await jobTag('me/app', 35, 'claude'));
  const pc = readBeat(`${at} claude=1 key=${'a'.repeat(64)} data=1 jobs=1/4 run=${tag}`, now);
  assert.deepEqual(pc.jobs, { busy: 1, max: 4 });
  assert.equal(await stage(pc, 'me/app', 35, 'claude'), 'run');
  assert.equal(await stage(pc, 'me/app', 35, 'agy'), 'queue');
  assert.deepEqual(readBeat(`${at} claude=1 key=x data=1 jobs=0/4 run=`, now).run, []);
  assert.equal(await stage(readBeat(`${at} claude=1`, now), 'me/app', 35, 'agy'), '');
  assert.equal(await stage(readBeat('', now), 'me/app', 35, 'agy'), 'off');
});

test('one project can stay out of auto merge', async (t) => {
  const issue = (title, state) => ({ number: 1, title, state, user: { login: 'me' } });
  const sent = [];
  const asked = [];
  let off = 'open';
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    if (init.method) { sent.push([init.method, new URL(url).pathname]); return Response.json({}); }
    asked.push(new URL(url).searchParams.get('state'));
    return Response.json(String(url).includes('/me/main/') ? [issue('[setting] auto-merge', 'open')] : [issue('[setting] auto-merge-off', off)]);
  });
  const main = { TARGET_REPO: 'me/main' };
  const other = { TARGET_REPO: 'me/other' };
  assert.equal(await autoFor(main, main), true);
  assert.equal(await autoFor(main, other), false);
  off = 'closed';
  assert.equal(await autoFor(main, other), true);
  assert.ok(asked.every((state) => state === 'open'));
  await setProject(other, false);
  assert.deepEqual(sent, [['PATCH', '/repos/me/other/issues/1']]);
});

test('each project has its own database and permission', async () => {
  const env = { TARGET_REPO: 'me/main', STUDIO_DB_URL: 'main-db', STUDIO_DB_URLS: '{"me/b":"b-db"}', NEWS: kv() };
  assert.equal(forRepo(env, 'me/main').STUDIO_DB_URL, 'main-db');
  assert.equal(forRepo(env, 'me/b').STUDIO_DB_URL, 'b-db');
  assert.equal(forRepo(env, 'me/c').STUDIO_DB_URL, '');
  assert.equal(forRepo({ ...env, STUDIO_DB_URLS: 'broken' }, 'me/b').STUDIO_DB_URL, '');
  await giveGrant(forRepo(env, 'me/b'), 1, 9);
  assert.equal(await readGrant(env, 1), null);
  assert.equal((await readGrant(forRepo(env, 'me/b'), 1)).req, 9);
});

test('a request for data waits until the owner writes', () => {
  const c = (id, body) => ({ id, body, user: { login: 'me' }, created_at: at });
  const issue = { body: 'how many?', created_at: at };
  const list = [c(1, '<!-- task-part -->\n[[NEED-DATA]] count'), c(2, '<!-- task-done:0 -->')];
  assert.equal(needsData(taskState(issue, list, 'me').messages), true);
  assert.equal(needsData(taskState(issue, [...list, c(3, '<!-- studio-msg -->\nok')], 'me').messages), false);
});

test('an empty chat still has its first message', () => {
  for (const body of [null, '']) assert.equal(taskState({ body, created_at: at }, [], 'me').messages.at(-1).who, 'me');
});

test('audit parts are kept per project', async () => {
  const env = { TARGET_REPO: 'me/a', NEWS: kv() };
  assert.ok((await readAreas(env, true)).length > (await readAreas(env, false)).length);
  await saveAreas(env, [' লগইন ', '']);
  assert.deepEqual(await readAreas(env, true), ['লগইন']);
  await saveAreas(env, []);
  assert.ok((await readAreas(env, true)).length > 1);
  assert.equal(await saveAreas(env, 'x'), false);
});

test('news opens its own chat, and a kind that is off is not sent', async (t) => {
  const issues = [];
  let pushed = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).includes('fcm.googleapis.com')) { pushed++; return new Response(null, { status: 201 }); }
    if (String(url).includes('/comments')) return Response.json([{ id: 1, body: '<!-- task-done:0 -->\nok', user: { login: 'me' }, created_at: at }]);
    return Response.json({ items: String(url).includes('is%3Apr') ? [] : issues });
  });
  const task = (number) => ({ number, title: '[task] x', state: 'open', comments: 1, body: 'x', created_at: at, user: { login: 'me' }, repository_url: 'https://api.github.com/repos/me/b' });
  const env = { TARGET_REPO: 'me/news', NEWS: kv({ subs: '["https://fcm.googleapis.com/x"]', seen: '[]' }) };
  issues.push(task(5));
  assert.equal(await checkNews(env), 1);
  assert.equal((await env.NEWS.get('news', 'json')).items[0].url, '/?open=task-5&repo=me%2Fb');
  assert.deepEqual(await saveOff(env, ['answer', 'other']), ['answer']);
  issues.push(task(6));
  assert.equal(await checkNews(env), 0);
  await saveOff(env, []);
  assert.equal(await checkNews(env), 0);
  assert.equal(pushed, 1);
});

test('a PC that is off is told once while work waits, and so is a broken merge', async (t) => {
  const now = Date.parse(at);
  let beat = at;
  let conclusion = 'success';
  const item = (number, title, more) => ({ number, title, state: 'open', comments: 0, body: 'x', created_at: at, user: { login: 'me' }, repository_url: 'https://api.github.com/repos/me/off', ...more });
  t.mock.method(globalThis, 'fetch', async (url) => {
    const { pathname, searchParams, hostname } = new URL(url);
    if (hostname === 'fcm.googleapis.com') return new Response(null, { status: 201 });
    if (pathname.endsWith('/actions/runs')) return Response.json({ workflow_runs: [{ status: 'completed', conclusion }] });
    // This token may not read the checks.
    if (pathname.endsWith('/check-runs')) return Response.json({ message: 'no' }, { status: 403 });
    if (pathname.endsWith('/pulls/9')) return Response.json({ number: 9, title: 'x', merge_commit_sha: 'abc', head: { ref: 'claude/task-5' } });
    const q = searchParams.get('q');
    if (q.includes('is:merged')) return Response.json({ items: [item(9, 'x', { pull_request: { merged_at: at } })] });
    return Response.json({ items: q.includes('is:pr') ? [] : [item(1, '[setting] pc-status', { body: `${beat} claude=1` }), item(5, '[task] x')] });
  });
  const env = { TARGET_REPO: 'me/off', NEWS: kv({ subs: '["https://fcm.googleapis.com/x"]', seen: '[]' }) };
  assert.equal(await checkNews(env, now + 9 * 60000), 0);
  assert.equal(await checkNews(env, now + 11 * 60000), 1);
  assert.match((await env.NEWS.get('news', 'json')).text, /PC বন্ধ/);
  assert.equal(await checkNews(env, now + 13 * 60000), 0);
  beat = '2026-01-01T00:14:00Z';
  conclusion = 'failure';
  assert.equal(await checkNews(env, now + 15 * 60000), 1);
  assert.match((await env.NEWS.get('news', 'json')).text, /Merge-এর পর/);
});

test('news stays within 50 requests with long chats, and a stop of the owner is no news', async (t) => {
  let sent = 0;
  let pushed = 0;
  let last = '<!-- task-done:0 -->\nok';
  const item = (number, title, more) => ({ number, title, state: 'open', comments: 250, body: 'x', created_at: at, user: { login: 'me' }, repository_url: 'https://api.github.com/repos/me/long', ...more });
  let chats = [1, 2, 3, 4, 5, 6].map((n) => item(n, '[task] x'));
  t.mock.method(globalThis, 'fetch', async (url) => {
    sent++;
    const { pathname, searchParams, hostname } = new URL(url);
    if (hostname === 'fcm.googleapis.com') { pushed++; return new Response(null, { status: 201 }); }
    const q = searchParams.get('q');
    if (q) return Response.json({ items: q.includes('is:merged') ? [] : q.includes('is:pr') ? [21, 22, 23, 24, 25].map((n) => item(n, 'x')) : chats });
    if (pathname.endsWith('/actions/runs')) return Response.json({ workflow_runs: [], total_count: 0 });
    if (/\/pulls\/\d+$/.test(pathname)) return Response.json({ number: 21, title: 'x', state: 'open', user: { login: 'me' }, base: { ref: 'main' }, head: { sha: 'abc', ref: 'x', repo: { full_name: 'me/long' } } });
    // Every list has three pages.
    const page = Number(searchParams.get('page'));
    return Response.json(Array.from({ length: page < 3 ? 100 : 50 }, (_, i) => ({ id: page * 100 + i, body: page === 3 && i === 49 ? last : 'x', filename: 'a.js', user: { login: 'me' }, created_at: at })));
  });
  const subs = JSON.stringify(Array.from({ length: 10 }, (_, i) => `https://fcm.googleapis.com/${i}`));
  const fresh = () => ({ TARGET_REPO: 'me/long', NEWS: kv({ subs, seen: '[]' }) });
  assert.ok(await checkNews(fresh()) > 0);
  assert.equal(pushed, 10);
  assert.ok(sent <= 50, `${sent} requests`);
  chats = chats.slice(0, 1);
  last = '<!-- task-stopped:0 -->';
  assert.equal(await checkNews(fresh()), 0);
});

test('searching every project cannot change the search itself', async (t) => {
  let asked;
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked = new URL(url).searchParams.get('q');
    return Response.json({ items: [{ number: 2, title: '[task] a', state: 'closed', updated_at: at, repository_url: 'https://api.github.com/repos/me/b' }, { number: 3, title: 'other', repository_url: 'https://api.github.com/repos/me/b' }] });
  });
  const env = { TARGET_REPO: 'me/main' };
  assert.deepEqual(await searchTasks(env, 'a" user:you'), [{ id: 2, title: 'a', at, open: false, repo: 'me/b', name: 'b' }]);
  assert.equal(asked, 'user:me author:me is:issue in:title "a  user you"');
  assert.deepEqual(await searchTasks(env, ' '), []);
});

test('the changed files are summed up, and a long one is cut', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json([
    { filename: 'a.js', status: 'modified', additions: 2, deletions: 1, patch: 'x'.repeat(20000) },
    { filename: 'b.png', status: 'added', additions: 0, deletions: 0 },
  ]));
  const got = await changedFiles({ TARGET_REPO: 'me/files' }, 1);
  assert.deepEqual([got.count, got.add, got.del], [2, 2, 1]);
  assert.deepEqual(got.files.map((f) => [f.patch.length, f.cut]), [[15000, true], [0, false]]);
});

test('a text that is being written is kept per chat, and an old one is left out', async (t) => {
  const rooms = {};
  const env = { LIVE: { idFromName: (name) => name, get: (id) => { rooms[id] ??= new Live(); return { fetch: (url, init) => rooms[id].fetch(new Request(url, init)) }; } } };
  assert.equal(await saveLive(env, 'me/App', 5, { who: 'claude', req: 9, text: 'আমি দেখছি' }), true);
  assert.deepEqual(await readLive(env, 'me/app', '5'), { claude: { req: 9, text: 'আমি দেখছি' } });
  assert.deepEqual(await readLive(env, 'me/app', 6), {});
  assert.equal(await saveLive(env, 'me/app', 5, { who: 'me', req: 9, text: 'x' }), false);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 60000);
  assert.deepEqual(await readLive(env, 'me/app', 5), {});
  assert.deepEqual(await readLive({}, 'me/app', 5), {});
});

test('the PC sends a text that stands still again before it expires, but not an empty one', () => {
  const script = readFileSync(new URL('../agent/agy-review.ps1', import.meta.url), 'utf8');
  const [code] = script.match(/\$script:liveText = ''[\s\S]*?\n\}/);
  const run = `$utf8 = [Text.Encoding]::UTF8; $script:sent = 0
function Invoke-WebRequest { $script:sent++ }
${code}
$counts = foreach ($text in 'a', 'a', 'late', 'a', '', 'late', '') {
  if ($text -eq 'late') { $script:liveAt = (Get-Date).AddSeconds(-11); continue }
  Send-Live 5 'claude' 9 $text
  $script:sent
}
$counts -join ','`;
  const ran = spawnSync('pwsh', ['-NoProfile', '-Command', run], { encoding: 'utf8' });
  // Not every computer has PowerShell 7.
  if (!ran.error) assert.equal(ran.stdout.trim(), '1,1,2,3,3', ran.stderr);
});

test('the PC tries the unfinished text again a minute after five failures', () => {
  const script = readFileSync(new URL('../agent/agy-review.ps1', import.meta.url), 'utf8');
  const [code] = script.match(/\$script:liveText = ''[\s\S]*?\n\}/);
  const run = `$utf8 = [Text.Encoding]::UTF8; $script:tries = 0
function Invoke-WebRequest { $script:tries++; if ($script:tries -le 5) { throw 'offline' } }
${code}
foreach ($i in 1..8) { Send-Live 5 'claude' 9 "text $i" }
$before = $script:tries
$script:liveAt = (Get-Date).AddSeconds(-61)
Send-Live 5 'claude' 9 'text 9'
Send-Live 5 'claude' 9 'text 10'
"$before,$($script:tries),$($script:liveFails)"`;
  const ran = spawnSync('pwsh', ['-NoProfile', '-Command', run], { encoding: 'utf8' });
  // Not every computer has PowerShell 7.
  if (!ran.error) assert.equal(ran.stdout.trim(), '5,7,0', ran.stderr);
});

test('a chat that was closed loses its message box, and a failed refresh keeps the chat', async () => {
  const page = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const [code] = page.match(/function room\([\s\S]*?\n\}/);
  const writer = {};
  const drawn = [];
  const node = () => ({ isConnected: true, append() {}, replaceChildren() {} });
  let answer = async () => ({ open: false });
  const redraw = new Function('el', 'composer', 'given', `let redraw, shots; const seq = 1, document = { body: { append() {} } };
const show = () => {}, toBottom = () => {}, live = () => {}, atBottom = () => false, placed = () => [], marksOf = () => [], actionBar = () => null;
${code}; room(given); return redraw;`)(node, () => writer, {
    data: { open: true }, fetcher: () => answer(), messages: () => [], extraRows: () => [], merges: () => [], pr: () => null,
    placeholder: (d) => (d.open ? 'write' : ''), bar: (d) => { drawn.push(d.open); return []; },
  });
  assert.equal(writer.hidden, false);
  answer = async () => { throw new Error('offline'); };
  await redraw();
  assert.equal(writer.hidden, false);
  answer = async () => ({ open: false });
  await redraw();
  assert.equal(writer.hidden, true);
  assert.deepEqual(drawn, [true, true, false]);
});

test('a button in a chat reads that chat again instead of opening the app anew', async () => {
  const page = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const [code] = page.match(/async function reload\([\s\S]*?\n\}/);
  const run = async (redraw) => {
    const did = [];
    await new Function('redraw', 'load', `${code}; return reload();`)(redraw && (async () => did.push('redraw')), () => did.push('load'));
    return did;
  };
  assert.deepEqual(await run(true), ['redraw']);
  assert.deepEqual(await run(null), []);
  assert.doesNotMatch(page.match(/function actions\([\s\S]*?\n\}/)[0], /current = null|\bload\(/);
});

// The long rows of audit buttons once made the bottom bar wider than a phone, with Send outside the screen.
test('the bottom bar never gets wider than the screen', () => {
  const page = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  assert.match(page, /\n\.bottom\{[^}]*grid-template-columns:minmax\(0,1fr\)/);
});

test('another kind of audit replaces the one before, and keeps what the owner typed', () => {
  const page = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const [code] = page.match(/function withKind\([\s\S]*?\n\}/);
  const withKind = new Function(`${code}; return withKind;`)();
  const kinds = [{ text: 'full audit.' }, { text: 'database audit.' }];
  assert.equal(withKind('', kinds, kinds[0]), 'full audit.');
  assert.equal(withKind('look at login\nfull audit.', kinds, kinds[1]), 'look at login\ndatabase audit.');
  assert.equal(withKind('look at login\nfull audit.', kinds, null), 'look at login');
  // Every choice uses the app's own dropdown, not the one of the browser.
  assert.doesNotMatch(page, /<select|el\('select'/);
});

// The room hands what `bar` gives to actionBar, which takes a list of buttons.
test('the update chat gives its buttons as a list that stays on the screen', () => {
  const page = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const [code] = page.match(/function updatesRoom\([\s\S]*?\n\}/);
  let given;
  new Function('room', 'btn', 't', `${code}; updatesRoom({ messages: [] });`)((r) => { given = r; }, (text, onclick, props) => ({ text, ...props }), (bn) => bn);
  for (const stopped of [false, true]) {
    const list = given.bar({ stopped, messages: [] });
    assert.ok(Array.isArray(list));
    assert.equal(list.every((b) => ['keep', 'primary'].includes(b.className)), true);
  }
});
