import { ghAll, ghJson, clean } from './github.js';
import { owner, ownerIssues } from './settings.js';
import { quiet } from './tasks.js';

// One chat per project for a Claude session working outside the studio (claude.ai).
// It is an issue without the [task] prefix, so the PC never answers it. CLAUDE.md tells the session how to use it.
export const TITLE = '[update] Claude App Update';
const MARK = /^<!-- update:(claude|me|stop|go) -->/;
const SWITCHED = { stop: 'থামাতে বললাম।', go: 'আবার চালু করতে বললাম।' };

const find = async (env) => (await ownerIssues(env)).find((i) => i.title === TITLE);

export function updateState(comments, login) {
  const messages = [];
  let stopped = false;
  for (const c of comments) {
    const kind = c.user.login === login && c.body?.match(MARK)?.[1];
    if (!kind) continue;
    if (SWITCHED[kind]) stopped = kind === 'stop';
    const text = SWITCHED[kind] || clean(c.body);
    if (text) messages.push({ who: kind === 'claude' ? 'claude' : 'me', text, at: c.created_at });
  }
  return { messages, stopped };
}

export async function readUpdates(env) {
  const issue = await find(env);
  return updateState(issue?.comments ? await ghAll(env, `/issues/${issue.number}/comments`) : [], owner(env));
}

export async function sendUpdate(env, kind, text = '') {
  const issue = (await find(env)) || (await ghJson(env, '/issues', { method: 'POST', body: JSON.stringify({ title: TITLE, body: 'App Automation: updates from a Claude session, and the owner\'s notes to it.' }) }));
  await ghJson(env, `/issues/${issue.number}/comments`, { method: 'POST', body: JSON.stringify({ body: `<!-- update:${kind} -->\n${quiet(text)}` }) });
}
