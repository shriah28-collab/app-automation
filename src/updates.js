import { ghAll, ghJson, clean } from './github.js';
import { owner, ownerIssues } from './settings.js';
import { quiet } from './tasks.js';

// One chat per project for a Claude session working outside the studio (claude.ai).
// It is an issue without the [task] prefix, so the PC never answers it. CLAUDE.md tells the session how to use it.
export const TITLE = '[update] Claude App Update';
const MARK = /^<!-- update:(claude|me|stop|go) -->/;
const SWITCHED = { stop: 'থামাতে বললাম।', go: 'আবার চালু করতে বললাম।' };

// Two first notes sent at once can open two issues, so all of them count: a "stop" must never get lost.
const find = async (env) => (await ownerIssues(env)).filter((i) => i.title === TITLE).sort((a, b) => a.number - b.number);

export function updateState(comments, login) {
  const messages = [];
  let stopped = false;
  for (const c of comments) {
    const kind = c.user.login === login && c.body?.match(MARK)?.[1];
    if (!kind) continue;
    if (SWITCHED[kind]) stopped = kind === 'stop';
    const text = SWITCHED[kind] || clean(c.body);
    // A hand-over receipt names the note it took, by that note's comment id: ids only grow, times repeat.
    const handed = c.body.match(/<!-- handed:(\d+) -->/)?.[1];
    if (text) messages.push({ who: kind === 'claude' ? 'claude' : 'me', text, id: c.id, at: c.created_at, ...((SWITCHED[kind] || handed) && { note: true }), ...(handed && { handed: Number(handed) }) });
  }
  return { messages, stopped };
}

export async function readUpdates(env) {
  const lists = await Promise.all((await find(env)).filter((i) => i.comments).map((i) => ghAll(env, `/issues/${i.number}/comments`)));
  // Times are whole seconds, so the comment id settles which of a stop and a go came last.
  const comments = lists.flat().sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id);
  return updateState(comments, owner(env));
}

export async function sendUpdate(env, kind, text = '') {
  const issue = (await find(env))[0] || (await ghJson(env, '/issues', { method: 'POST', body: JSON.stringify({ title: TITLE, body: 'App Automation: updates from a Claude session, and the owner\'s notes to it.' }) }));
  await ghJson(env, `/issues/${issue.number}/comments`, { method: 'POST', body: JSON.stringify({ body: `<!-- update:${kind} -->\n${quiet(text)}` }) });
}
