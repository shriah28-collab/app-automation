import { ghAll } from './github.js';

export const owner = (env) => env.TARGET_REPO.split('/')[0];

// Only the owner can have created these, so a stranger's issue never counts.
export async function ownerIssues(env) {
  const issues = await ghAll(env, '/issues', `state=all&creator=${owner(env)}`);
  return issues.filter((i) => !i.pull_request && i.user.login === owner(env));
}
