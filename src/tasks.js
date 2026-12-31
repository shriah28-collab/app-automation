import { ghAll, ghJson, clean, reviewPr } from './github.js';
import { owner, ownerIssues } from './settings.js';
import { readChat, sendChat } from './chat.js';
import { imageMark, imageOf } from './images.js';

const MARK = /^<!-- task-(part|done|failed|nocli|noimage|noaccess|stopped)(?::(\d+))? -->/;
const FIXED = { failed: 'কাজটা শেষ করতে পারিনি। আবার বলতে পারেন।', nocli: 'PC-তে Claude Code পাওয়া যায়নি। ইনস্টল করে আবার লিখুন।', noimage: 'ছবিটা PC-তে নামাতে পারিনি, তাই কাজ করিনি। আবার ছবিসহ লিখুন।', noaccess: 'ডেটা দেখার অনুমতি পাওয়া যায়নি বা সময় শেষ। আবার অনুমতি দিন।', stopped: 'থামানো হয়েছে।' };

// The PC sends only a code, so nothing an AI said reaches the chat with a failure.
const WHY = { limit: 'কারণ: AI-এর লিমিট শেষ। কিছুক্ষণ পরে আবার চেষ্টা করুন।', turns: 'কারণ: কাজটা এক বারের জন্য বেশি বড়। ছোট করে ভাগ করে দিন।', net: 'কারণ: PC-র ইন্টারনেট বা সার্ভারের সমস্যা।', login: 'কারণ: PC-তে এই AI-তে আবার লগইন করতে হবে।' };
// The time is digits only, as the PC wrote it in its own clock.
function whyText(body) {
  const why = WHY[body.match(/<!-- why:(\w+) -->/)?.[1]] || 'কারণ ধরা যায়নি।';
  const reset = body.match(/<!-- reset:(\d{4}-\d\d-\d\d \d\d:\d\d) -->/)?.[1];
  return reset ? `${why}\nলিমিট ফিরবে: ${reset}। তার আগে আবার চেষ্টা করলে হবে না।` : why;
}
const AGENT_MARK = /^<!-- (codex|agy)-chat-(part|done|failed|nocli|stopped):(\d+) -->/;
const AGENT_FIXED = { failed: 'উত্তর দিতে পারিনি। আবার বলতে পারেন।', nocli: 'PC-তে এই AI পাওয়া যায়নি।', stopped: 'থামানো হয়েছে।' };
// agent/agy-review.ps1 reads mentions the same way.
const MENTION = /(?<![A-Za-z0-9_.])@\u2060?(codex|agy|claude)(?![A-Za-z0-9_-])/gi;

// No mention means Claude.
export function targets(text = '') {
  const found = [...new Set([...text.matchAll(MENTION)].map((m) => m[1].toLowerCase()))];
  return found.length ? found : ['claude'];
}

// A real GitHub mention would wake the cloud bot or notify a stranger, so it is broken invisibly.
export const quiet = (text) => text.replace(/(?<![A-Za-z0-9_.])@(?=(codex|agy|claude)(?![A-Za-z0-9_-]))/gi, '@\u2060');

export const isTask = (i) => i.title.startsWith('[task] ');
export const taskOfBranch = (ref = '') => Number(ref.match(/^claude\/task-(\d+)$/)?.[1]) || 0;

// A chat can be made for the pull request of a Claude app session. It then works on that branch while the request is open.
// agent/agy-review.ps1 (Get-ChatBranch) reads the same mark.
export const linkedBranch = (issue) => issue.body?.match(/<!-- studio-branch:([\w./-]+) -->/)?.[1] || '';
export const ownsBranch = (issue, ref) => taskOfBranch(ref) === issue.number || (!!ref && linkedBranch(issue) === ref);

// agent/agy-review.ps1 reads the same mark. Claude writing code is the default and needs none,
// while Codex or Agy without the mark only answer.
const MODES = ['code', 'plan', 'mockup', 'audit', 'test'];
export const modeOf = (body = '') => body.match(/<!-- studio-mode:(code|plan|mockup|audit|test) -->/)?.[1];

