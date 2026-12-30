import { ghAll, ghJson, reviewPr, isOwn, searchOwn } from './github.js';
import { owner } from './settings.js';
import { isTask, taskState } from './tasks.js';
import { transcript } from './audit.js';
import { batch } from './auto.js';
import { ping } from './push.js';

// Main repository keys stay as they were, so nothing old is announced again.
function place(env, repo) {
  const main = repo === env.TARGET_REPO;
  return { at: { ...env, TARGET_REPO: repo }, key: main ? '' : `${repo}:`, name: main ? '' : `${repo.split('/')[1]}: ` };
}

async function events(env, now) {
  const found = [];
  const add = (p, key, text) => found.push({ key: p.key + key, text: p.name + text });
  const issues = await searchOwn(env, 'is:issue');
  const comments = (at, i) => ghAll(at, `/issues/${i.number}/comments`);
  const audits = issues.filter((i) => i.title.startsWith('[audit:') && i.comments > 0).slice(0, 8);
  for (const i of audits) {
    const p = place(env, i.repo);
    const over = i.state === 'closed' || Object.values(transcript(await comments(p.at, i), owner(env)).done).every(Boolean);
    if (over) add(p, `audit:${i.number}`, `অডিট শেষ: ${i.title.replace(/^\[audit:\w+\] /, '')}`);
  }
  for (const i of issues.filter((x) => isTask(x) && x.state === 'open' && x.comments > 0).slice(0, 6)) {
    const p = place(env, i.repo);
    const state = taskState(i, await comments(p.at, i), owner(env));
    const who = { claude: 'Claude', codex: 'Codex', agy: 'Agy' }[state.messages.findLast((m) => m.who !== 'me')?.who] || 'Claude';
    if (!state.working) add(p, `task:${i.number}:${state.messages.length}`, `${who} উত্তর দিয়েছে: ${i.title.slice(7)}`);
  }
  const open = await searchOwn(env, 'is:pr is:open draft:false');
  for (const item of batch(open, now, 5)) {
    const p = place(env, item.repo);
    const pr = await ghJson(p.at, `/pulls/${item.number}`);
    if (!isOwn(p.at, pr) || pr.draft) continue;
    const r = await reviewPr(p.at, pr);
    if (r.verdict === 'pass') add(p, `merge:${r.number}:${r.sha}`, `Merge লাগবে: ${r.title}`);
    if (r.verdict === 'fail') add(p, `fail:${r.number}:${r.sha}`, `রিভিউ ফেল: ${r.title}`);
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
  await env.NEWS.put('news', JSON.stringify({ text: fresh.map((e) => e.text).slice(0, 3).join('\n') }));
  await ping(env);
  return fresh.length;
}
