// Live data for one answer. The owner gives permission in the app, and the answer is kept in KV only,
// because issue comments of a public repository can be read by anyone.
const MINUTES = 15;
const QUERIES = 8;
export const DATA_MARK = '<!-- studio-data -->';

// Each project has its own database or none. STUDIO_DB_URL is the main one's;
// STUDIO_DB_URLS holds the others as JSON: {"owner/repo": "postgres://..."}.
export function forRepo(env, repo) {
  if (repo === env.TARGET_REPO) return env;
  let url = '';
  try { url = JSON.parse(env.STUDIO_DB_URLS || '{}')[repo] || ''; } catch { /* a broken secret means no database */ }
  return { ...env, TARGET_REPO: repo, STUDIO_DB_URL: url, dataKey: `${repo}:` };
}

// Main repository keys stay as they were.
const grantKey = (env, number) => `grant:${env.dataKey || ''}${number}`;
const answersKey = (env, number) => `answers:${env.dataKey || ''}${number}`;

export async function giveGrant(env, number, req) {
  await env.NEWS.put(grantKey(env, number),JSON.stringify({ req, left: QUERIES, until: Date.now() + MINUTES * 60000 }), { expirationTtl: MINUTES * 60 });
}

export async function readGrant(env, number) {
  const grant = await env.NEWS?.get(grantKey(env, number), 'json');
  return grant && grant.until > Date.now() ? grant : null;
}

// One SELECT only. The role in the database cannot write either.
export function cleanQuery(text) {
  const q = String(text || '').trim().replace(/;+\s*$/, '');
  return q.length <= 4000 && /^(select|with)\b/i.test(q) && !q.includes(';') ? q : '';
}

export async function runQuery(env, number, text, db) {
  const grant = await readGrant(env, number);
  if (!grant || grant.left < 1) return null;
  const q = cleanQuery(text);
  if (!q) return { error: 'Only one SELECT statement is allowed.' };
  await env.NEWS.put(grantKey(env, number), JSON.stringify({ ...grant, left: grant.left - 1 }), { expirationTtl: MINUTES * 60 });
  try {
    const rows = JSON.stringify(await db(env, `select * from (\n${q}\n) as studio_q limit 200`));
    return { rows: rows.slice(0, 20000), cut: rows.length > 20000 };
  } catch (e) {
    return { error: String(e.message).slice(0, 500) };
  }
}

export const SCHEMA = `select table_name || ': ' || string_agg(column_name, ', ' order by ordinal_position) as line
  from information_schema.columns
  where table_schema = 'public' and has_column_privilege(current_user, format('public.%I', table_name)::regclass, column_name, 'select')
  group by table_name order by table_name`;

export async function readAnswers(env, number) {
  return (await env.NEWS?.get(answersKey(env, number), 'json')) || [];
}

export async function saveAnswer(env, number, text) {
  if (!(await readGrant(env, number))) return false;
  const list = [...(await readAnswers(env, number)), { text: String(text || '').slice(0, 20000), at: new Date().toISOString() }];
  await env.NEWS.put(answersKey(env, number), JSON.stringify(list.slice(-20)), { expirationTtl: 30 * 86400 });
  await env.NEWS.delete(grantKey(env, number));
  return true;
}
