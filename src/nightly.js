import { readAreas } from './audit.js';
import { createTask } from './tasks.js';
import { forRepo } from './data.js';

// Off unless the owner turns it on, because every night uses some of the AI limit.
const read = async (env) => (await env.NEWS?.get('nightly', 'json')) || {};
export const nightlyOn = async (env) => Boolean((await read(env))[env.TARGET_REPO]);

export async function setNightly(env, on) {
  if (!env.NEWS) return false;
  const all = await read(env);
  if (on) all[env.TARGET_REPO] ||= { next: 0, day: '' };
  else delete all[env.TARGET_REPO];
  await env.NEWS.put('nightly', JSON.stringify(all));
  return true;
}

// 23:00 UTC is 2 in the morning for the owner. One part of one project per run.
export async function nightlyAudit(env, now = new Date()) {
  if (now.getUTCHours() !== 23) return;
  const all = await read(env);
  const day = now.toISOString().slice(0, 10);
  const repo = Object.keys(all).find((r) => all[r].day !== day);
  if (!repo) return;
  const target = forRepo(env, repo);
  const areas = await readAreas(target, repo === env.TARGET_REPO);
  const area = areas[all[repo].next % areas.length];
  // Marked first, so a failure cannot start the same audit every two minutes.
  all[repo] = { next: all[repo].next + 1, day };
  await env.NEWS.put('nightly', JSON.stringify(all));
  await createTask(target, `রাতের অডিট: ${area}। এই অংশে আসল বাগ খোঁজো, প্রতিটা HIGH:, MEDIUM: বা LOW: দিয়ে শুরু করো।`, undefined, 'audit', ['claude']);
}
