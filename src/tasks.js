import { ghAll, ghJson, clean, reviewPr } from './github.js';
import { owner, ownerIssues } from './settings.js';
import { readChat, sendChat } from './chat.js';
import { imageMark, imageOf } from './images.js';

const MARK = /^<!-- task-(part|done|failed|nocli|noimage|noaccess)(?::(\d+))? -->/;
const FIXED = { failed: 'কাজটা শেষ করতে পারিনি। আবার বলতে পারেন।', nocli: 'PC-তে Claude Code পাওয়া যায়নি। ইনস্টল করে আবার লিখুন।', noimage: 'ছবিটা PC-তে নামাতে পারিনি, তাই কাজ করিনি। আবার ছবিসহ লিখুন।', noaccess: 'ডেটা দেখার অনুমতি পাওয়া যায়নি বা সময় শেষ। আবার অনুমতি দিন।' };

export const isTask = (i) => i.title.startsWith('[task] ');
export const taskOfBranch = (ref = '') => Number(ref.match(/^claude\/task-(\d+)$/)?.[1]) || 0;

// A request is the issue itself (id 0) or a typed message. It is open until the PC answers that id.
export function taskState(issue, comments, login) {
  const messages = [{ who: 'me', text: clean(issue.body || ''), at: issue.created_at, img: imageOf(issue.body) }];
  const handled = new Set();
  let latest = 0;
  for (const c of comments) {
    if (c.user.login !== login) continue;
    if (c.body.startsWith('<!-- studio-msg -->')) {
      latest = c.id;
      messages.push({ who: 'me', text: clean(c.body), at: c.created_at, img: imageOf(c.body) });
      continue;
    }
    const m = c.body.match(MARK);
    if (!m) continue;
    const [, kind, id] = m;
    if (kind !== 'part') handled.add(Number(id));
    const text = FIXED[kind] || clean(c.body);
    if (text) messages.push({ who: 'claude', text, at: c.created_at });
  }
  return { messages, working: !handled.has(latest) };
}

export async function createTask(env, text, image) {
  const title = `[task] ${text.split('\n')[0].slice(0, 80)}`;
  const issue = await ghJson(env, '/issues', { method: 'POST', body: JSON.stringify({ title, body: text + imageMark(image) }) });
  return { number: issue.number };
}

export async function findTask(env, number) {
  const issue = await ghJson(env, `/issues/${number}`);
  return !issue.pull_request && issue.user.login === owner(env) && isTask(issue) ? issue : null;
}

export async function taskPr(env, number) {
  const list = await ghJson(env, `/pulls?state=all&head=${owner(env)}:claude/task-${number}&per_page=1`);
  return list.length ? ghJson(env, `/pulls/${list[0].number}`) : null;
}

export async function readTask(env, issue) {
  const [comments, pr] = await Promise.all([ghAll(env, `/issues/${issue.number}/comments`), taskPr(env, issue.number)]);
  const { messages, working } = taskState(issue, comments, owner(env));
  if (pr) {
    // The PR's own first message repeats the task, so it is left out.
    messages.push(...(await readChat(env, pr)).slice(1));
    messages.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }
  return { number: issue.number, title: issue.title.slice(7), open: issue.state === 'open', working, messages, pr };
}

export const sendTask = (env, number, text, image) => sendChat(env, number, text + imageMark(image));

export const closeIssue = (env, number) =>
  ghJson(env, `/issues/${number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) });

// The group list: open tasks and open pull requests, a task and its PR as one row.
export async function listChats(env) {
  const [issues, pulls] = await Promise.all([
    ownerIssues(env),
    ghJson(env, '/pulls?state=open&sort=updated&direction=desc&per_page=8'),
  ]);
  const prs = await Promise.all(pulls.map((p) => reviewPr(env, p)));
  const rows = issues.filter((i) => isTask(i) && i.state === 'open').map((i) => ({
    type: 'task', id: i.number, title: i.title.slice(7), at: i.updated_at,
    pr: prs.find((p) => taskOfBranch(p.ref) === i.number) || null,
  }));
  const used = new Set(rows.map((r) => r.pr?.number));
  for (const p of prs.filter((x) => !used.has(x.number))) rows.push({ type: 'pr', id: p.number, title: p.title, at: p.at, pr: p });
  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
