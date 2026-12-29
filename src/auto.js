import { gh, ghJson, ghAll, reviewPr, isOwn } from './github.js';
import { closeIssue, taskOfBranch } from './tasks.js';

// The switch is an issue only the owner can have created: open means on.
const TITLE = '[setting] auto-merge';

// The owner merges money, database and permission changes himself. These lean towards holding back.
const PATHS =
  /\.sql$|^(supabase|drizzle|scripts|android|\.github)\/|(^|\/)(package(-lock)?\.json|bun\.lockb?|AGENTS\.md|\.env[^/]*|[^/]*config[^/]*|[^/]*\.(server|functions)\.[jt]sx?)$|auth|permission|rba|role|vault|zatca|invoice|vat|tax|payment|ledger|balance|salary|wallet|price|cost|profit|account|cash|expense|purchase|sale|stock|backup|restore|wipe|delete|integrations\//i;
const LINES =
  /price|amount|total|subtotal|vat|tax|balance|salary|cost|profit|paid|payable|due|discount|qty|quantity|halala|permission|role|rba|admin|auth|password|token|secret|supabase|\.(rpc|from|insert|update|upsert|delete)\(/i;

export function holdReason(files, total = files.length) {
  if (!files.length || total > files.length) return 'সব ফাইল পড়া যায়নি';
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

export const prHold = async (env, pr) => holdReason(await ghAll(env, `/pulls/${pr.number}/files`), pr.changed_files);

const owner = (env) => env.TARGET_REPO.split('/')[0];

// There can be more than one switch issue, so all of them count.
async function switches(env) {
  const issues = await ghAll(env, '/issues', `state=all&creator=${owner(env)}`);
  return issues.filter((i) => !i.pull_request && i.user.login === owner(env) && i.title === TITLE);
}

export const autoOn = async (env) => (await switches(env)).some((i) => i.state === 'open');

export async function setAuto(env, on) {
  const all = await switches(env);
  const set = (i, state) => ghJson(env, `/issues/${i.number}`, { method: 'PATCH', body: JSON.stringify({ state }) });
  if (!on) {
    await Promise.all(all.filter((i) => i.state === 'open').map((i) => set(i, 'closed')));
  } else if (all.length) {
    await set(all[0], 'open');
  } else {
    await ghJson(env, '/issues', {
      method: 'POST',
      body: JSON.stringify({ title: TITLE, body: 'App Automation: while this issue is open, auto merge is on.' }),
    });
  }
}

// Eight per run stays under the Workers subrequest limit; later runs take the next eight.
export function batch(list, now, size = 8) {
  const pages = Math.ceil(list.length / size);
  const start = pages ? (Math.floor(now / 120000) % pages) * size : 0;
  return list.slice(start, start + size);
}

// One merge per run, so the next one is checked again against the new base.
export async function autoMerge(env, now = Date.now()) {
  if (!(await autoOn(env))) return null;
  const repo = await ghJson(env, '');
  const all = await ghAll(env, '/pulls', `state=open&base=${encodeURIComponent(repo.default_branch)}`);
  for (const item of batch(all.filter((p) => isOwn(env, p) && !p.draft), now)) {
    if ((await reviewPr(env, item)).verdict !== 'pass') continue;
    // The list has no changed_files count.
    const pr = await ghJson(env, `/pulls/${item.number}`);
    if (pr.head.sha !== item.head.sha || pr.base.ref !== repo.default_branch) continue;
    if (await prHold(env, pr)) continue;
    const res = await gh(env, `/pulls/${pr.number}/merge`, { method: 'PUT', body: JSON.stringify({ sha: pr.head.sha }) });
    if (!res.ok) continue;
    const task = taskOfBranch(pr.head.ref);
    if (task) await closeIssue(env, task);
    return pr.number;
  }
  return null;
}
