# App Automation

Mobile dashboard for pull requests of `TARGET_REPO`: Codex review, Agy review, tests, then Merge or close.

## Auto merge
Off by default; switched in the app (stored as the open/closed state of the issue `[setting] auto-merge`). A cron runs every 2 minutes and merges at most one passing pull request into the default branch. Changes that look like money, database or permission code are left for the owner.

## Cloudflare secrets
- `APP_PASSWORD`: at least 12 characters.
- `GITHUB_TOKEN`: fine-grained token limited to the target repository. Permissions: Pull requests (read and write), Contents (read and write), Actions (read), Issues (read and write).

## PC agent
`agent/agy-review.ps1` runs on the owner's PC. It reviews pull requests with Agy and runs audits with Agy and Codex CLI.

`npm test` runs the tests.
