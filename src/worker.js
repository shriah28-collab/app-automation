import page from './index.html';
import { gh, ghJson, ghAll, reviewPr, canMerge, liveStatus, callClaude, changedFiles, isOwn, pickRepo, listRepos } from './github.js';
import { login, loggedIn, logoutAll, takeTry, clearTries } from './auth.js';
import { AREAS, listAudits, readAudit, createAudit, createFullAudit, running, cancelAudits, readAreas, saveAreas } from './audit.js';
import { autoMerge, autoFor, autoOn, setAuto, projectOn, setProject, mergeRule, setMergeRule, prHold, markMerged, mergedBy, mergedIn } from './auto.js';
import { readChat, sendChat } from './chat.js';
import { createTask, findTask, readTask, sendTask, closeIssue, stopTask, resumeAudit, listChats, taskPr, taskState } from './tasks.js';
import { preview, revert, mockupPage } from './release.js';
import { readUpdates, sendUpdate } from './updates.js';
import { readBugs, changeBug, fixSerious } from './bugs.js';
import { nightlyAudit, nightlyOn, setNightly } from './nightly.js';
import { listHistory, searchTasks, latestChats } from './history.js';
import { publicKey, subscribe, unsubscribe } from './push.js';
import { checkNews, readOff, saveOff } from './news.js';
import { pcStatus, stage, agyBusy } from './status.js';
import { validImage, saveImage, readImage, isPc } from './images.js';
import { readInstructions, saveInstructions } from './instructions.js';
import { DATA_MARK, SCHEMA, forRepo, giveGrant, readGrant, runQuery, readAnswers, saveAnswer } from './data.js';
import { db } from './db.js';
import { readLive, saveLive } from './live.js';
import sw from './sw.txt';

// Cloudflare looks for the class of the Durable Object here.
export { Live } from './live.js';

