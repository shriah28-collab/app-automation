import { readUpdates } from './updates.js';
import { fixesAudit, handedChats, taskOfBranch } from './tasks.js';
import { gh, ghJson, ghAll, reviewPr, isOwn, searchOwn } from './github.js';

// The switch is an issue only the owner can have created: open means on.
const TITLE = '[setting] auto-merge';

// The owner merges money, database and permission changes himself, and the PC script, which runs on his PC by itself. These lean towards holding back.
const PATHS =
  /\.sql$|^(supabase|drizzle|scripts|android|agent|\.github)\/|(^|\/)(package(-lock)?\.json|bun\.lockb?|AGENTS\.md|\.env[^/]*|[^/]*config[^/]*|[^/]*\.(server|functions)\.[jt]sx?)$|auth|permission|rba|role|vault|zatca|invoice|vat|tax|payment|ledger|balance|salary|wallet|price|cost|profit|account|cash|expense|purchase|sale|stock|backup|restore|wipe|delete|integrations\//i;
const LINES =
  /price|amount|total|subtotal|vat|tax|balance|salary|cost|profit|paid|payable|due|discount|qty|quantity|halala|permission|role|rba|admin|auth|password|token|secret|supabase|\.(rpc|from|insert|update|upsert|delete)\(/i;

export function holdReason(files, total = files.length) {
  if (!files.length || total > files.length) return 'সব ফাইল পড়া যায়নি';
  // A mockup is only for looking at, so it waits for the owner's OK.
  if (files.some((f) => f.filename.startsWith('public/mockups/'))) return 'মকআপ আছে, আপনি OK দিলে Merge হবে';
  for (const f of files) {
    const names = [f.filename, f.previous_filename].filter(Boolean);
    if (names.some((n) => PATHS.test(n))) return `সংবেদনশীল ফাইল: ${f.filename}`;
    // Without a patch (binary or too large) the change cannot be checked.
    if (typeof f.patch !== 'string') return `ফাইল যাচাই করা যায়নি: ${f.filename}`;
    if (f.patch.split('\n').some((l) => /^[+-]/.test(l) && LINES.test(l))) {
      return `টাকা, ডেটাবেস বা পারমিশনের কোড থাকতে পারে: ${f.filename}`;
    }
  }
  return '';
}

export async function prHold(env, pr) {
  const reason = holdReason(await ghAll(env, `/pulls/${pr.number}/files`), pr.changed_files);
  if (reason) return reason;
  const task = taskOfBranch(pr.head.ref);
  for (const chat of task ? [task] : await handedChats(env, pr.number)) {
    if (await fixesAudit(env, chat)) return 'অডিটের পর AI নিজে ঠিক করেছে, আপনি দেখে Merge করবেন';
  }
  return '';
}

const owner = (env) => env.TARGET_REPO.split('/')[0];

// There can be more than one switch issue, so all of them count.
async function switches(env, title, state = 'all') {
  const issues = await ghAll(env, '/issues', `state=${state}&creator=${owner(env)}`);
  return issues.filter((i) => !i.pull_request && i.user.login === owner(env) && i.title === title);
}

// Only open issues are read, so a long history does not use up the subrequest limit.
const isOpen = async (env, title) => (await switches(env, title, 'open')).some((i) => i.state === 'open');

export const autoOn = (env) => isOpen(env, TITLE);

// One project can stay out. That issue lives in the project itself, so no private name shows up elsewhere.
const OFF = '[setting] auto-merge-off';
export const projectOn = async (env) => !(await isOpen(env, OFF));
export const setProject = (env, on) => setSwitch(env, OFF, !on, 'App Automation: while this issue is open, auto merge skips this repository.');

// Whether auto merge really works for a project: the main switch and its own.
export async function autoFor(main, env) {
  const [all, own] = await Promise.all([autoOn(main), projectOn(env)]);
  return all && own;
}

export const setAuto = (env, on) => setSwitch(env, TITLE, on, 'App Automation: while this issue is open, auto merge is on.');

// What the owner's own Merge button waits for in a project: every review, one review, or only the code.
// Auto merge does not look at this and always waits for every review.
const RULES = ['all', 'one', 'code'];
const ruleKey = (env) => `merge-rule:${env.TARGET_REPO}`;
export async function mergeRule(env) {
  const rule = await env.NEWS?.get(ruleKey(env)).catch(() => null);
  return RULES.includes(rule) ? rule : 'all';
}
export async function setMergeRule(env, rule) {
  if (!env.NEWS || !RULES.includes(rule)) return false;
  await env.NEWS.put(ruleKey(env), rule);
  return true;
}

async function setSwitch(env, title, on, body) {
  const all = await switches(env, title);
  const set = (i, state) => ghJson(env, `/issues/${i.number}`, { method: 'PATCH', body: JSON.stringify({ state }) });
  if (!on) {
    await Promise.all(all.filter((i) => i.state === 'open').map((i) => set(i, 'closed')));
  } else if (all.length) {
    await set(all[0], 'open');
  } else {
    await ghJson(env, '/issues', {
      method: 'POST',
      body: JSON.stringify({ title, body }),
    });
  }
}

// Eight per run stays under the Workers subrequest limit; later runs take the next eight.
export function batch(list, now, size = 8) {
  const pages = Math.ceil(list.length / size);
  const start = pages ? (Math.floor(now / 120000) % pages) * size : 0;
  return list.slice(start, start + size);
}

// One switch, in the main repository, covers every repository. One merge per run,
// so the next one is checked again against the new base.
// GitHub shows the same account either way, so the studio notes who pressed Merge: 'you' or 'auto'.
// One key for each pull request, so two merges never overwrite each other. The name is kept as metadata too,
// so that history reads them all with one list call.
const mergedKey = (repo, number = '') => `merged:${repo}#${number}`;
export const mergedBy = async (env, repo, number) => (await env.NEWS?.get(mergedKey(repo, number)).catch(() => null)) || '';
export async function mergedIn(env, repo) {
  const list = await env.NEWS?.list({ prefix: mergedKey(repo) }).catch(() => null);
  return Object.fromEntries((list?.keys || []).map((k) => [k.name.slice(mergedKey(repo).length), k.metadata?.by]));
}
// The note is only a label, so a failed write must not look like a failed merge.
export async function markMerged(env, repo, number, by) {
  await env.NEWS?.put(mergedKey(repo, number), by, { metadata: { by } }).catch(() => {});
}

export async function autoMerge(env, now = Date.now()) {
  if (!(await autoOn(env))) return null;
  const open = await searchOwn(env, 'is:pr is:open draft:false');
  // Four per run, because every repository costs its own calls.
  for (const item of batch(open, now, 4)) {
    const at = { ...env, TARGET_REPO: item.repo };
    const pr = await ghJson(at, `/pulls/${item.number}`);
    if (!isOwn(at, pr) || pr.draft || pr.state !== 'open' || pr.base.ref !== pr.base.repo.default_branch) continue;
    if ((await reviewPr(at, pr)).verdict !== 'pass') continue;
    if (await prHold(at, pr)) continue;
    // "Stop" in the project's update chat also holds what that session made (its branches are claude/..., not a task).
    if (pr.head.ref?.startsWith('claude/') && !taskOfBranch(pr.head.ref) && (await readUpdates(at)).stopped) continue;
    if (!(await projectOn(at))) continue;
    const res = await gh(at, `/pulls/${pr.number}/merge`, { method: 'PUT', body: JSON.stringify({ sha: pr.head.sha }) });
    if (!res.ok) continue;
    await markMerged(env, item.repo, pr.number, 'auto');
    return pr.number;
  }
  return null;
}
