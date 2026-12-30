import { ownerIssues } from './settings.js';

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

export async function pcStatus(env) {
  const issue = (await ownerIssues(env)).find((i) => i.title === '[setting] pc-status');
  return readBeat(issue?.body || '');
}
