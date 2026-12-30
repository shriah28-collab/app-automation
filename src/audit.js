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

// The parts offered in audit mode. Each project can have its own list, kept in KV.
const COMMON = ['নিরাপত্তা ও অনুমতি', 'মোবাইলে ব্যবহার', 'ডেটা সেভ ও মোছা', 'গতি ও ভুল দেখানো'];
const areasKey = (env) => `areas:${env.TARGET_REPO}`;

export async function readAreas(env, main) {
  const saved = await env.NEWS?.get(areasKey(env), 'json');
  return saved?.length ? saved : main ? Object.values(AREAS) : COMMON;
}

// An empty list brings the usual one back.
export async function saveAreas(env, list) {
  if (!env.NEWS || !Array.isArray(list)) return false;
  const areas = list.map((a) => String(a).trim().slice(0, 80)).filter(Boolean).slice(0, 20);
  await env.NEWS.put(areasKey(env), JSON.stringify(areas));
  return true;
}

const owner = (env) => env.TARGET_REPO.split('/')[0];
const areaOf = (title) => title.match(/^\[audit:(\w+)\]/)?.[1];
const isAudit = (env, i) => !i.pull_request && i.user.login === owner(env) && Object.hasOwn(AREAS, areaOf(i.title) ?? '');

// Parts arrive while an agent works; a single-comment report is the older format.
export function transcript(comments, login) {
  const messages = [];
  const done = { codex: false, agy: false };
  for (const c of comments) {
    const m = c.user.login === login && c.body.match(/^<!-- (codex|agy)-audit(-part|-done|-failed)? -->/);
    if (!m) continue;
    const [, who, kind] = m;
    if (kind !== '-part') done[who] = true;
    const text = kind === '-failed' ? 'অডিট শেষ করতে পারিনি।' : kind === '-done' ? 'আমার অডিট শেষ।' : clean(c.body);
    if (text) messages.push({ who, text, at: c.created_at });
  }
  return { messages, done };
}

const close = (env, number) => ghJson(env, `/issues/${number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) });

// Open and unfinished means running. A finished one is closed here, so it is read only once.
export async function running(env, audits) {
  const left = [];
  for (const a of audits.filter((x) => x.open)) {
    const { done } = transcript(await ghAll(env, `/issues/${a.number}/comments`), owner(env));
    if (done.codex && done.agy) {
      await close(env, a.number);
      a.open = false;
    } else left.push(a);
  }
  return left;
}

export async function cancelAudits(env) {
  const left = await running(env, await listAudits(env));
  for (const a of left) await close(env, a.number);
  return { count: left.length };
}

export async function listAudits(env) {
  const found = [];
  // Ten pages stays well under the Workers subrequest limit.
  for (let page = 1; page <= 10 && found.length < 20; page++) {
    const issues = await ghJson(env, `/issues?state=all&creator=${owner(env)}&per_page=100&page=${page}`);
    // One closed before anyone wrote in it was cancelled and has nothing to keep.
    found.push(...issues.filter((i) => isAudit(env, i) && (i.state === 'open' || i.comments > 0)));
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
  const area = AREAS[areaOf(issue.title)];
  const { messages, done } = transcript(comments, owner(env));
  return { number: issue.number, area, done, open: issue.state === 'open', messages: [{ who: 'me', text: `${area} অডিট করো।`, at: issue.created_at }, ...messages] };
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
