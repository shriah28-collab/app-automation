import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { compose, targets, modeOf, taskState } from '../src/tasks.js';
import { holdReason, prHold } from '../src/auto.js';
import { toMessage } from '../src/chat.js';

test('the Mode button picks the AI and the work, and a typed name comes first', () => {
  assert.equal(compose('fix it', 'code', 'claude'), 'fix it');
  assert.deepEqual(targets(compose('a plan', 'plan', 'agy')), ['agy']);
  assert.equal(modeOf(compose('a plan', 'plan', 'agy')), 'plan');
  assert.deepEqual(targets(compose('@codex look', 'audit', 'agy')), ['codex']);
  assert.equal(modeOf(compose('x', 'other', 'nobody')), undefined);
  assert.equal(modeOf(compose('build', 'code', 'codex')), 'code');
  assert.equal(modeOf(compose('@codex check', 'code', 'claude')), undefined);
  assert.deepEqual(targets(compose('ideas', 'plan', ['agy', 'claude', 'codex'])), ['claude', 'codex', 'agy']);
  assert.deepEqual(targets(compose('check', 'audit', ['codex', 'agy'])), ['codex', 'agy']);
  assert.deepEqual(targets(compose('build', 'code', ['codex', 'agy'])), ['codex']);
  assert.equal(compose('ideas', 'plan', ['claude']), 'ideas\n<!-- studio-mode:plan -->');
  const issue = { body: compose('draw', 'mockup', 'codex'), created_at: '2026-01-01T00:00:00Z' };
  const state = taskState(issue, [], 'me');
  assert.deepEqual(state.waiting, ['codex']);
  assert.equal(state.messages[0].mode, 'mockup');
  assert.ok(!state.messages[0].text.includes('studio-mode'));
});