const SECURITY = {
  'content-security-policy':
    "default-src 'self'; connect-src 'self'; script-src 'unsafe-inline'; worker-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};

const manifest = {
  name: 'App Automation',
  short_name: 'Automation',
  start_url: '/',
  display: 'standalone',
  background_color: '#0f1c18',
  theme_color: '#0f1c18',
  icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
};

const icon =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0f1c18"/><path d="M18 33l10 10 19-22" fill="none" stroke="#e0b44c" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { ...SECURITY, ...headers } });

// A chat needs many GitHub reads. They are started together, and env.memo hands them to the code below.
function warm(env, main, number) {
  const jobs = [
    ghAll(env, `/issues/${number}/comments`),
    autoFor(main, env),
    pcStatus(main),
    taskPr(env, number).then((pr) => pr && Promise.all([reviewPr(env, pr), preview(env, pr), prHold(env, pr)])),
  ];
  // A failure shows up again where the result is used.
  for (const job of jobs) job.catch(() => {});
}

// How the code did after a merge, asked for a week. After that it is old news.
const afterMerge = (env, sha, at) => (sha && Date.now() - Date.parse(at) < 7 * 86400000 ? liveStatus(env, sha) : '');

// The text of a task message, with its screenshot already stored.
async function taskMessage(env, request, isMain) {
  const { text, image, mode, who, fix, full } = await request.json().catch(() => ({}));
  const message = String(text || '').trim();
  if (!message || message.length > 4000) return { error: 'মেসেজ খালি বা বেশি লম্বা' };
  // A full audit goes through the parts of this project, one after another.
  const audit = mode === 'audit' ? { fix: fix === true, parts: full === true ? await readAreas(env, isMain) : [] } : undefined;
  const images = [image].flat().filter(Boolean);
  if (!images.length) return { message, mode, who, audit };
  if (!env.NEWS || images.length > 4 || !images.every(validImage)) return { error: 'ছবিটা নেওয়া গেল না' };
  return { message, mode, who, audit, id: await Promise.all(images.map((i) => saveImage(env, i))) };
}

async function sendImage(env, id) {
  const bytes = await readImage(env, id);
  if (!bytes) return json({ error: 'ছবি আর নেই' }, 404);
  return new Response(bytes, { headers: { ...SECURITY, 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400' } });
}

// The PC asks for data with its own key, and gets it only while the owner's permission lasts.
async function pcData(env, request, url, number, action) {
  if (!(await isPc(env, request.headers.get('x-pc-key')))) return json({ error: 'Not allowed' }, 403);
  // An older PC script sends no repository and means the main one.
  const repo = pickRepo(env, url.searchParams.get('repo'));
  if (!repo) return json({ error: 'Not found' }, 404);
  env = forRepo(env, repo);
  if (!env.STUDIO_DB_URL) return json({ error: 'Not allowed' }, 403);
  const grant = await readGrant(env, number);
  if (!grant) return json({ error: 'No permission' }, 403);
  if (request.method !== 'POST' && !action) {
    const lines = await db(env, SCHEMA);
    return json({ req: grant.req, schema: lines.map((r) => r.line).join('\n') });
  }
  if (request.method !== 'POST') return json({ error: 'Not found' }, 404);
  const body = await request.json().catch(() => ({}));
  if (action === '/query') {
    const result = await runQuery(env, number, body.sql, db);
    return result ? json(result) : json({ error: 'No permission' }, 403);
  }
  return (await saveAnswer(env, number, body.text)) ? json({ ok: true }) : json({ error: 'No permission' }, 403);
}

async function api(env, request, url) {
  const post = request.method === 'POST';
  const data = url.pathname.match(/^\/api\/pc\/data\/(\d+)(\/query|\/answer)?$/);
  if (data) return pcData(env, request, url, data[1], data[2]);
  const writing = url.pathname.match(/^\/api\/pc\/live\/(\d+)$/);
  if (writing && post) {
    if (!(await isPc(env, request.headers.get('x-pc-key')))) return json({ error: 'Not allowed' }, 403);
    const repo = pickRepo(env, url.searchParams.get('repo'));
    const saved = repo && (await saveLive(env, repo, writing[1], await request.json().catch(() => ({}))));
    return saved ? json({ ok: true }) : json({ error: 'Not saved' }, 400);
  }
  // The PC asks how the reviews of a pull request went, so that the rules stay in one place (src/github.js).
  const judged = url.pathname.match(/^\/api\/pc\/review\/(\d+)$/);
  if (judged && !post) {
    if (!(await isPc(env, request.headers.get('x-pc-key')))) return json({ error: 'Not allowed' }, 403);
    const repo = pickRepo(env, url.searchParams.get('repo'));
    if (!repo) return json({ error: 'Not found' }, 404);
    const at = forRepo(env, repo);
    const r = await reviewPr(at, await ghJson(at, `/pulls/${judged[1]}`));
    return json({ sha: r.sha, verdict: r.verdict, mockupOnly: r.mockupOnly, codex: r.codex.status, agy: r.agy.status, tests: r.tests });
  }
  if (post && request.headers.get('origin') !== url.origin) return json({ error: 'Bad origin' }, 403);

  if (post && url.pathname === '/api/login') {
    const { password } = await request.json().catch(() => ({}));
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const wait = await takeTry(env, ip);
    if (wait) return json({ error: `অনেকবার ভুল হয়েছে। ${wait} মিনিট পরে আবার চেষ্টা করুন।` }, 429);
    const cookie = await login(env, String(password || ''));
    if (cookie) await clearTries(env, ip);
    return cookie ?json({ ok: true }, 200, { 'set-cookie': cookie }) : json({ error: 'পাসওয়ার্ড ঠিক নয়' }, 401);
  }
  const forPc = url.pathname.match(/^\/api\/pc\/img\/([0-9a-f]{32})$/);
  if (forPc && !post) {
    return (await isPc(env, request.headers.get('x-pc-key'))) ? sendImage(env, forPc[1]) : json({ error: 'Not allowed' }, 403);
  }
  if (!post && url.pathname === '/api/pc/instructions') {
    if (!(await isPc(env, request.headers.get('x-pc-key')))) return json({ error: 'Not allowed' }, 403);
    const repo = pickRepo(env, url.searchParams.get('repo'));
    if (!repo) return json({ error: 'Not found' }, 404);
    const text = await readInstructions({ ...env, TARGET_REPO: repo });
    return new Response(text, { headers: { ...SECURITY, 'content-type': 'text/plain; charset=utf-8' } });
  }
  if (!(await loggedIn(env, request))) return json({ error: 'লগইন করুন' }, 401);

  if (post && (url.pathname === '/api/logout' || url.pathname === '/api/logout-all')) {
    if (url.pathname === '/api/logout-all' && !(await logoutAll(env))) return json({ error: 'এটা চালু করা যায়নি' }, 503);
    return json({ ok: true }, 200, { 'set-cookie': 'session=; Path=/; HttpOnly; Secure; Max-Age=0' });
  }

  if (!post && url.pathname === '/api/repos') return json({ main: env.TARGET_REPO, repos: await listRepos(env) });
  // The PC light, pictures and notifications belong to the main repository, so they come first.
  if (!post && url.pathname === '/api/status') {
    const { keyHash, run, ...status } = await pcStatus(env);
    return json({ ...status, img: !!keyHash });
  }
  const image = url.pathname.match(/^\/api\/img\/([0-9a-f]{32})$/);
  if (image && !post) return sendImage(env, image[1]);
  if (!post && url.pathname === '/api/news') return json((await env.NEWS?.get('news', 'json')) || {});
  if (!post && url.pathname === '/api/search') return json(await searchTasks(env, url.searchParams.get('q')));
  if (!post && url.pathname === '/api/latest') return json(await latestChats(env));
  if (url.pathname === '/api/news/off') {
    if (!post) return json({ off: await readOff(env) });
    const off = await saveOff(env, (await request.json().catch(() => ({}))).off);
    return off ? json({ off }) : json({ error: 'সেভ করা গেল না' }, 400);
  }
  if (url.pathname === '/api/push') {
    if (!env.NEWS) return json({ error: 'নোটিফিকেশন চালু করা যায়নি' }, 503);
    if (!post) return json({ key: await publicKey(env) });
    const { endpoint, off } = await request.json().catch(() => ({}));
    if (off === true) {
      await unsubscribe(env, String(endpoint));
      return json({ ok: true });
    }
    return (await subscribe(env, String(endpoint))) ? json({ ok: true }) : json({ error: 'এই ব্রাউজারে হবে না' }, 400);
  }

  const repo = pickRepo(env, request.headers.get('x-repo'));
  if (!repo) return json({ error: 'এই রিপো নেওয়া যাবে না' }, 400);
  // The main auto merge switch stays in the main repository and covers all of them.
  const main = env;
  env = forRepo(env, repo);

  if (url.pathname === '/api/areas') {
    if (post && !(await saveAreas(env, (await request.json().catch(() => ({}))).areas))) return json({ error: 'সেভ করা গেল না' }, 400);
    return json({ areas: await readAreas(env, repo === main.TARGET_REPO) });
  }

  if (url.pathname === '/api/updates') {
    if (!post) return json(await readUpdates(env));
    const { text, stop } = await request.json().catch(() => ({}));
    const message = String(text || '').trim();
    if (typeof stop === 'boolean') await sendUpdate(env, stop ? 'stop' : 'go');
    else if (!message || message.length > 4000) return json({ error: 'মেসেজ খালি বা বেশি লম্বা' }, 400);
    else await sendUpdate(env, 'me', message);
    return json({ ok: true });
  }

  if (url.pathname === '/api/bugs') {
    if (!post) return json({ bugs: await readBugs(env), nightly: await nightlyOn(env) });
    const { id, action, nightly } = await request.json().catch(() => ({}));
    if (typeof nightly === 'boolean') return (await setNightly(env, nightly)) ? json({ ok: true }) : json({ error: 'সেভ করা গেল না' }, 400);
    const result = action === 'fix-serious' ? await fixSerious(env) : await changeBug(env, String(id), action);
    return json(result, result.error ? 409 : 200);
  }

  if (url.pathname === '/api/instructions') {
    if (!post) return json({ text: await readInstructions(env) });
    const { text } = await request.json().catch(() => ({}));
    return (await saveInstructions(env, text)) ? json({ ok: true }) : json({ error: 'সেভ করা গেল না (বেশি লম্বা হতে পারে)' }, 400);
  }

  if (url.pathname === '/api/merge-rule') {
    if (post && !(await setMergeRule(env, (await request.json().catch(() => ({}))).rule))) return json({ error: 'সেভ করা গেল না' }, 400);
    return post ? json({ ok: true }) : json({ rule: await mergeRule(env) });
  }

  if (!post && url.pathname === '/api/chats') {
    const [chats, rule] = await Promise.all([listChats(env), mergeRule(env)]);
    return json({ project: repo.split('/')[1], chats: chats.map((c) => (c.pr ? { ...c, pr: { ...c.pr, ready: canMerge(c.pr, rule) } } : c)) });
  }

  if (!post && url.pathname === '/api/history') {
    const [rows, by] = await Promise.all([listHistory(env), mergedIn(env, repo)]);
    return json(rows.map((r) => (r.state === 'live' ? { ...r, by: by[r.pr] } : r)));
  }

  if (!post && url.pathname === '/api/prs') {
    const list = await ghJson(env, '/pulls?state=open&sort=updated&direction=desc&per_page=10');
    // Ten PRs x three calls stays under the Workers subrequest limit.
    return json(await Promise.all(list.map((p) => reviewPr(env, p))));
  }

  if (post && url.pathname === '/api/tasks') {
    const { message, id, mode, who, audit, error } = await taskMessage(env, request, repo === main.TARGET_REPO);
    return error ? json({ error }, 400) : json(await createTask(env, message, id, mode, who, audit));
  }
  // Asked every two seconds while an AI works, so it reads nothing from GitHub.
  const words = url.pathname.match(/^\/api\/tasks\/(\d+)\/live$/);
  if (words && !post) return json(await readLive(env, repo, words[1]));
  const task = url.pathname.match(/^\/api\/tasks\/(\d+)(\/chat|\/close|\/data|\/stop|\/resume)?$/);
  if (task) {
    const quick = !post && !task[2] && url.searchParams.has('quick');
    if (!post && !task[2] && !quick) warm(env, main, task[1]);
    // The quick answer is only the chat itself, so the screen fills while the rest is read.
    if (quick) ghAll(env, `/issues/${task[1]}/comments`).catch(() => {});
    const issue = await findTask(env, task[1]);
    if (!issue) return json({ error: 'Not found' }, 404);
    if (quick) {
      const { messages } = taskState(issue, await ghAll(env, `/issues/${issue.number}/comments`), main.TARGET_REPO.split('/')[0]);
      return json({ number: issue.number, title: issue.title.slice(7), open: issue.state === 'open', working: false, waiting: [], messages, pr: null, partial: true });
    }
    if (!post && !task[2]) {
      const { pr, ...data } = await readTask(env, issue);
      // Private answers join the chat here.
      const answers = await readAnswers(env, issue.number);
      data.messages.push(...answers.map((a) => ({ who: 'claude', text: a.text, at: a.at, secret: true })));
      data.messages.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
      const pc = await pcStatus(main);
      // A script that tells its jobs can also read the data of other projects.
      data.canData = !!env.STUDIO_DB_URL && !!env.NEWS && pc.data && (repo === main.TARGET_REPO || !!pc.jobs);
      data.stage = Object.fromEntries(await Promise.all(data.waiting.map(async (who) => [who, await stage(pc, repo, issue.number, who)])));
      if (data.stage.agy === 'queue') data.agyBusy = await agyBusy(main, pc);
      if (!pr) return json({ ...data, pr: null });
      const [review, link, auto, reviewer, rule] = await Promise.all([reviewPr(env, pr), preview(env, pr), autoFor(main, env), stage(pc, repo, pr.number, 'review'), mergeRule(env)]);
      const hold = auto && review.state === 'open' ? await prHold(env, pr) : '';
      const by = data.merges.length ? await mergedIn(env, repo) : {};
      // Only the newest merge is looked at: the ones before it are covered by it.
      const newest = data.merges.reduce((a, m) => (!a || m.at > a.at ? m : a), null);
      const live = newest ? await afterMerge(env, newest.sha, newest.at) : '';
      data.merges = data.merges.map((m) => ({ number: m.number, at: m.at, by: by[m.number], live: m === newest ? live : '' }));
      return json({ ...data, pr: { ...review, ...link, auto, hold, reviewer, live: newest?.number === pr.number ? live : '', ready: canMerge(review, rule) } });
    }
    if (!post || issue.state !== 'open') return json({ error: 'এই কাজ আর খোলা নেই' }, 409);
    if (task[2] === '/close') {
      await closeIssue(env, issue.number);
      return json({ ok: true });
    }
    if (task[2] === '/stop') {
      const { who } = await request.json().catch(() => ({}));
      return (await stopTask(env, issue.number, issue, who)) ? json({ ok: true }) : json({ error: 'কাজটা আগেই শেষ হয়েছে' }, 409);
    }
    if (task[2] === '/resume') {
      return (await resumeAudit(env, issue)) ? json({ ok: true }) : json({ error: 'চালু করার মতো থেমে থাকা অডিট নেই' }, 409);
    }
    if (task[2] === '/data') {
      if (!env.STUDIO_DB_URL || !env.NEWS) return json({ error: 'ডেটাবেস যুক্ত করা হয়নি' }, 409);
      const body = `<!-- studio-msg -->\n${DATA_MARK}\nডেটাবেস দেখার অনুমতি দিলাম।`;
      const made = await ghJson(env, `/issues/${issue.number}/comments`, { method: 'POST', body: JSON.stringify({ body }) });
      await giveGrant(env, issue.number, made.id);
      return json({ ok: true });
    }
    const { message, id, mode, who, audit, error } = await taskMessage(env, request, repo === main.TARGET_REPO);
    if (error) return json({ error }, 400);
    await sendTask(env, issue.number, message, id, mode, who, audit);
    return json({ ok: true });
  }

  if (url.pathname === '/api/auto') {
    if (!post) {
      const [on, project] = await Promise.all([autoOn(main), projectOn(env)]);
      return json({ on, project });
    }
    const { on, project } = await request.json().catch(() => ({}));
    if (typeof project === 'boolean') await setProject(env, project);
    else await setAuto(main, on === true);
    return json({ ok: true });
  }

  if (url.pathname === '/api/audits') {
    const audits = await listAudits(env);
    const busy = await running(env, audits);
    if (!post) return json({ areas: AREAS, audits, running: busy });
    const { area } = await request.json().catch(() => ({}));
    if (busy.length) return json({ error: `"${busy[0].area}" অডিট চলছে। শেষ হলে বা বন্ধ করলে আরেকটা দিতে পারবেন।` }, 409);
    const made = area === 'all' ? await createFullAudit(env) : await createAudit(env, String(area));
    return made ? json(made) : json({ error: 'অজানা অংশ' }, 400);
  }
  if (post && url.pathname === '/api/audits/cancel') return json(await cancelAudits(env));
  const audit = url.pathname.match(/^\/api\/audits\/(\d+)$/);
  if (audit && !post) {
    const found = await readAudit(env, audit[1]);
    return found ? json(found) : json({ error: 'Not found' }, 404);
  }

  const match = url.pathname.match(/^\/api\/prs\/(\d+)(\/merge|\/close|\/fix|\/chat|\/revert|\/files)?$/);
  if (!match) return json({ error: 'Not found' }, 404);
  const [, number, action] = match;
  if (action === '/files') return post ? json({ error: 'Not found' }, 404) : json(await changedFiles(env, number));
  const pr = await ghJson(env, `/pulls/${number}`);

  if (!post && !action) {
    const [review, on, link, reviewer, rule] = await Promise.all([reviewPr(env, pr), autoFor(main, env), preview(env, pr), pcStatus(main).then((pc) => stage(pc, repo, pr.number, 'review')), mergeRule(env)]);
    const merged = review.state === 'merged';
    const [by, live] = merged ? await Promise.all([mergedBy(env, repo, pr.number), afterMerge(env, pr.merge_commit_sha, pr.merged_at)]) : [];
    return json({ ...review, ...link, reviewer, by, live, ready: canMerge(review, rule), auto: on, hold: on && review.state === 'open' ? await prHold(env, pr) : '' });
  }
  if (action === '/chat') {
    if (!post) return json({ messages: await readChat(env, pr) });
    const { text } = await request.json().catch(() => ({}));
    const message = String(text || '').trim();
    if (!message || message.length > 4000) return json({ error: 'মেসেজ খালি বা বেশি লম্বা' }, 400);
    if (!isOwn(env, pr) || pr.state !== 'open') return json({ error: 'এই কাজে মেসেজ পাঠানো যাবে না' }, 403);
    await sendChat(env, number, message);
    return json({ ok: true });
  }
  if (!post || !action) return json({ error: 'Not found' }, 404);
  if (action === '/revert') {
    if (!pr.merged_at || !isOwn(env, pr)) return json({ error: 'এটা ফেরানো যাবে না' }, 403);
    const problem = await revert(env, pr);
    return problem ? json({ error: problem }, 409) : json({ ok: true });
  }
  if (pr.state !== 'open') return json({ error: 'এই PR আর খোলা নেই' }, 409);

  if (action === '/close') {
    await ghJson(env, `/pulls/${number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) });
    return json({ ok: true });
  }

  const { sha } = await request.json().catch(() => ({}));
  if (!isOwn(env, pr) || pr.draft) return json({ error: 'এই PR-এ এখান থেকে এটা করা যাবে না' }, 403);
  if (sha !== pr.head.sha) return json({ error: 'কোড বদলেছে, আবার দেখে নিন' }, 409);
  if (action === '/fix') {
    if ((await reviewPr(env, pr)).verdict !== 'fail') return json({ error: 'এই PR ফেল করেনি' }, 409);
    return (await callClaude(env, number, sha)) ? json({ ok: true }) : json({ error: 'এই কোডের জন্য আগেই ডাকা হয়েছে' }, 409);
  }
  const checked = await reviewPr(env, pr);
  if (checked.mockupOnly) return json({ error: 'মকআপ Merge হয় না' }, 409);
  if (checked.conflict) return json({ error: 'নতুন লাইভ কোডের সাথে সংঘর্ষ আছে, আগে মেলাতে হবে' }, 409);
  if (!canMerge(checked, await mergeRule(env))) return json({ error: 'দরকারি রিভিউ বা টেস্ট এখনো পাস করেনি' }, 409);
  const res = await gh(env, `/pulls/${number}/merge`, { method: 'PUT', body: JSON.stringify({ sha }) });
  if (!res.ok) return json({ error: (await res.json()).message }, 409);
  await markMerged(env, repo, Number(number), 'you');
  return json({ ok: true });
}

export default {
  async scheduled(event, env) {
    // Two schedules keep each run under the subrequest limit.
    if (event.cron === '*/2 * * * *') {
      // A failure here must not hold back auto merge.
      await nightlyAudit(env).catch((e) => console.error(e));
      await autoMerge(env);
    }
    else await checkNews(env);
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await api({ ...env, memo: new Map() }, request, url);
      } catch (e) {
        return json({ error: e.message }, 502);
      }
    }
    if (url.pathname === '/mockup') {
      const repo = pickRepo(env, url.searchParams.get('repo'));
      if (!(await loggedIn(env, request))) return new Response('<meta charset="utf-8"><meta name="viewport" content="width=device-width"><p>আগে স্টুডিওতে লগইন করুন, তারপর আবার "মকআপ দেখো" চাপুন।</p><a href="/">স্টুডিও খুলুন</a>', { status: 401, headers: { 'content-type': 'text/html; charset=utf-8' } });
      const found = repo && (await mockupPage({ ...env, TARGET_REPO: repo }, url.searchParams.get('sha') || '', url.searchParams.get('path') || ''));
      return found || new Response('Mockup not found.', { status: 404 });
    }
    if (url.pathname === '/sw.js') return new Response(sw, { headers: { 'content-type': 'text/javascript', 'cache-control': 'no-cache' } });
    if (url.pathname === '/manifest.json') return Response.json(manifest);
    if (url.pathname === '/icon.svg') return new Response(icon, { headers: { 'content-type': 'image/svg+xml' } });
    return new Response(page, { headers: { ...SECURITY, 'content-type': 'text/html; charset=utf-8' } });
  },
};
