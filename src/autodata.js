import { ghAll, ghJson } from './github.js';
import { owner } from './settings.js';
import { findTask, taskState } from './tasks.js';
import { DATA_MARK, giveGrant } from './data.js';

// Off unless the owner turns it on, per project. Then permission is given only after an AI has asked for data.
const AUTO = '<!-- studio-autodata -->';
// How often in a row one typed message of the owner may lead to live data without a tap.
const LIMIT = 2;
const read = async (env) => (await env.NEWS?.get('autodata', 'json')) || {};
export const autoDataOn = async (env) => Boolean((await read(env))[env.TARGET_REPO]);

export async function setAutoData(env, on) {
  if (!env.NEWS) return false;
  const all = await read(env);
  if (on) all[env.TARGET_REPO] = true;
  else delete all[env.TARGET_REPO];
  await env.NEWS.put('autodata', JSON.stringify(all));
  return true;
}

// Permission is a message in the chat, so the owner always sees it was given.
export async function grantData(env, number, note) {
  const body = `<!-- studio-msg -->\n${DATA_MARK}\n${note}`;
  const made = await ghJson(env, `/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body }) });
  await giveGrant(env, number, made.id);
}

// The PC calls this when an AI has finished in a chat.
export async function autoData(env, number) {
  if (!env.STUDIO_DB_URL || !(await autoDataOn(env))) return false;
  const issue = await findTask(env, number);
  if (!issue || issue.state !== 'open') return false;
  const comments = await ghAll(env, `/issues/${number}/comments`);
  const { messages, waiting } = taskState(issue, comments, owner(env));
  // Someone still works, or nobody asked. An audit that goes on by itself must not be cut off.
  const last = messages.findLastIndex((m) => m.who === 'me');
  if (waiting.length || !messages.slice(last + 1).some((m) => m.text.includes('[[NEED-DATA]]'))) return false;
  const own = comments.filter((c) => c.user?.login === owner(env) && c.body.startsWith('<!-- studio-msg -->'));
  const typed = own.findLastIndex((c) => !/<!-- studio-(data|autofix:|auditfix |step:)/.test(c.body));
  const since = own.slice(typed + 1);
  if (since.filter((c) => c.body.includes(AUTO)).length >= LIMIT) return false;
  const request = (typed < 0 ? issue.body : own[typed].body) || '';
  if (since.some((c) => /<!-- studio-(auditfix |step:)/.test(c.body)) || /<!-- studio-(part:|loop )/.test(request)) return false;
  // After Stop nothing goes on until the owner writes.
  const from = typed < 0 ? 0 : own[typed].id;
  if (comments.some((c) => c.id > from && c.user?.login === owner(env) && /^<!-- (task|codex-chat|agy-chat)-stopped:/.test(c.body))) return false;
  await grantData(env, number, `${AUTO}\nআপনার অটো অনুমতি চালু, তাই ডেটা দেখার অনুমতি দেওয়া হলো।`);
  return true;
}