test('trying a page out goes to Claude, who only reads, and the others get no such mode', () => {
  const body = compose('open the page', 'test', ['codex', 'agy']);
  assert.deepEqual(targets(body), ['claude']);
  assert.equal(modeOf(body), 'test');
  const script = readFileSync(new URL('../agent/agy-review.ps1', import.meta.url), 'utf8');
  assert.match(script, /--tools \$tools @allow --permission-mode /);
  const code = ['Get-Targets', 'Test-Marker', 'Get-Pending'].map((name) => script.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}`))[0]).join('\n');
  const data = Buffer.from(JSON.stringify([body, compose('@codex @claude look', 'test')].map((b) => ({ body: b })))).toString('base64');
  const run = `${code}
$claudeDone = @('done'); $chatDone = @('done')
$tasks = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json
$got = foreach ($task in $tasks) { foreach ($w in @(Get-Pending $task @())) { "$($w.who):$($w.mode):$($w.writes)" } }
$got -join '|'`;
  const ran = spawnSync('pwsh', ['-NoProfile', '-Command', run], { encoding: 'utf8' });
  // Not every computer has PowerShell 7.
  if (!ran.error) assert.equal(ran.stdout.trim(), 'claude:test:False|claude:test:False|codex::False', ran.stderr);
});

test('what the PC writes after a failed test shows in Bangla', () => {
  const at = '2026-01-01T00:00:00Z';
  const comments = [
    { id: 5, user: { login: 'me' }, created_at: at, body: '<!-- studio-msg -->\n<!-- studio-autofix:abc -->\nThe automatic tests failed.' },
    { id: 6, user: { login: 'me' }, created_at: at, body: '<!-- task-part -->\n<!-- studio-autofix-stop -->\nStill failing.' },
  ];
  const { messages, waiting } = taskState({ body: 'x', created_at: at }, comments, 'me');
  assert.match(messages[1].text, /টেস্ট ফেল করেছে/);
  assert.match(messages[2].text, /তিনবার চেষ্টার পরও/);
  assert.deepEqual(waiting, ['claude']);
});

test('an audit tells the PC how it goes on, and the chat shows it in Bangla', () => {
  const at = '2026-01-01T00:00:00Z';
  const body = compose('check all', 'audit', ['codex', 'agy'], null, { fix: true, parts: ['Money', 'a --> @codex b'] });
  assert.match(body, /<!-- studio-loop -->/);
  assert.equal([...body.matchAll(/<!-- studio-part:(.+?) -->/g)].length, 2);
  assert.deepEqual(targets(body), ['codex', 'agy']);
  assert.doesNotMatch(compose('x', 'plan', 'agy', null, { fix: true }), /studio-loop/);
  assert.equal(compose('x', 'audit', 'claude'), 'x\n<!-- studio-mode:audit -->');
  const c = (id, text) => ({ id, user: { login: 'me' }, created_at: at, body: text });
  const { messages, waiting } = taskState({ body, created_at: at }, [
    c(1, '<!-- studio-msg -->\n<!-- studio-step:2/2 -->\n<!-- studio-mode:audit -->\n<!-- studio-part:Stock -->\n@\u2060codex The next part.'),
    c(2, '<!-- codex-chat-done:1 -->'),
    c(3, '<!-- studio-msg -->\n<!-- studio-autofix:abc:review -->\nThe review failed.'),
    c(4, '<!-- task-part -->\n<!-- studio-audit-end:done:3:5:2 -->\nThe audit is finished.'),
  ], 'me');
  assert.match(messages[0].text, /প্রথমে: Money/);
  assert.equal(messages[1].text, 'অডিটের 2/2 নম্বর অংশ: Stock');
  assert.match(messages[2].text, /^রিভিউ ফেল/);
  assert.match(messages[3].text, /গুরুতর 3, মাঝারি 5, ছোট 2/);
  assert.deepEqual(waiting.sort(), ['agy', 'claude']);
});

test('code from an audit that fixes by itself waits for the owner', async (t) => {
  let issueBody = 'x';
  t.mock.method(globalThis, 'fetch', async (url) => {
    const { pathname } = new URL(url);
    if (pathname.endsWith('/files')) return Response.json([{ filename: 'src/x.js', patch: '+x' }]);
    if (pathname.endsWith('/comments')) return Response.json([{ user: { login: 'stranger' }, body: '<!-- studio-loop -->' }]);
    return Response.json({ number: 5, user: { login: 'me' }, body: issueBody });
  });
  const pr = { number: 9, changed_files: 1, head: { ref: 'claude/task-5' } };
  assert.deepEqual(await prHold({ TARGET_REPO: 'me/night' }, pr), { hold: '', both: '' });
  issueBody = 'x\n<!-- studio-loop -->';
  assert.match((await prHold({ TARGET_REPO: 'me/night' }, pr)).hold, /অডিট/);
  // With the switch for sensitive changes on, both reviews have to pass instead.
  const both = await prHold({ TARGET_REPO: 'me/night', NEWS: { get: async () => 'on' } }, pr);
  assert.equal(both.hold, '');
  assert.match(both.both, /অডিট/);
});

test('the PC takes an audit from part to fix to the next part and ends it', () => {
  const script = readFileSync(new URL('../agent/agy-review.ps1', import.meta.url), 'utf8');
  const code = ['Get-Targets', 'Get-AuditNext'].map((name) => script.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}`))[0]).join('\n');
  const start = '@codex all\n<!-- studio-mode:audit -->\n<!-- studio-loop -->\n<!-- studio-part:A -->\n<!-- studio-part:B -->';
  const high = '<!-- codex-chat-part:0 -->\n**HIGH:** a.js:1 broken';
  const fix = '<!-- studio-msg -->\n<!-- studio-auditfix -->\nfix';
  const step = '<!-- studio-msg -->\n<!-- studio-step:2/2 -->\n<!-- studio-part:B -->\n@codex next';
  const found = [high, '<!-- codex-chat-done:0 -->'];
  const fixed = [...found, fix, '<!-- task-part -->\nHIGH: fixed', '<!-- task-done:3 -->'];
  // A comment's id is its place in the list, starting at 1.
  const cases = [
    [start, found, 'auditfix '],
    [start, ['<!-- codex-chat-part:0 -->\nLOW: small', '<!-- codex-chat-done:0 -->'], 'step:2/2'],
    [start, ['<!-- codex-chat-part:0 -->\n1. **MEDIUM**: a.js:1 broken', '<!-- codex-chat-done:0 -->'], 'auditfix '],
    [start, ['<!-- codex-chat-part:0 -->\n2 HIGH in all', '<!-- codex-chat-done:0 -->'], 'step:2/2'],
    [start, ['<!-- codex-chat-failed:0 -->'], 'audit-end:failed:0:0:0'],
    [start, fixed, 'step:2/2'],
    [start, [...fixed, step, '<!-- codex-chat-done:6 -->'], 'audit-end:done:1:0:0'],
    [start, [...found, '<!-- task-stopped:0 -->'], ''],
    [start, [...found, '<!-- studio-msg -->\nsomething else', '<!-- task-done:3 -->'], ''],
    ['@codex all\n<!-- studio-mode:audit -->', found, ''],
  ];
  const data = Buffer.from(JSON.stringify(cases.map(([body, list]) => ({ body, own: list.map((b, i) => ({ id: i + 1, body: b })) })))).toString('base64');
  const run = `${code}
$cases = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json
$got = foreach ($c in $cases) { $say = Get-AuditNext $c @($c.own); if ("$say" -match 'studio-(auditfix |step:\\S+|audit-end:\\S+)') { $Matches[1] } else { '' } }
$got -join '|'`;
  const ran = spawnSync('pwsh', ['-NoProfile', '-Command', run], { encoding: 'utf8' });
  // Not every computer has PowerShell 7.
  if (!ran.error) assert.equal(ran.stdout.trim(), cases.map((x) => x[2]).join('|'), ran.stderr);
});

