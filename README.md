# App Automation

Mobile dashboard for pull requests of `TARGET_REPO`: Codex review, Agy review, tests, then Merge or close.

## Cloudflare secrets
- `APP_PASSWORD`: at least 12 characters.
- `GITHUB_TOKEN`: fine-grained token limited to the target repository. Permissions: Pull requests (read and write), Contents (read and write), Actions (read), Issues (read and write).

## PC agent
`agent/agy-review.ps1` runs on the owner's PC. It reviews pull requests with Agy and runs audits with Agy and Codex CLI.

`npm test` runs the tests.
