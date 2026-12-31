const CODEX = 'chatgpt-codex-connector[bot]';
const AGY_WAIT_MS = 15 * 60 * 1000;

// GitHub does not count a "not changed" answer against the hourly limit, so reads send the last ETag.
const cache = new Map();

// env.memo lives for one request only: the same read is asked once, and any write empties it.
export async function gh(env, path, init = {}) {
  if (!env.memo) return send(env, path, init);
  if (init.method && init.method !== 'GET') {
    env.memo.clear();
    return send(env, path, init);
  }
  const key = `${env.TARGET_REPO}${path} ${JSON.stringify(init.headers || {})}`;
  let found = env.memo.get(key);
  if (!found) {
    found = send(env, path, init).then(async (res) => ({ status: res.status, body: await res.text() }));
    env.memo.set(key, found);
  }
  const { status, body } = await found;
  return new Response(body, { status });
}

// env.calls ({ n, max }) is a budget for one run: past it nothing is sent any more. Without it nothing is counted.
export const spent = (env) => !!env.calls && env.calls.n >= env.calls.max;
function spend(env) {
  if (!env.calls) return;
  if (spent(env)) throw new Error('No requests left for this run');
  env.calls.n++;
}

async function send(env, path, init) {
  spend(env);
  const url = `https://api.github.com/repos/${env.TARGET_REPO}${path}`;
  const read = !init.method || init.method === 'GET';
  const saved = read && cache.get(url);
  const res = await fetch(url, {
    ...init,
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'app-automation',
      ...(saved && { 'if-none-match': saved.etag }),
      ...init.headers,
    },
  });
  if (saved && res.status === 304) return new Response(saved.body, { status: 200 });
  const etag = read && res.ok && res.headers.get('etag');
  if (!etag) return res;
  const body = await res.text();
  if (cache.size >= 200) cache.delete(cache.keys().next().value);
  cache.set(url, { etag, body });
  return new Response(body, { status: res.status });
}

// The app can switch to any repository of the same owner, never to someone else's.
export function pickRepo(env, asked) {
  if (!asked) return env.TARGET_REPO;
  const [own, name, more] = asked.split('/');
  const ok = own === env.TARGET_REPO.split('/')[0] && more === undefined && /^(?!\.\.?$)[\w.-]+$/.test(name || '');
  return ok ? asked : null;
}

// The token decides which private repositories show up here.
export async function listRepos(env) {
  const repos = [];
  for (let page = 1; page <= 5; page++) {
    const res = await fetch(`https://api.github.com/user/repos?affiliation=owner&sort=pushed&per_page=100&page=${page}`, {
      headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'app-automation' },
    });
    if (!res.ok) throw new Error(`GitHub ${res.status}`);
    const batch = await res.json();
    repos.push(...batch.map((r) => ({ full: r.full_name, name: r.name, private: r.private })));
    if (batch.length < 100) break;
  }
  return repos;
}

// One call covers every repository of the owner that the token can reach.
export async function searchOwn(env, query) {
  const me = env.TARGET_REPO.split('/')[0];
  const q = encodeURIComponent(`user:${me} author:${me} ${query}`);
  const found = [];
  // Open items are all needed; for history the newest page is enough.
  const pages = query.includes('is:open') ? 5 : 1;
  for (let page = 1; page <= pages; page++) {
    spend(env);
    const res = await fetch(`https://api.github.com/search/issues?q=${q}&sort=updated&per_page=100&page=${page}`, {
      headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'app-automation' },
    });
    if (!res.ok) throw new Error(`GitHub ${res.status}: search`);
    const { items } = await res.json();
    found.push(...items.map((i) => ({ ...i, repo: i.repository_url.split('/repos/')[1] })));
    if (items.length < 100) break;
  }
  return found;
}

export async function ghJson(env, path, init) {
  const res = await gh(env, path, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`GitHub ${res.status}: ${data.message || path}`);
  return data;
}

// Verdicts must come from the newest comment, so read every page.
export async function ghAll(env, path, query = '') {
  const all = [];
  for (let page = 1; ; page++) {
    const batch = await ghJson(env, `${path}?${query && `${query}&`}per_page=100&page=${page}`);
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}

export function clean(text = '') {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<details>[\s\S]*?<\/details>/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<\/?(sub|summary|strong|relative-time)[^>]*>/g, '')
    .trim();
}

