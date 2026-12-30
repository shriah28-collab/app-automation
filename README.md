# App Automation

Mobile dashboard for pull requests of `TARGET_REPO` (or any other repository of the same owner, picked in the app): Codex review, Agy review, tests, then Merge or close.

## Auto merge
Off by default; switched in the app (stored as the open/closed state of the issue `[setting] auto-merge`). The one switch covers every repository of the owner. A cron runs every 2 minutes and merges at most one passing pull request into its default branch. Changes that look like money, database or permission code are left for the owner.

## Home
The app always opens on Home (the chat list), and the Home button leads there from every other screen. Work runs on the PC and in Cloudflare, so it goes on while the app is closed.

## Settings
The settings screen (in the menu) switches auto merge and notifications, and picks one of six themes. Notifications and the theme are per device.

## Tasks, notifications and the PC light
- The Mode button under the message box picks code, plan, mockup or audit, and which AI does it: one for code, one or more for the rest. Plan and audit change nothing. A mockup only adds files under `public/mockups/` and waits for the owner's Merge. Code written by Codex or Agy is reviewed on the PC by Claude. When the tests of a chat's pull request fail, the PC sends Claude the log and asks it to fix it, at most twice after the owner's last message.
- The PC runs up to four pieces of work side by side (Agy one at a time). Each working AI has a Stop button in the chat.
- History lists every task and pull request and whether it went live.
- A task is an issue `[task] ...`. The PC agent runs Claude Code on it (file tools only, no commands) and opens a pull request on `claude/task-<issue>`.
- Live data: with the secret `STUDIO_DB_URL` (pooler address of a read-only role) the owner can allow one answer to read the database. The answer is kept in KV, never on GitHub.
- Screenshots are kept in KV for 30 days, never in the repository. The PC downloads them with a key whose hash it publishes in the pc-status issue.
- Notifications are web push without payload; keys and subscriptions live in the KV namespace `NEWS`.
- The PC is shown as on while the agent keeps the `[setting] pc-status` issue fresh.

## Projects
Each repository is a project with its own chats (tasks) and instructions. Instructions are kept in KV; the PC reads them with its key before each task. A chat stays open until the owner closes it.

## Cloudflare secrets
- `APP_PASSWORD`: at least 12 characters.
- `GITHUB_TOKEN`: fine-grained token for all of the owner's repositories (or only the ones to show). Permissions: Pull requests (read and write), Contents (read and write), Actions (read), Issues (read and write).

## PC agent
`agent/agy-review.ps1` runs on the owner's PC. It reviews pull requests with Agy and runs audits with Agy and Codex CLI.

`npm test` runs the tests.
