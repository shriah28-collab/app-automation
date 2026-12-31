import { ownerIssues } from './settings.js';
import { searchOwn } from './github.js';

// The PC script writes the time into this issue every minute.
export function readBeat(body = '', now = Date.now()) {
  const [time, claude, key, data, ...more] = body.trim().split(/\s+/);
  // Only a newer PC script tells how many jobs run, and which.
  const jobs = more.map((w) => w.match(/^jobs=(\d+)\/(\d+)$/)).find(Boolean);
  const run = more.find((w) => w.startsWith('run='));
  return {
    ...(jobs && { jobs: { busy: Number(jobs[1]), max: Number(jobs[2]) } }),
    ...(run && { run: run.slice(4).split(',').filter(Boolean) }),
    online: now - Date.parse(time) < 5 * 60000,
    claude: claude === 'claude=1',
    keyHash: key?.match(/^key=([0-9a-f]{64})$/)?.[1] || '',
    data: data === 'data=1',
  };
}

// The status issue can be public, so a job is published only as a short hash. agent/agy-review.ps1 makes the same one.
export async function jobTag(repo, number, kind) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${repo}|${number}|${kind}`.toLowerCase()));
  return [...new Uint8Array(bytes)].slice(0, 6).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Where the PC stands with a job: 'run', 'queue', 'off', or '' when an older script does not tell.
export async function stage(pc, repo, number, kind) {
  if (!pc.online) return 'off';
  if (!pc.run) return '';
  return pc.run.includes(await jobTag(repo, number, kind)) ? 'run' : 'queue';
}

// Which work holds Agy now. The PC tells only hashes, so every open item of the owner is tried against them.
export async function agyHolder(pc, items) {
  for (const i of items) {
    const kinds = i.pull_request ? ['review'] : [i.title.startsWith('[audit:') ? 'audit' : 'agy'];
    for (const kind of kinds) {
      if (pc.run.includes(await jobTag(i.repo, i.number, kind))) return { project: i.repo.split('/')[1], number: i.number, kind };
    }
  }
  return null;
}

// A failed search only leaves the plain waiting text.
export const agyBusy = (env, pc) => searchOwn(env, 'is:open').then((items) => agyHolder(pc, items)).catch(() => null);

export async function pcStatus(env) {
  const issue = (await ownerIssues(env)).find((i) => i.title === '[setting] pc-status');
  return readBeat(issue?.body || '');
}
