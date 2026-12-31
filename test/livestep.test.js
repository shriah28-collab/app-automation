import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Live, readLive, saveLive } from '../src/live.js';

test('what Claude is doing is kept even before it has written anything', async () => {
  const chats = new Map();
  const env = { LIVE: { idFromName: (n) => n, get: (n) => chats.get(n) || chats.set(n, ((o) => ({ fetch: (url, init) => o.fetch(new Request(url, init)) }))(new Live())).get(n) } };
  await saveLive(env, 'me/app', 5, { who: 'claude', req: 9, text: '', step: 'Read a.js' });
  assert.deepEqual(await readLive(env, 'me/app', 5), { claude: { req: 9, text: '', step: 'Read a.js' } });
  await saveLive(env, 'me/app', 5, { who: 'claude', req: 9, text: '' });
  assert.deepEqual(await readLive(env, 'me/app', 5), {});
});

test('the steps of Claude are put into words, the newest marked as going on', () => {
  const page = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const [code] = page.match(/function stepText\([\s\S]*?\n\}/);
  const stepText = new Function('t', `${code}; return stepText;`)((bn, en) => en);
  assert.equal(stepText('Read a.js\nGrep\nEdit b.js'), '✓ Reading a.js\n✓ Searching the code\n▶ Editing b.js…');
  assert.equal(stepText('Browser navigate\nBrowser snapshot'), '✓ Opening the page\n▶ Looking at the page…');
  assert.equal(stepText(), '');
});

test('the PC puts the tool use of Codex and Agy into the same short steps', async () => {
  const { spawnSync } = await import('node:child_process');
  const script = readFileSync(new URL('../agent/agy-review.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
  const [code] = script.match(/function Get-AgentStep[\s\S]*?\n\}/);
  const run = `${code}
$c = '{"type":"item.started","item":{"type":"command_execution","command":"powershell.exe -Command Get-Content src/a.js"}}' | ConvertFrom-Json
$a = '{"event":"step_update","step_update":{"state":"ACTIVE","step_type":"tool","tool_name":"read_file","tool_info":{"parameters":{"Path":"C:\\\\x\\\\b.txt"}}}}' | ConvertFrom-Json
$f = '{"type":"item.completed","item":{"type":"file_change","changes":[{"path":"src/c.js"}]}}' | ConvertFrom-Json
(Get-AgentStep 'codex' $c) + '|' + (Get-AgentStep 'codex' $f) + '|' + (Get-AgentStep 'agy' $a)`;
  const ran = spawnSync('pwsh', ['-NoProfile', '-Command', run], { encoding: 'utf8' });
  // Not every computer has PowerShell 7.
  if (!ran.error) assert.equal(ran.stdout.trim(), 'Run a.js|Edit c.js|Read b.txt', ran.stderr);
});