// What a pull request changes, small enough for a phone.
export async function changedFiles(env, number) {
  const [files, pr] = await Promise.all([ghAll(env, `/pulls/${number}/files`), ghJson(env, `/pulls/${number}`)]);
  return {
    // The PC writes the plain summary of a change into the pull request.
    summary: /^Made by \w+ from App Automation/.test(pr.body || '') ? '' : clean(pr.body || ''),
    count: files.length,
    add: files.reduce((n, f) => n + f.additions, 0),
    del: files.reduce((n, f) => n + f.deletions, 0),
    files: files.slice(0, 100).map((f) => ({
      name: f.filename, status: f.status, add: f.additions, del: f.deletions,
      patch: (f.patch || '').slice(0, 15000), cut: (f.patch || '').length > 15000,
    })),
  };
}

export const isOwn = (env, pr) =>
  pr.head.repo?.full_name === env.TARGET_REPO && pr.user.login === env.TARGET_REPO.split('/')[0];

// The last line of a review made on the PC decides.
export const pcVerdict = (body) => (body.trim().split('\n').pop().replace(/[*`]/g, '').trim() === 'VERDICT: PASS' ? 'pass' : 'fail');

// Only the repository owner may publish an Agy verdict.
export function agyReview(comments, sha, owner) {
  const c = comments.findLast(
    (x) => x.user.login === owner && x.body.startsWith(`<!-- agy-review:${sha} -->`),
  );
  if (!c) return { status: 'waiting', text: '' };
  return { status: pcVerdict(c.body), text: clean(c.body) };
}

export function codexReview(comments, inline, sha) {
  const findings = inline
    .filter((x) => x.user.login === CODEX && x.original_commit_id === sha)
    .map((x) => ({ path: x.path, text: clean(x.body).replace(/Useful\? React with.*$/s, '').trim() }));
  const summary = comments.findLast(
    (x) => x.user.login === CODEX && x.body.includes('codex-review-state'),
  );
  let state;
  try {
    state = JSON.parse(summary.body.match(/codex-review-state:v1 (\{.*?\}) -->/)[1]).code_review;
  } catch {
    return { status: 'waiting', findings };
  }
  if (state.commit_sha !== sha) return { status: 'waiting', findings };
  if (state.status === 'failed') return { status: 'error', findings };
  if (state.status !== 'completed') return { status: 'waiting', findings };
  return { status: state.has_unresolved_findings === false ? 'pass' : 'fail', findings, at: summary.updated_at };
}

// An unread run could be a failed one, so a partial list never passes.
export function testStatus(runs, total = runs.length) {
  if (!runs.length || total > runs.length) return 'waiting';
  if (runs.some((r) => r.status !== 'completed')) return 'waiting';
  if (runs.some((r) => !['success', 'neutral', 'skipped'].includes(r.conclusion))) return 'fail';
  return 'pass';
}

// The PC may be off. Only a missing Agy review is skipped, and only after Codex has passed.
export function agyOrSkip(agy, codex, now = Date.now()) {
  if (agy.status !== 'waiting' || codex.status !== 'pass') return agy;
  return now - Date.parse(codex.at) >= AGY_WAIT_MS ? { status: 'skipped', text: '' } : agy;
}

export function verdict(codex, agy, tests) {
  const all = [codex, agy === 'skipped' ? 'pass' : agy, tests];
  if (all.includes('fail')) return 'fail';
  if (all.includes('error')) return 'error';
  return all.every((s) => s === 'pass') ? 'pass' : 'waiting';
}

// Whether the owner may press Merge now. His rule for the project can leave out reviews, but never the tests.
export function canMerge(review, rule) {
  if (review.mockupOnly || review.draft || review.conflict || review.state !== 'open') return false;
  if (review.verdict === 'pass') return true;
  if (review.tests !== 'pass') return false;
  return rule === 'code' || (rule === 'one' && [review.codex.status, review.agy.status].includes('pass'));
}

// A mockup is one self-contained page with made-up data under public/mockups.
export const MOCKUP = /^public\/mockups\/[\w-]+(\/[\w-]+)*\.html$/;
// GitHub lists at most 3000 files of a pull request, and a list of pull requests does not say how many there are.
const listed = (files) => (files.length < 3000 ? files.length : Infinity);
// A change that holds nothing else needs no review.
export const onlyMockups = (files, total = listed(files)) =>
  files.length > 0 && total <= files.length && files.every((f) => MOCKUP.test(f.filename) && (!f.previous_filename || MOCKUP.test(f.previous_filename)));

// The open pull requests that clash with the newest code. A list of pull requests does not tell this, and asking for
// each one would cost too many calls. Without an answer none is marked, and GitHub still refuses such a merge.
export async function conflicts(env) {
  const [owner, name] = env.TARGET_REPO.split('/');
  const query = 'query($owner:String!,$name:String!){repository(owner:$owner,name:$name){pullRequests(states:OPEN,first:50,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number mergeable}}}}';
  try {
    const res = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, 'content-type': 'application/json', 'user-agent': 'app-automation' },
      body: JSON.stringify({ query, variables: { owner, name } }),
    });
    const nodes = (await res.json()).data.repository.pullRequests.nodes;
    return new Set(nodes.filter((n) => n.mergeable === 'CONFLICTING').map((n) => n.number));
  } catch {
    return new Set();
  }
}

// How the newest code did after a merge: its tests, and the build of the host when the token may read it.
// '' means nothing is known. A run that a newer one replaced says nothing.
export async function liveStatus(env, sha) {
  const read = (path, key) => ghJson(env, path).then((d) => d[key] || []).catch(() => []);
  const lists = await Promise.all([
    read(`/actions/runs?head_sha=${sha}&per_page=100`, 'workflow_runs'),
    read(`/commits/${sha}/check-runs?per_page=100`, 'check_runs'),
  ]);
  const runs = lists.flat().filter((r) => r.conclusion !== 'cancelled');
  return runs.length ? testStatus(runs) : '';
}

export async function reviewPr(env, pr) {
  const sha = pr.head.sha;
  const [files, comments, inline, runs] = await Promise.all([
    ghAll(env, `/pulls/${pr.number}/files`),
    ghAll(env, `/issues/${pr.number}/comments`),
    ghAll(env, `/pulls/${pr.number}/comments`),
    ghJson(env, `/actions/runs?head_sha=${sha}&per_page=100`),
  ]);
  const mockupOnly = onlyMockups(files, pr.changed_files);
  const skipped = { status: 'skipped', text: '', findings: [] };
  const codex = mockupOnly ? skipped : codexReview(comments, inline, sha);
  const agy = mockupOnly ? skipped : agyOrSkip(agyReview(comments, sha, env.TARGET_REPO.split('/')[0]), codex);
  const tests = testStatus(runs.workflow_runs, runs.total_count);
  return {
    number: pr.number,
    title: pr.title,
    body: clean(pr.body || ''),
    sha,
    base: pr.base.ref,
    ref: pr.head.ref,
    at: pr.updated_at,
    state: pr.merged_at ? 'merged' : pr.state,
    closedAt: pr.closed_at,
    draft: pr.draft,
    // Only a pull request that was read by itself tells this. listChats asks for the rest.
    conflict: pr.state === 'open' && pr.mergeable === false,
    sql: files.some((f) => /\.sql$/i.test(f.filename) || f.filename.startsWith('supabase/migrations/')),
    codex,
    agy,
    tests,
    // When the last test run ended, so the chat can show the result at that place.
    testsAt: runs.workflow_runs.map((r) => r.updated_at).filter(Boolean).sort().at(-1),
    mockupOnly,
    verdict: mockupOnly ? tests : verdict(codex.status, agy.status, tests),
  };
}

// A Claude chat that watches the PR wakes on this comment. One call per commit.
export async function callClaude(env, number, sha) {
  const mark = `<!-- studio-fix:${sha} -->`;
  const owner = env.TARGET_REPO.split('/')[0];
  const comments = await ghAll(env, `/issues/${number}/comments`);
  if (comments.some((c) => c.user.login === owner && c.body.startsWith(mark))) return false;
  const text = `Claude, the review of commit ${sha.slice(0, 7)} failed. Read the review comments, fix the problems, push to this pull request and ask Codex to review again. Do not merge.`;
  await ghJson(env, `/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body: `${mark}\n${text}` }) });
  return true;
}
