import { ghJson, clean } from './github.js';
import { owner } from './settings.js';
import { createTask, taskOfBranch } from './tasks.js';

// The bug list: every HIGH/MEDIUM/LOW finding an AI wrote in this project, with where its fix stands.
const PART = /^<!-- (task-part|(codex|agy)-chat-part:\d+|(codex|agy)-audit-part) -->/;
const LEVEL = /^[ \t>#*\d.)-]*(HIGH|MEDIUM|LOW)\b[\s:*.\]–—-]*/;
const key = (env) => `bugs:${env.TARGET_REPO}`;
const listKey = (env) => `bug-list:${env.TARGET_REPO}`;
// A short name for the words of a finding (FNV-1a).
const name = (text) => [...text].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0, 2166136261).toString(36);
const readState = async (env) => (await env.NEWS?.get(key(env), 'json')) || {};

// One answer can name several bugs, each on a line that starts with its level.
export function findings(comments, login) {
  const found = [];
  for (const c of comments) {
    const mark = c.user?.login === login && c.body?.match(PART);
    if (!mark) continue;
    const list = [];
    for (const line of clean(c.body).split('\n')) {
      const level = line.match(LEVEL);
      if (level) list.push({ level: level[1], text: line.slice(level[0].length) });
      else if (list.length) list.at(-1).text += `\n${line}`;
    }
    const who = mark[2] || mark[3] || 'claude';
    for (const b of list) {
      const text = b.text.trim().slice(0, 2000);
      found.push({ id: name(`${b.level} ${text}`), who, level: b.level, text, at: c.created_at });
    }
  }
  return found.filter((b) => b.text);
}

// At most 500 comments at a time, which keeps within the request limit of a Worker. The first time these are the
// newest ones. After that only what came since the last look is read, oldest first, so nothing is ever jumped over.
async function comments(env, since) {
  const all = [];
  const order = since ? `sort=updated&direction=asc&since=${encodeURIComponent(since)}` : 'sort=updated&direction=desc';
  for (let page = 1; page <= 5; page++) {
    const batch = await ghJson(env, `/issues/comments?${order}&per_page=100&page=${page}`);
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

// Every finding is kept in KV, so one that is not fixed stays in the list however old it gets.
// Of the finished ones only the newest 300 stay.
async function collect(env, state) {
  const kept = (await env.NEWS?.get(listKey(env), 'json')) || { at: '', bugs: [] };
  const fresh = await comments(env, kept.at);
  const at = fresh.reduce((max, c) => (c.updated_at > max ? c.updated_at : max), kept.at);
  const seen = new Set();
  let done = 0;
  const bugs = [...findings(fresh, owner(env)), ...kept.bugs]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    // The same finding reported again is listed once, as the newest.
    .filter((b) => !seen.has(b.id) && seen.add(b.id))
    .filter((b) => !state[b.id]?.done || ++done <= 300);
  if (at !== kept.at) await env.NEWS?.put(listKey(env), JSON.stringify({ at, bugs }));
  return bugs;
}

export async function readBugs(env) {
  const state = await readState(env);
  const [bugs, pulls] = await Promise.all([
    collect(env, state),
    ghJson(env, '/pulls?state=closed&sort=updated&direction=desc&per_page=100'),
  ]);
  const fixed = new Set(pulls.filter((p) => p.merged_at).map((p) => taskOfBranch(p.head.ref)));
  // A merged fix is written down, so it stays fixed after its pull request leaves the last hundred.
  let changed = false;
  for (const s of Object.values(state)) if (!s.done && fixed.has(s.task)) s.done = changed = true;
  // Read again, so a button pressed meanwhile is not written over.
  if (changed) {
    const now = await readState(env);
    for (const s of Object.values(now)) if (fixed.has(s.task)) s.done = true;
    await env.NEWS.put(key(env), JSON.stringify(now));
  }
  return bugs.map((b) => {
    const s = state[b.id];
    return { ...b, task: s?.task, status: s?.done ? 'done' : s?.task ? 'fixing' : 'open' };
  });
}

// A name in a finding must not call another AI.
const unnamed = (text) => text.replace(/@[@\u2060]*(?=codex|agy|claude)/gi, '');

export async function changeBug(env, id, action) {
  if (!env.NEWS || !['fix', 'done', 'open'].includes(action)) return { error: 'করা গেল না' };
  const bug = (await readBugs(env)).find((b) => b.id === id);
  if (!bug) return { error: 'বাগটা আর পাওয়া যাচ্ছে না' };
  if (action === 'fix' && bug.status !== 'open') return { error: 'এটার কাজ আগেই দেওয়া হয়েছে' };
  let task;
  if (action === 'fix') {
    const text = unnamed(`অডিটে পাওয়া সমস্যা ঠিক করো। আগে যাচাই করো সমস্যাটা সত্যি কিনা।\n\n${bug.level}: ${bug.text}`);
    ({ number: task } = await createTask(env, text.slice(0, 4000), undefined, 'code', ['claude']));
  }
  const state = await readState(env);
  if (action === 'open') delete state[id];
  else state[id] = action === 'done' ? { done: true } : { task };
  await env.NEWS.put(key(env), JSON.stringify(state));
  return { ok: true, task };
}

// All open HIGH findings in one chat, at most ten so that the work stays small enough for one run.
export async function fixSerious(env) {
  if (!env.NEWS) return { error: 'করা গেল না' };
  const bugs = (await readBugs(env)).filter((b) => b.level === 'HIGH' && b.status === 'open').slice(0, 10);
  if (!bugs.length) return { error: 'বাকি কোনো গুরুতর সমস্যা নেই' };
  const list = bugs.map((b, i) => `${i + 1}. HIGH: ${b.text.slice(0, 1500)}`).join('\n\n');
  const { number: task } = await createTask(env, unnamed(`অডিটে পাওয়া ${bugs.length}টা গুরুতর সমস্যা ঠিক করো।\nপ্রতিটা আগে যাচাই করো সত্যি কিনা, তারপর শুধু সত্যিগুলো ঠিক করো।\n\n${list}`), undefined, 'code', ['claude']);
  const state = await readState(env);
  for (const b of bugs) state[b.id] = { task };
  await env.NEWS.put(key(env), JSON.stringify(state));
  return { ok: true, task };
}
