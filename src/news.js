import { ghAll, ghJson, reviewPr, canMerge, isOwn, searchOwn } from './github.js';
import { owner } from './settings.js';
import { isTask, needsData, taskOfBranch, taskState } from './tasks.js';
import { forRepo } from './data.js';
import { transcript } from './audit.js';
import { batch, mergeRule } from './auto.js';
import { ping } from './push.js';

// Main repository keys stay as they were, so nothing old is announced again.
function place(env, repo) {
  const main = repo === env.TARGET_REPO;
  return {
    at: forRepo(env, repo), key: main ? '' : `${repo}:`, name: main ? '' : `${repo.split('/')[1]}: `,
    link: (type, number) => `/?open=${type}-${number}${main ? '' : `&repo=${encodeURIComponent(repo)}`}`,
  };
}

// The kinds of news the owner can switch off in the settings.
export const KINDS = ['answer', 'data', 'merge', 'tests', 'fail', 'audit'];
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
  const comments = (at, i) => ghAll(at, `/issues/${i.number}/comments`);
  const audits = issues.filter((i) => i.title.startsWith('[audit:') && i.comments > 0).slice(0, 8);
  for (const i of audits) {
    const p = place(env, i.repo);
    const over = i.state === 'closed' || Object.values(transcript(await comments(p.at, i), owner(env)).done).every(Boolean);
    if (over) add(p, 'audit', `audit:${i.number}`, `অডিট শেষ: ${i.title.replace(/^\[audit:\w+\] /, '')}`, p.link('audit', i.number));
  }
  for (const i of issues.filter((x) => isTask(x) && x.state === 'open' && x.comments > 0).slice(0, 6)) {
    const p = place(env, i.repo);
    const state = taskState(i, await comments(p.at, i), owner(env));
    const who = { claude: 'Claude', codex: 'Codex', agy: 'Agy' }[state.messages.findLast((m) => m.who !== 'me')?.who] || 'Claude';
    if (state.working) continue;
    const ask = !!p.at.STUDIO_DB_URL && needsData(state.messages);
    add(p, ask ? 'data' : 'answer', `task:${i.number}:${state.messages.length}`, `${ask ? 'আপনার অনুমতি লাগবে' : `${who} উত্তর দিয়েছে`}: ${i.title.slice(7)}`, p.link('task', i.number));
  }
  const open = await searchOwn(env, 'is:pr is:open draft:false');
  for (const item of batch(open, now, 5)) {
    const p = place(env, item.repo);
    const pr = await ghJson(p.at, `/pulls/${item.number}`);
    if (!isOwn(p.at, pr) || pr.draft) continue;
    const r = await reviewPr(p.at, pr);
    const task = taskOfBranch(r.ref);
    const url = task ? p.link('task', task) : p.link('pr', r.number);
    if (canMerge(r, await mergeRule(p.at))) add(p, 'merge', `merge:${r.number}:${r.sha}`, `Merge লাগবে: ${r.title}`, url);
    const tests = r.tests === 'fail';
    if (r.verdict === 'fail') add(p, tests ? 'tests' : 'fail', `fail:${r.number}:${r.sha}`, `${tests ? 'টেস্ট' : 'রিভিউ'} ফেল: ${r.title}`, url);
  }
  return found;
}

export async function checkNews(env, now = Date.now()) {
  if (!env.NEWS || !((await env.NEWS.get('subs', 'json')) || []).length) return 0;
  const seen = await env.NEWS.get('seen', 'json');
  const all = await events(env, now);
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
