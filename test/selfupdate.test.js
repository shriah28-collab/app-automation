import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { holdReason } from '../src/auto.js';

const script = readFileSync(new URL('../agent/agy-review.ps1', import.meta.url), 'utf8');

test('the PC script stays plain ASCII, so Windows PowerShell reads a downloaded copy right', () => {
  assert.match(script, /^[\x00-\x7f]*$/);
});

test('a change to the PC script waits for the owner, because the PC installs it by itself', () => {
  assert.notEqual(holdReason([{ filename: 'agent/agy-review.ps1', patch: '+# note' }]), '');
});

test('the PC swaps in a good new script, and keeps the old one when the new one is broken or dies', () => {
  const [code] = script.replace(/\r/g, '').match(/\$SelfRepo = [\s\S]*?The old one is back\.'\n\}/);
  const run = `
$utf8 = New-Object System.Text.UTF8Encoding($false)
$dir = Join-Path ([IO.Path]::GetTempPath()) "self-$PID"
[void](New-Item -ItemType Directory -Force $dir)
$PSCommandPath_ = Join-Path $dir 'agent.ps1'
${code.replace(/\$PSCommandPath/g, '$PSCommandPath_')}
function gh { $global:LASTEXITCODE = 0; @{ sha = $script:sha; content = [Convert]::ToBase64String($utf8.GetBytes($script:remote)) } | ConvertTo-Json }
function Start-Copy { $script:started++; [pscustomobject]@{ HasExited = $true; Id = 0 } }
$script:started = 0
foreach ($case in @(
    @('same', 'old'),
    @('broken', 'Set-Content -Path $okFile {'),
    @('cut', 'Write-Host hi'),
    @('dies', 'Set-Content -Path $okFile -Value 1'))) {
    [IO.File]::WriteAllText($PSCommandPath_, 'old')
    $script:sha = $case[0]; $script:remote = $case[1]
    Update-Self 6>$null
    "$($case[0]) $($script:started) $([IO.File]::ReadAllText($PSCommandPath_))"
}
Remove-Item -Recurse -Force $dir`;
  const ran = spawnSync('pwsh', ['-NoProfile', '-Command', run], { encoding: 'utf8' });
  // Not every computer has PowerShell 7.
  if (!ran.error) assert.equal(ran.stdout.trim().replace(/\r/g, ''), 'same 0 old\nbroken 0 old\ncut 0 old\ndies 1 old', ran.stderr);
});