test('stopping any AI keeps the PC from fixing by itself until the owner writes', () => {
  const script = readFileSync(new URL('../agent/agy-review.ps1', import.meta.url), 'utf8');
  const loop = script.match(/function Find-Fixes[\s\S]*?(\$tries = 0\r?\n[\s\S]*?\r?\n {8}\}\r?\n)/)[1];
  const fix = '<!-- studio-msg -->\n<!-- studio-autofix:abc:review -->\nThe review failed.';
  const cases = [
    [['<!-- task-stopped:1 -->'], 'True'],
    [['<!-- codex-chat-stopped:1 -->'], 'True'],
    [['<!-- agy-chat-stopped:1 -->'], 'True'],
    [['<!-- codex-chat-stopped:1 -->', '<!-- studio-msg -->\ngo on'], 'False'],
    [['<!-- codex-chat-done:1 -->', fix], 'False'],
  ];
  const data = Buffer.from(JSON.stringify(cases.map(([list]) => ({ own: list.map((body) => ({ body })) })))).toString('base64');
  const run = `$cases = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json
$got = foreach ($case in $cases) { $own = @($case.own)
${loop}
"$stopped" }
$got -join '|'`;
  const ran = spawnSync('pwsh', ['-NoProfile', '-Command', run], { encoding: 'utf8' });
  // Not every computer has PowerShell 7.
  if (!ran.error) assert.equal(ran.stdout.trim(), cases.map((x) => x[1]).join('|'), ran.stderr);
});

test('a commit is not put aside while GitHub is down or its tests have not started', () => {
  const script = readFileSync(new URL('../agent/agy-review.ps1', import.meta.url), 'utf8');
  const code = script.match(/function Find-Fixes[\s\S]*?\n\}/)[0];
  const passed = '{"workflow_runs":[{"status":"completed","conclusion":"success"}]}';
  const failed = '{"workflow_runs":[{"status":"completed","conclusion":"failure"}]}';
  const none = '{"workflow_runs":[]}';
  const now = new Date().toISOString();
  // What the runs say ('' is an error), the reviews, the last change of the pull request, and whether the commit is done.
  const cases = [
    [passed, 'pass', now, 'True'],
    [none, 'pass', now, 'False'],
    [none, 'pass', '2026-01-01T00:00:00Z', 'True'],
    ['', 'pass', '2026-01-01T00:00:00Z', 'False'],
    [failed, 'pass', now, 'False'],
    // The chat itself cannot be read in this test.
    [passed, 'fail', now, 'False'],
  ];
  const list = cases.map(([runs, review, updated]) => ({
    runs, review, prs: JSON.stringify([{ number: 9, draft: false, created_at: '2026-01-01T00:00:00Z', updated_at: updated, user: { login: 'me' }, head: { ref: 'claude/task-5', sha: 'abc', repo: { full_name: 'me/x' } } }]),
  }));
  const data = Buffer.from(JSON.stringify(list)).toString('base64');
  const run = `${code}
function gh {
  $global:LASTEXITCODE = 0
  if ("$($args[1])" -match '/pulls') { $case.prs }
  elseif ("$($args[1])" -match '/actions/' -and $case.runs) { $case.runs }
  else { $global:LASTEXITCODE = 1; '{"message":"down"}' }
}
function Get-TestFailure { '' }
function Get-ReviewResult { $case.review }
function Get-ChatComments { $null }
$Repo = 'me/x'; $me = 'me'; $claude = 'claude'; $running = @{}; $Since = [datetime]'2020-01-01'
$cases = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json
$got = foreach ($case in $cases) { $fixSeen = @{}; Find-Fixes; "$([bool]$fixSeen['me/x#abc'])" }
$got -join '|'`;
  const ran = spawnSync('pwsh', ['-NoProfile', '-Command', run], { encoding: 'utf8' });
  // Not every computer has PowerShell 7.
  if (!ran.error) assert.equal(ran.stdout.trim(), cases.map((x) => x[3]).join('|'), ran.stderr);
});

test('a mockup waits for the owner, and a Claude review shows as Claude', () => {
  assert.match(holdReason([{ filename: 'public/mockups/a.html', patch: '+x' }]), /মকআপ/);
  assert.match(holdReason([{ filename: 'src/x.js', patch: '+x' }, { filename: 'public/mockups/a.html', patch: '+x' }]), /মকআপ/);
  const c = (body) => toMessage({ body, user: { login: 'me' }, created_at: '2026-01-01T00:00:00Z' }, 'me').who;
  assert.equal(c('<!-- agy-review:1 -->\n### Claude Review\nVERDICT: PASS'), 'claude');
  assert.equal(c('<!-- agy-review:1 -->\n### Agy Review\nVERDICT: PASS'), 'agy');
});
