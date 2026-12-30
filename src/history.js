import { ghJson } from './github.js';
import { owner, ownerIssues } from './settings.js';
import { isTask, taskOfBranch } from './tasks.js';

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
    };
  });
  for (const p of own.filter((x) => !used.has(x.number))) {
    rows.push({ type: 'pr', id: p.number, title: p.title, at: p.merged_at || p.closed_at || p.updated_at, state: stateOf(p), pr: p.number });
  }
  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 60);
}

export async function listHistory(env) {
  const [issues, pulls] = await Promise.all([
    ownerIssues(env),
    ghJson(env, '/pulls?state=all&sort=updated&direction=desc&per_page=100'),
  ]);
  return history(issues, pulls, owner(env));
}