// The Mode button picks the kind of work and who does it: one AI for code, any of them for the rest.
// A name typed in the message comes first.
// audit: { fix, parts } makes an audit go on by itself on the PC, part by part and into the fixing.
export function compose(text, mode, who, image, audit) {
  const typed = [...text.matchAll(MENTION)].length > 0;
  let names = ['claude', 'codex', 'agy'].filter((n) => [who].flat().includes(n));
  if (mode === 'code') names = names.slice(0, 1);
  // Only Claude has a browser on the PC.
  if (mode === 'test') names = ['claude'];
  const to = !typed && names.some((n) => n !== 'claude') ? names.map((n) => `@${n} `).join('') : '';
  const plain = mode === 'code' && (typed || !to);
  const mark = MODES.includes(mode) && !plain ? `\n<!-- studio-mode:${mode} -->` : '';
  return quiet(to + text) + mark + (mode === 'audit' ? auditMarks(audit) : '') + imageMark(image);
}

// agent/agy-review.ps1 (Get-AuditNext) reads these marks. A part name must not end the mark or name an AI.
const LOOP = '<!-- studio-loop -->';
const PART = /<!-- studio-part:(.+?) -->/g;
const auditMarks = ({ fix, parts = [] } = {}) =>
  [...(fix ? [LOOP] : []), ...parts.map((p) => `<!-- studio-part:${p.replace(/-->|[@\r\n]/g, ' ').trim()} -->`)].map((m) => `\n${m}`).join('');

// What the PC writes itself, in the owner's language. Null for a message he typed.
function autoText(body) {
  if (/<!-- studio-autofix:\w+:review -->/.test(body)) return 'রিভিউ ফেল করেছে, তাই Claude-কে নিজে থেকে যাচাই করে ঠিক করতে বলা হলো।';
  if (body.includes('<!-- studio-autofix:')) return 'টেস্ট ফেল করেছে, তাই Claude-কে নিজে থেকে ঠিক করতে বলা হলো।';
  if (body.includes('<!-- studio-auditfix -->')) return 'অডিটে গুরুতর বা মাঝারি সমস্যা পাওয়া গেছে, তাই Claude-কে যাচাই করে সত্যিগুলো ঠিক করতে বলা হলো।';
  const step = body.match(/<!-- studio-step:(\d+)\/(\d+) -->/);
  return step ? `অডিটের ${step[1]}/${step[2]} নম্বর অংশ: ${[...body.matchAll(PART)][0]?.[1] || ''}` : null;
}

// A typed message, with a line that tells how its audit goes on.
function askText(body) {
  const auto = autoText(body);
  if (auto !== null) return auto;
  const parts = [...body.matchAll(PART)].map((m) => m[1]);
  return [clean(body), parts.length && `(${parts.length}টা অংশ একটার পর একটা। প্রথমে: ${parts[0]})`, body.includes(LOOP) && '(অডিটের পর Claude নিজে ঠিক করবে)'].filter(Boolean).join('\n');
}

// Why the PC stopped by itself, or how an audit ended. Null for anything else.
function endText(body) {
  if (body.includes('<!-- studio-autofix-stop:same -->')) return 'রিভিউ ফেল, কিন্তু Claude কোড বদলায়নি, তাই নিজে থেকে আর চেষ্টা করছি না। উপরে Claude-এর উত্তর দেখে সিদ্ধান্ত নিন।';
  if (body.includes('<!-- studio-autofix-stop -->')) return 'তিনবার চেষ্টার পরও পাস করেনি, তাই থামলাম। আপনি দেখুন, দরকার হলে আবার লিখুন।';
  const end = body.match(/<!-- studio-audit-end:(done|failed):(\d+):(\d+):(\d+) -->/);
  if (!end) return null;
  const [, how, high, medium, low] = end;
  const found = `সব AI মিলিয়ে পাওয়া গেছে: গুরুতর ${high}, মাঝারি ${medium}, ছোট ${low}।`;
  return how === 'done'
    ? `অডিট শেষ। ${found}\nকোড বদলে থাকলে এখন রিভিউ ও টেস্ট চলবে। সব পাস করলে Merge আপনি করবেন।`
    : `অডিট মাঝপথে থেমেছে, কারণ একটা ধাপ শেষ করা যায়নি (AI-এর লিমিট শেষ হতে পারে)। ${found}\nবাকি অংশের জন্য আবার অডিট দিন।`;
}

