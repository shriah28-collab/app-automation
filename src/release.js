import { gh, ghAll, ghJson, MOCKUP } from './github.js';

// Cloudflare comments the preview address of each commit on the pull request.
export function previewLink(comments, sha) {
  const c = comments.findLast(
    (x) => x.user.login === 'cloudflare-workers-and-pages[bot]' && x.body.includes(sha.slice(0, 7)),
  );
  return c?.body.match(/<a href="(https:\/\/[a-z0-9.-]+\.workers\.dev)">Preview<\/a>/)?.[1] || '';
}

// The studio serves a mockup itself, so it opens even when the project has no preview deployment.
export function mockupLinks(files, link, repo, sha) {
  const found = files.filter((f) => f.status !== 'removed' && MOCKUP.test(f.filename));
  if (!found.length) return { preview: link, mockups: [] };
  const onlyMockups = files.every((f) => f.filename.startsWith('public/mockups/'));
  const mockups = found.map((f, i) => {
    // The PC ends a mockup's file name with the AI that made it.
    const ai = f.filename.match(/-(claude|codex|agy)\.html$/)?.[1];
    const name = found.length === 1 ? '' : ai ? ai[0].toUpperCase() + ai.slice(1) : String(i + 1);
    return { name, url: `/mockup?${new URLSearchParams({ repo, sha, path: f.filename })}` };
  });
  return { preview: onlyMockups ? '' : link, mockups };
}

// The page is written by an AI, so it runs sandboxed: no cookie, no API, nothing sent anywhere.
const SANDBOX = "sandbox allow-scripts allow-modals allow-forms; default-src 'none'; form-action 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'none'";
export async function mockupPage(env, sha, path) {
  if (!/^[0-9a-f]{40}$/.test(sha) || !MOCKUP.test(path)) return null;
  const res = await gh(env, `/contents/${path}?ref=${sha}`, { headers: { accept: 'application/vnd.github.raw+json' } });
  if (!res.ok) return null;
  return new Response(await res.text(), {
    headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': SANDBOX, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' },
  });
}

export async function preview(env, pr) {
  const [comments, files] = await Promise.all([ghAll(env, `/issues/${pr.number}/comments`), ghAll(env, `/pulls/${pr.number}/files`)]);
  return mockupLinks(files, previewLink(comments, pr.head.sha), env.TARGET_REPO, pr.head.sha);
}

const post = (env, path, body, method = 'POST') => ghJson(env, path, { method, body: JSON.stringify(body) });

// Puts the code back to how it was before the last merge. Database changes stay.
export async function revert(env, pr) {
  const ref = await ghJson(env, `/git/ref/heads/${pr.base.ref}`);
  if (ref.object.sha !== pr.merge_commit_sha) return 'এর পরে আরও কাজ মার্জ হয়েছে, তাই শুধু শেষ মার্জটা ফেরানো যায়';
  const merged = await ghJson(env, `/git/commits/${pr.merge_commit_sha}`);
  if (merged.parents.length !== 2) return 'এই মার্জ এখান থেকে ফেরানো যায় না';
  const before = await ghJson(env, `/git/commits/${merged.parents[0].sha}`);
  const title = `Revert #${pr.number}: ${pr.title}`;
  const commit = await post(env, '/git/commits', { message: title, tree: before.tree.sha, parents: [ref.object.sha] });
  const branch = `revert-${pr.number}-${Date.now()}`;
  await post(env, '/git/refs', { ref: `refs/heads/${branch}`, sha: commit.sha });
  const made = await post(env, '/pulls', { title, head: branch, base: pr.base.ref, body: 'App Automation: the owner undid the last merge.' });
  const res = await gh(env, `/pulls/${made.number}/merge`, { method: 'PUT', body: JSON.stringify({ sha: commit.sha }) });
  return res.ok ? '' : `ফেরানোর PR #${made.number} তৈরি হয়েছে, কিন্তু মার্জ হয়নি`;
}
