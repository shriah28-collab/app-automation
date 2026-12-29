import { ghAll, ghJson, clean } from './github.js';

// Keys are matched by agent/agy-review.ps1, which holds the prompt for each one.
export const AREAS = {
  money: 'টাকার হিসাব',
  stock: 'স্টক ও ইনভেন্টরি',
  security: 'নিরাপত্তা ও অনুমতি',
  mobile: 'মোবাইলে ব্যবহার',
  sales: 'বিক্রি, ডেলিভারি ও রিটার্ন',
  purchase: 'কেনাকাটা, সাপ্লায়ার ও ট্যাক্স',
  staff: 'কর্মচারী, বেতন ও খরচ',
  store: 'অনলাইন স্টোর ও অর্ডার',
  data: 'ব্যাকআপ, অফলাইন, সিঙ্ক ও নোটিফিকেশন',
  other: 'রিপোর্ট, প্রিন্ট, সেটিংস ও বাকি সব',
};

const owner = (env) => env.TARGET_REPO.split('/')[0];
const areaOf = (title) => title.match(/^\[audit:(\w+)\]/)?.[1];
const isAudit = (env, i) => !i.pull_request && i.user.login === owner(env) && Object.hasOwn(AREAS, areaOf(i.title) ?? '');

export function reports(comments, login) {
  const find = (tag) => {
    const c = comments.findLast((x) => x.user.login === login && x.body.startsWith(`<!-- ${tag} -->`));
    return c ? clean(c.body) : '';
  };
  return { codex: find('codex-audit'), agy: find('agy-audit') };
}

export async function listAudits(env) {
  const found = [];
  // Ten pages stays well under the Workers subrequest limit.
  for (let page = 1; page <= 10 && found.length < 20; page++) {
    const issues = await ghJson(env, `/issues?state=all&creator=${owner(env)}&per_page=100&page=${page}`);
    found.push(...issues.filter((i) => isAudit(env, i)));
    if (issues.length < 100) break;
  }
  return found.slice(0, 20).map((i) => ({
    number: i.number,
    area: AREAS[areaOf(i.title)],
    date: i.created_at.slice(0, 10),
    open: i.state === 'open',
  }));
}

export async function readAudit(env, number) {
  const issue = await ghJson(env, `/issues/${number}`);
  if (!isAudit(env, issue)) return null;
  const comments = await ghAll(env, `/issues/${number}/comments`);
  return { number: issue.number, area: AREAS[areaOf(issue.title)], ...reports(comments, owner(env)) };
}

export async function createAudit(env, area) {
  if (!Object.hasOwn(AREAS, area)) return null;
  const issue = await ghJson(env, '/issues', {
    method: 'POST',
    body: JSON.stringify({ title: `[audit:${area}] ${AREAS[area]}`, body: 'App Automation audit request.' }),
  });
  return { number: issue.number };
}

// One issue per area: a single pass over the whole app would be too shallow.
export async function createFullAudit(env) {
  for (const area of Object.keys(AREAS)) await createAudit(env, area);
  return { count: Object.keys(AREAS).length };
}
