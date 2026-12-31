# App Automation

Mobile dashboard for pull requests of `TARGET_REPO` (or any other repository of the same owner, picked in the app): Codex review, Agy review, tests, then Merge or close.

## Merge rule
Each project chooses in the settings what a merge waits for, by the Merge button or by auto merge: every review (the default), one passed review, or only the code. The tests must always pass. The choice is kept in KV (`merge-rule:<repo>`) and is checked again by the server. Auto merge also stops when any AI has found a problem.

## Auto merge
Off by default; switched in the app (stored as the open/closed state of the issue `[setting] auto-merge`). The one switch covers every repository of the owner; a project can stay out with its own switch (an open issue `[setting] auto-merge-off` in that repository). A cron runs every 2 minutes and merges at most one passing pull request into its default branch. Changes that look like money, database or permission code, the PC script and code from an audit that fixes by itself are left for the owner. A project can let these go live too with "Sensitive changes" in the settings (KV `auto-sensitive:<repo>`): `off` (the default) leaves them for the owner, `on` needs a pass from both Codex and Agy with neither skipped, and `rule` follows the merge rule of the project like any other change. Mockups, and files GitHub shows no diff for (binary or very large), always wait for the owner.

## Home
The app opens on Home (the chat list), or on the chat of a tapped notification. Home groups the chats (needs your attention, in progress, other), with search and one filter button per state. The bottom bar (the menu on a wide screen) leads to Home, New task, History and Settings. The PC light is in the header. Work runs on the PC and in Cloudflare, so it goes on while the app is closed.

## Settings
The settings screen switches auto merge and notifications, and picks the language (Bangla or English) and one of six themes. Every text of the page is written as `t('বাংলা', 'English')`; messages from the server and what is sent to an AI stay in Bangla. Notifications, the language and the theme are per device; which kinds of news are sent, and the audit parts of each project, are kept in KV. Five wrong passwords lock an address for 15 minutes, and "log out everywhere" ends every session.

## Tasks, notifications and the PC light
- A diff over 60,000 characters that was reviewed before is read again only from the last reviewed commit, with that review; over 200,000, the first review reads the diff without the whole project.
- Settings has "Auto database permission" per project (off by default): when an AI answers that it needs data, the PC asks the studio and permission is given without a tap, at most twice after a typed message. A review without its VERDICT line is not posted and runs again.
- "Bug list" collects every HIGH/MEDIUM/LOW finding, with "Fix it" and its status. A nightly audit can be switched on there (off by default; one part a night at 23:00 UTC). A change from a chat gets a plain Bangla summary under "View changes". A message takes up to four pictures. A failed request shows its reason and "Try again". The PC reviewer reads the whole project, not only the diff.
- The Mode button under the message box picks code, plan, mockup or audit, and which AI does it: one for code, one or more for the rest. Plan and audit change nothing. A mockup only adds files under `public/mockups/`, opens from the studio itself in a sandbox, gets no review and cannot be merged from the studio. Code written by Codex or Agy is reviewed on the PC by Claude. When the tests or the reviews of a chat's pull request fail, the PC asks Claude to check and fix it, at most three times after the owner's last message. It stops sooner when Claude changes nothing or the owner presses Stop. After a plan or a mockup the chat offers follow-up buttons, taken from the AIs' NEXT lines or made by the studio.
- The mode "Try it out" lets the Claude on the PC use a page like a real user (Playwright MCP through `npx`, Node.js 20 or newer, Microsoft Edge without a window and with an empty profile). The owner writes the link; no code is changed. For pages behind a login, put a separate test account on the PC in `%USERPROFILE%\.app-automation-test\<owner>_<repo>.env` with the lines `TEST_USER=...` and `TEST_PASSWORD=...`. The browser fills them in and Claude does not see them. What the test account saves goes into whatever database the linked site uses, so use an account that cannot touch real data.
- Audit mode offers kinds of audit. "Full code" goes through the audit parts of the project one after another. With "Audit and fix" Claude gets the HIGH and MEDIUM findings after each part, and the reviews follow as for any change. The PC reads the state from the chat itself (`Get-AuditNext`), so it goes on after a restart. Stop, or any new message of the owner, ends the audit. Auto merge takes code from a chat with such an audit only when "Sensitive changes" in the settings allows it.
- The PC runs up to four pieces of work side by side (Agy one at a time). Each working AI has a Stop button in the chat.
- While an AI works in a chat, it lists its last few steps (which file it reads or changes). While Claude or Agy writes, the PC sends the unfinished text to a small Durable Object (`src/live.js`, memory only) and the open chat shows it. Codex hands over whole messages only.
- "Call Claude" on a failed pull request that no chat made (a Claude app session) opens a chat on that branch for the Claude on the PC.
- History lists every task and pull request and whether it went live.
- A task is an issue `[task] ...`. The PC agent runs Claude Code on it (file tools only, no commands) and opens a pull request on `claude/task-<issue>`.
- Live data: with the secret `STUDIO_DB_URL` (pooler address of a read-only role) the owner can allow one answer to read the database. Other projects use the optional secret `STUDIO_DB_URLS`, JSON like `{"owner/repo": "postgres://..."}`; use a read-only role there too. The answer is kept in KV, never on GitHub.
- Screenshots are kept in KV for 30 days, never in the repository. The PC downloads them with a key whose hash it publishes in the pc-status issue.
- Notifications are web push without payload; keys and subscriptions live in the KV namespace `NEWS`.
- The PC is shown as on while the agent keeps the `[setting] pc-status` issue fresh. The agent also writes there how many jobs run, and a short hash of each, so the app can tell working from waiting.

## Projects
Each repository is a project with its own chats (tasks) and instructions. Instructions are kept in KV; the PC reads them with its key before each task. A chat stays open until the owner closes it. Cancelling its pull request leaves the chat open, and the next work starts from the newest code without the cancelled change.

## Cloudflare secrets
- `APP_PASSWORD`: at least 12 characters.
- `GITHUB_TOKEN`: fine-grained token for all of the owner's repositories (or only the ones to show). Permissions: Pull requests (read and write), Contents (read and write), Actions (read), Issues (read and write).

## PC agent
`agent/agy-review.ps1` runs on the owner's PC. It reviews pull requests with Agy and runs audits with Agy and Codex CLI. It updates itself from `main` when no job runs, and goes back to the old copy when the new one does not start. Work folders in the temp folder are removed after each job, and leftovers every hour.

`npm test` runs the tests.
