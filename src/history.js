import { ghAll, searchOwn } from './github.js';
import { owner, ownerIssues } from './settings.js';
import { isTask, targets, taskOfBranch } from './tasks.js';

// Finds a task by its name in every project. An empty repo means the main one.
export async function searchTasks(env, text) {
  // Without quotes and colons the text cannot change the search itself.
  const q = String(text || '').replace(/["\\:]/g, ' ').trim().slice(0, 80);
  if (!q) return [];
  const found = await searchOwn(env, `is:issue in:title "${q}"`);
  return found.filter(isTask).map((i) => ({
    id: i.number, title: i.title.slice(7), at: i.updated_at, open: i.state === 'open',
    repo: i.repo === env.TARGET_REPO ? '' : i.repo, name: i.repo.split('/')[1],
  }));
}

// The newest open chats of every project, for Home. The project worked on last comes first. An empty repo means the main one.
export async function latestChats(env, each = 3) {
  const projects = new Map();
  const open = (await searchOwn(env, 'is:issue is:open')).filter(isTask).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  for (const i of open) {
    if (!projects.has(i.repo)) projects.set(i.repo, { repo: i.repo === env.TARGET_REPO ? '' : i.repo, name: i.repo.split('/')[1], chats: [] });
    const { chats } = projects.get(i.repo);
    if (chats.length < each) chats.push({ id: i.number, title: i.title.slice(7), at: i.updated_at });
  }
  return [...projects.values()];
}

// One row per task or pull request: what was asked and whether it went live.
export function history(issues, pulls, login) {
  const own = pulls.filter((p) => p.user.login === login);
  const stateOf = (pr) => (pr.merged_at ? 'live' : pr.state === 'open' ? 'merge' : 'cancelled');
  const used = new Set();
  const rows = issues.filter(isTask).map((i) => {
    // The newest pull request of the chat tells where its work stands.
    const prs = own.filter((p) => taskOfBranch(p.head.ref) === i.number).sort((a, b) => b.number - a.number);
    prs.forEach((p) => used.add(p.number));
    return {
      type: 'task', id: i.number, title: i.title.slice(7), at: i.updated_at,
      state: prs.length ? stateOf(prs[0]) : i.state === 'open' ? 'chat' : 'closed',
      pr: prs[0]?.number || null,
      who: targets(i.body || ''),
    };
  });
  for (const p of own.filter((x) => !used.has(x.number))) {
    rows.push({ type: 'pr', id: p.number, title: p.title, at: p.merged_at || p.closed_at || p.updated_at, state: stateOf(p), pr: p.number, who: ['claude'] });
  }
  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 1000);
}

export async function listHistory(env) {
  const [issues, pulls] = await Promise.all([
    ownerIssues(env),
    ghAll(env, '/pulls', 'state=all'),
  ]);
  return history(issues, pulls, owner(env));
}
