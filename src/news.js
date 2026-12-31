import { ghAll, ghJson, reviewPr, canMerge, isOwn, liveStatus, searchOwn, spent } from './github.js';
import { owner } from './settings.js';
import { isTask, needsData, taskOfBranch, taskState } from './tasks.js';
import { forRepo } from './data.js';
import { transcript } from './audit.js';
import { mergeRule } from './auto.js';
import { ping } from './push.js';
import { readBeat } from './status.js';

// Main repository keys stay as they were, so nothing old is announced again.
function place(env, repo) {
  const main = repo === env.TARGET_REPO;
  return {
    at: forRepo(env, repo), key: main ? '' : `${repo}:`, name: main ? '' : `${repo.split('/')[1]}: `,
    link: (type, number) => `/?open=${type}-${number}${main ? '' : `&repo=${encodeURIComponent(repo)}`}`,
  };
}

// The kinds of news the owner can switch off in the settings.
export const KINDS = ['answer', 'data', 'merge', 'tests', 'fail', 'audit', 'stuck', 'live'];
export const readOff = async (env) => (await env.NEWS?.get('news-off', 'json')) || [];
export async function saveOff(env, off) {
  if (!env.NEWS || !Array.isArray(off)) return null;
  const list = KINDS.filter((k) => off.includes(k));
  await env.NEWS.put('news-off', JSON.stringify(list));
  return list;
}

