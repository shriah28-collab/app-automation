import { ghAll, ghJson, clean } from './github.js';
import { owner } from './settings.js';
import { createTask, taskOfBranch } from './tasks.js';

// The bug list: every HIGH/MEDIUM/LOW finding an AI wrote in this project, with where its fix stands.
const PART = /^<!-- (task-part|(codex|agy)-chat-part:\d+|(codex|agy)-audit-part) -->/;
const LEVEL = /^[ \t>#*\d.)-]*(HIGH|MEDIUM|LOW)\b[\s:*.\]–—-]*/;
const key = (env) => `bugs:${env.TARGET_REPO}`;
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

// The newest 500 comments of the project, which keeps within the request limit of a Worker.
async function comments(env) {
  const all = [];
  for (let page = 1; page <= 5; page++) {
    const batch = await ghJson(env, `/issues/comments?sort=created&direction=desc&per_page=100&page=${page}`);
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

export async function readBugs(env) {
  const [all, state, pulls] = await Promise.all([
    comments(env),
    readState(env),
    ghJson(env, '/pulls?state=closed&sort=updated&direction=desc&per_page=100'),
  ]);
  const fixed = new Set(pulls.filter((p) => p.merged_at).map((p) => taskOfBranch(p.head.ref)));
  const seen = new Set();
  // A merged fix is written down, so it stays fixed after its pull request leaves the last hundred.
  let changed = false;
  for (const s of Object.values(state)) if (!s.done && fixed.has(s.task)) s.done = changed = true;
  // Read again, so a button pressed meanwhile is not written over.
  if (changed) {
    const now = await readState(env);
    for (const [id, s] of Object.entries(now)) if (fixed.has(s.task)) s.done = true;
    await env.NEWS.put(key(env), JSON.stringify(now));
  }
  return findings(all, owner(env))
    // The same finding reported again is listed once, as the newest.
    .filter((b) => !seen.has(b.id) && seen.add(b.id))
    .map((b) => {
      const s = state[b.id];
      return { ...b, task: s?.task, status: s?.done ? 'done' : s?.task ? 'fixing' : 'open' };
    });
}

export async function changeBug(env, id, action) {
  if (!env.NEWS || !['fix', 'done', 'open'].includes(action)) return { error: 'করা গেল না' };
  const bug = (await readBugs(env)).find((b) => b.id === id);
  if (!bug) return { error: 'বাগটা আর পাওয়া যাচ্ছে না' };
  if (action === 'fix' && bug.status !== 'open') return { error: 'এটার কাজ আগেই দেওয়া হয়েছে' };
  let task;
  if (action === 'fix') {
    const text = `অডিটে পাওয়া সমস্যা ঠিক করো। আগে যাচাই করো সমস্যাটা সত্যি কিনা।\n\n${bug.level}: ${bug.text}`.replace(/@[@\u2060]*(?=codex|agy|claude)/gi, '');
    ({ number: task } = await createTask(env, text.slice(0, 4000), undefined, 'code', ['claude']));
  }
  const state = await readState(env);
  if (action === 'open') delete state[id];
  else state[id] = action === 'done' ? { done: true } : { task };
  await env.NEWS.put(key(env), JSON.stringify(state));
  return { ok: true, task };
}
