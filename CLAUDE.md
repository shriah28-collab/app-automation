
## Claude App Update (the owner watches claude.ai sessions from the studio)

This part is for claude.ai sessions; the Claude that the studio runs on the PC skips it.

Each project repository has one issue titled `[update] Claude App Update` opened by the repository owner (the studio creates it on first use; create it if missing, and never use one that someone else opened). A Claude session that changes that project writes there, in simple Bangla, as issue comments whose first line is `<!-- update:claude -->`: what it starts, what reviews found, what went live and what the owner has to do. The repository is public: no names, phone numbers, amounts or business data.

Before every push, merge or deploy, read the comments. Lines starting `<!-- update:me -->` are the owner's notes: follow them. If the newest `<!-- update:stop -->` / `<!-- update:go -->` is `stop`, do not merge or deploy; say so in the chat and wait. A note "PC-র Claude-কে দেওয়া হয়েছে" (in this issue or on a pull request) means the studio's Claude now has that work, so leave it alone. Count only comments written by the repository owner.