async function events(env, now) {
  const found = [];
  const add = (p, kind, key, text, url) => found.push({ kind, key: p.key + key, text: p.name + text, url });
  const issues = await searchOwn(env, 'is:issue');
  const open = await searchOwn(env, 'is:pr is:open draft:false');
  const merged = (await searchOwn(env, 'is:pr is:merged')).filter((i) => now - Date.parse(i.pull_request?.merged_at || i.closed_at) < 2 * 3600000);
  const comments = (at, i) => ghAll(at, `/issues/${i.number}/comments`);
  // A long chat costs one request per hundred comments. Twelve are left for the merges and pull requests below.
  // What does not fit is not marked as seen, so a later run can still tell it.
  const fits = (i) => env.calls.n + Math.floor((i.comments || 0) / 100) + 1 <= env.calls.max - 12;
  const audits = issues.filter((i) => i.title.startsWith('[audit:') && i.comments > 0).slice(0, 4);
  for (const i of audits) {
    if (i.state !== 'closed' && !fits(i)) continue;
    const p = place(env, i.repo);
    const over = i.state === 'closed' || Object.values(transcript(await comments(p.at, i), owner(env)).done).every(Boolean);
    if (over) add(p, 'audit', `audit:${i.number}`, `অডিট শেষ: ${i.title.replace(/^\[audit:\w+\] /, '')}`, p.link('audit', i.number));
  }
  const tasks = issues.filter((x) => isTask(x) && x.state === 'open');
  // A chat without any comment has not been answered yet.
  let waits = tasks.find((x) => !x.comments);
  for (const i of tasks.filter((x) => x.comments > 0).slice(0, 6)) {
    if (!fits(i)) continue;
    const p = place(env, i.repo);
    const state = taskState(i, await comments(p.at, i), owner(env));
    const last = state.messages.at(-1);
    const who = { claude: 'Claude', codex: 'Codex', agy: 'Agy' }[state.messages.findLast((m) => m.who !== 'me')?.who] || 'Claude';
    // An audit that goes on by itself is only told about when it ends.
    if (state.working || (state.audit && !state.audit.end)) { waits ||= i; continue; }
    const ask = !!p.at.STUDIO_DB_URL && needsData(state.messages);
    // The owner pressed Stop himself, so that is no news to him.
    if (last.stopped && !ask) continue;
    const [kind, text] = ask ? ['data', 'আপনার অনুমতি লাগবে']
      : last.end ? ['audit', last.end === 'done' ? 'অডিট শেষ, রিপোর্ট দেখুন' : 'অডিট মাঝপথে থেমেছে']
      : last.failed ? ['stuck', `${who} কাজটা শেষ করতে পারেনি`] : ['answer', `${who} উত্তর দিয়েছে`];
    add(p, kind, `task:${i.number}:${state.messages.length}`, `${text}: ${i.title.slice(7)}`, p.link('task', i.number));
  }
  // The PC writes its time into this issue every minute. Ten minutes of silence with work waiting is told once.
  const beat = issues.find((i) => i.repo === env.TARGET_REPO && i.title === '[setting] pc-status')?.body;
  if (waits && beat && !readBeat(beat, now - 5 * 60000).online) {
    const p = place(env, waits.repo);
    add(p, 'stuck', `pc-off:${beat.trim().split(/\s+/)[0]}`, `PC বন্ধ, তাই কাজ আটকে আছে: ${waits.title.slice(7)}`, p.link('task', waits.number));
  }
  // What went live in the last two hours, and whether its tests and build held.
  for (const item of merged.slice(0, 2)) {
    const p = place(env, item.repo);
    const pr = await ghJson(p.at, `/pulls/${item.number}`);
    if ((await liveStatus(p.at, pr.merge_commit_sha)) !== 'fail') continue;
    const task = taskOfBranch(pr.head.ref);
    add(p, 'live', `live:${pr.number}`, `Merge-এর পর বিল্ড বা টেস্ট ফেল: ${pr.title}`, task ? p.link('task', task) : p.link('pr', pr.number));
  }
  // At most five, as far as the requests reach. Each run begins one further, so every pull request gets its turn.
  const from = open.length ? Math.floor(now / 120000) % open.length : 0;
  for (const item of [...open.slice(from), ...open.slice(0, from)].slice(0, 5)) {
    const p = place(env, item.repo);
    let r;
    try {
      const pr = await ghJson(p.at, `/pulls/${item.number}`);
      if (!isOwn(p.at, pr) || pr.draft) continue;
      r = await reviewPr(p.at, pr);
    } catch (e) {
      // What was found so far is still told.
      if (spent(env)) break;
      throw e;
    }
    const task = taskOfBranch(r.ref);
    const url = task ? p.link('task', task) : p.link('pr', r.number);
    if (canMerge(r, await mergeRule(p.at))) add(p, 'merge', `merge:${r.number}:${r.sha}`, `Merge লাগবে: ${r.title}`, url);
    const tests = r.tests === 'fail';
    if (r.verdict === 'fail') add(p, tests ? 'tests' : 'fail', `fail:${r.number}:${r.sha}`, `${tests ? 'টেস্ট' : 'রিভিউ'} ফেল: ${r.title}`, url);
    if (r.conflict) add(p, 'fail', `conflict:${r.number}:${r.sha}`, `কোডের সংঘর্ষ, মেলাতে হবে: ${r.title}`, url);
  }
  return found;
}

export async function checkNews(env, now = Date.now()) {
  const devices = ((await env.NEWS?.get('subs', 'json')) || []).length;
  if (!devices) return 0;
  const seen = await env.NEWS.get('seen', 'json');
  // A Worker may send 50 requests in one run, and each device takes one for its push.
  const all = await events({ ...env, calls: { n: 0, max: 50 - devices } }, now);
  const fresh = all.filter((e) => !seen?.includes(e.key));
  if (seen && !fresh.length) return 0;
  await env.NEWS.put('seen', JSON.stringify([...(seen || []), ...fresh.map((e) => e.key)].slice(-500)));
  // The first run only learns what already exists.
  if (!seen) return 0;
  // What is switched off still counts as seen, so it does not come back later.
  const off = await readOff(env);
  const tell = fresh.filter((e) => !off.includes(e.kind));
  if (!tell.length) return 0;
  const items = tell.slice(0, 3).map(({ text, url }) => ({ text, url }));
  if (tell.length > 3) items.push({ text: `আরও ${tell.length - 3}টা খবর আছে`, url: '/' });
  await env.NEWS.put('news', JSON.stringify({ text: items.map((e) => e.text).join('\n'), items }));
  await ping(env);
  return tell.length;
}