// A request is the issue itself (id 0) or a typed message. It is open until every AI it names answers that id.
export function taskState(issue, comments, login) {
  // GitHub gives null for an empty issue.
  const body = issue.body || '';
  const messages = [{ who: 'me', text: askText(body), at: issue.created_at, img: imageOf(body), mode: modeOf(body) }];
  const latest = {};
  const handled = { claude: new Set(), codex: new Set(), agy: new Set() };
  for (const who of targets(body)) latest[who] = 0;
  for (const c of comments) {
    if (c.user.login !== login) continue;
    if (c.body.startsWith('<!-- studio-msg -->')) {
      for (const who of targets(c.body)) latest[who] = c.id;
      messages.push({ who: 'me', text: askText(c.body), at: c.created_at, img: imageOf(c.body), mode: modeOf(c.body) });
      continue;
    }
    const end = endText(c.body);
    if (end) {
      messages.push({ who: 'claude', text: end, at: c.created_at });
      continue;
    }
    const agent = c.body.match(AGENT_MARK);
    if (agent) {
      const [, who, kind, id] = agent;
      if (kind !== 'part') handled[who].add(Number(id));
      const text = kind === 'failed' ? `${AGENT_FIXED.failed}\n${whyText(c.body)}` : AGENT_FIXED[kind] || clean(c.body);
      if (text) messages.push({ who, text, at: c.created_at, fixable: kind === 'part', note: !!AGENT_FIXED[kind] });
      continue;
    }
    const m = c.body.match(MARK);
    if (!m) continue;
    const [, kind, id] = m;
    if (kind !== 'part') handled.claude.add(Number(id));
    const text = kind === 'failed' ? `${FIXED.failed}\n${whyText(c.body)}` : FIXED[kind] || clean(c.body);
    if (text) messages.push({ who: 'claude', text, at: c.created_at, note: !!FIXED[kind] });
  }
  const waiting = Object.keys(latest).filter((who) => !handled[who].has(latest[who]));
  return { messages, waiting, working: waiting.length > 0, latest };
}

// An AI asked for live data and the owner has not written since. The app (index.html) looks at it the same way.
export const needsData = (messages) =>
  messages.slice(messages.findLastIndex((m) => m.who === 'me') + 1).some((m) => m.text.includes('[[NEED-DATA]]'));

// A chat with an audit that fixes by itself. Its code is written while the owner sleeps, so only he merges it.
export async function fixesAudit(env, number) {
  const [issue, comments] = await Promise.all([ghJson(env, `/issues/${number}`), ghAll(env, `/issues/${number}/comments`)]);
  return [issue, ...comments].some((c) => c.user.login === owner(env) && (c.body || '').includes(LOOP));
}

export async function createTask(env, text, image, mode, who, audit) {
  const title = `[task] ${quiet(text.split('\n')[0].slice(0, 80))}`;
  const issue = await ghJson(env, '/issues', { method: 'POST', body: JSON.stringify({ title, body: compose(text, mode, who, image, audit) }) });
  return { number: issue.number };
}

const FIX = 'রিভিউ ফেল করেছে। রিভিউয়ের মন্তব্যগুলো আগে যাচাই করো, তারপর সত্যি সমস্যাগুলো ঠিক করো। Merge কোরো না।';

// The chats a failed pull request was handed to, read from the notes fixOnPc leaves on it.
export async function handedChats(env, number) {
  const comments = await ghAll(env, `/issues/${number}/comments`);
  return [...new Set(comments.map((c) => c.user.login === owner(env) && Number(c.body?.match(/^<!-- studio-fix-pc:\w+ task:(\d+) -->/)?.[1])).filter(Boolean))];
}

// A failed pull request goes to the Claude on the PC, in a chat of its own, so the owner sees the work.
// One hand-over per commit; a second tap only opens that chat.
export async function fixOnPc(env, pr) {
  const login = owner(env);
  const comments = await ghAll(env, `/issues/${pr.number}/comments`);
  const done = comments.find((c) => c.user.login === login && c.body.startsWith(`<!-- studio-fix-pc:${pr.head.sha} `));
  if (done) return Number(done.body.match(/task:(\d+)/)[1]);
  const branch = pr.head.ref;
  if (pr.base.ref !== pr.base.repo.default_branch || branch === pr.base.ref || !/^[\w./-]+$/.test(branch)) throw new Error('এই ব্রাঞ্চে এখান থেকে কাজ করা যাবে না');
  const open = (await ownerIssues(env)).find((i) => isTask(i) && i.state === 'open' && ownsBranch(i, branch));
  let number = open?.number;
  if (number) {
    const { waiting } = taskState(open, await ghAll(env, `/issues/${number}/comments`), login);
    if (!waiting.includes('claude')) await sendTask(env, number, FIX, null, 'code', 'claude');
  } else {
    const body = `${FIX}\n<!-- studio-branch:${branch} -->`;
    const title = `[task] ${quiet(`PR #${pr.number} ঠিক করা: ${pr.title}`.slice(0, 80))}`;
    number = (await ghJson(env, '/issues', { method: 'POST', body: JSON.stringify({ title, body }) })).number;
  }
  const note = `<!-- studio-fix-pc:${pr.head.sha} task:${number} -->\nPC-র Claude-কে দেওয়া হয়েছে: চ্যাট #${number}। অন্য Claude চ্যাট এই কাজে হাত দেবে না।`;
  await ghJson(env, `/issues/${pr.number}/comments`, { method: 'POST', body: JSON.stringify({ body: note }) });
  return number;
}

