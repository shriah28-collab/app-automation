import { ghAll, ghJson, reviewPr, isOwn } from './github.js';
import { owner, ownerIssues } from './settings.js';
import { isTask, taskState } from './tasks.js';
import { transcript } from './audit.js';
import { batch } from './auto.js';
import { ping } from './push.js';

async function events(env, now) {
  const found = [];
  const issues = await ownerIssues(env);
  const comments = (i) => ghAll(env, `/issues/${i.number}/comments`);
  const audits = issues.filter((i) => i.title.startsWith('[audit:') && i.comments > 0).slice(0, 8);
  for (const i of audits) {
    const over = i.state === 'closed' || Object.values(transcript(await comments(i), owner(env)).done).every(Boolean);
    if (over) found.push({ key: `audit:${i.number}`, text: `অডিট শেষ: ${i.title.replace(/^\[audit:\w+\] /, '')}` });
  }
  for (const i of issues.filter((x) => isTask(x) && x.state === 'open' && x.comments > 0).slice(0, 6)) {
    const state = taskState(i, await comments(i), owner(env));
    if (!state.working) found.push({ key: `task:${i.number}:${state.messages.length}`, text: `Claude উত্তর দিয়েছে: ${i.title.slice(7)}` });
  }
  const list = await ghJson(env, '/pulls?state=open&per_page=50');
  for (const pr of batch(list.filter((p) => isOwn(env, p) && !p.draft), now, 6)) {
    const r = await reviewPr(env, pr);
    if (r.verdict === 'pass') found.push({ key: `merge:${r.number}:${r.sha}`, text: `Merge লাগবে: ${r.title}` });
    if (r.verdict === 'fail') found.push({ key: `fail:${r.number}:${r.sha}`, text: `রিভিউ ফেল: ${r.title}` });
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
