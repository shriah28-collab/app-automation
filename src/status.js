import { ownerIssues } from './settings.js';

// The PC script writes the time into this issue every minute.
export function readBeat(body = '', now = Date.now()) {
  const [time, claude, key, data] = body.trim().split(/\s+/);
  return {
    online: now - Date.parse(time) < 5 * 60000,
    claude: claude === 'claude=1',
    keyHash: key?.match(/^key=([0-9a-f]{64})$/)?.[1] || '',
    data: data === 'data=1',
  };
}

export async function pcStatus(env) {
  const issue = (await ownerIssues(env)).find((i) => i.title === '[setting] pc-status');
  return readBeat(issue?.body || '');
}