export async function findTask(env, number) {
  const issue = await ghJson(env, `/issues/${number}`);
  return !issue.pull_request && issue.user.login === owner(env) && isTask(issue) ? issue : null;
}

// Newest first. A chat that goes on after a merge gets another pull request.
async function taskPulls(env, number) {
  const issue = await ghJson(env, `/issues/${number}`);
  const branches = [linkedBranch(issue), `claude/task-${number}`].filter(Boolean);
  const lists = await Promise.all(branches.map((b) => ghJson(env, `/pulls?state=all&head=${owner(env)}:${b}&per_page=30`)));
  return lists.flat().sort((a, b) => b.number - a.number);
}

export async function taskPr(env, number) {
  const list = await taskPulls(env, number);
  return list.length ? ghJson(env, `/pulls/${list[0].number}`) : null;
}

export async function readTask(env, issue) {
  const [comments, pr, pulls] = await Promise.all([ghAll(env, `/issues/${issue.number}/comments`), taskPr(env, issue.number), taskPulls(env, issue.number)]);
  const merges = pulls.filter((p) => p.merged_at).map((p) => ({ number: p.number, at: p.merged_at }));
  const { messages, waiting, working, latest } = taskState(issue, comments, owner(env));
  if (pr) {
    // The PR's own first message repeats the task, so it is left out.
    messages.push(...(await readChat(env, pr)).slice(1).map((m) => ({ ...m, pr: true })));
    messages.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }
  return { number: issue.number, title: issue.title.slice(7), open: issue.state === 'open', working, waiting, asked: latest, messages, merges, pr };
}

// The marker answers the request, so the PC ends that work and does not start it again.
export async function stopTask(env, number, issue, who) {
  const { waiting, latest } = taskState(issue, await ghAll(env, `/issues/${number}/comments`), owner(env));
  if (!waiting.includes(who)) return false;
  const mark = who === 'claude' ? 'task-stopped' : `${who}-chat-stopped`;
  await ghJson(env, `/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body: `<!-- ${mark}:${latest[who]} -->` }) });
  return true;
}

export const sendTask = (env, number, text, image, mode, who, audit) => sendChat(env, number, compose(text, mode, who, image, audit));

export const closeIssue = (env, number) =>
  ghJson(env, `/issues/${number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) });

// What Home tells about a chat: who still works, who spoke last, and whether the owner has to allow something.
async function chatState(env, issue) {
  const comments = issue.comments ? await ghAll(env, `/issues/${issue.number}/comments`) : [];
  const { messages, waiting, latest } = taskState(issue, comments, owner(env));
  const last = messages.at(-1);
  return {
    waiting,
    who: Object.keys(latest),
    last: last.who,
    note: !!last.note,
    ask: !waiting.length && !!env.STUDIO_DB_URL && !!env.NEWS && needsData(messages),
  };
}

// The group list: open tasks and open pull requests, a task and its PR as one row.
export async function listChats(env) {
  const [issues, pulls] = await Promise.all([
    ownerIssues(env),
    ghJson(env, '/pulls?state=open&sort=updated&direction=desc&per_page=8'),
  ]);
  const open = issues.filter((i) => isTask(i) && i.state === 'open').sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  // Twelve chats and eight pull requests stay under the Workers subrequest limit.
  const [prs, chats] = await Promise.all([
    Promise.all(pulls.map((p) => reviewPr(env, p))),
    Promise.all(open.slice(0, 12).map((i) => chatState(env, i).catch(() => null))),
  ]);
  const rows = open.map((i, at) => ({
    type: 'task', id: i.number, title: i.title.slice(7), at: i.updated_at,
    chat: chats[at] || null,
    pr: prs.find((p) => ownsBranch(i, p.ref)) || null,
  }));
  const used = new Set(rows.map((r) => r.pr?.number));
  for (const p of prs.filter((x) => !used.has(x.number))) rows.push({ type: 'pr', id: p.number, title: p.title, at: p.at, pr: p });
  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
