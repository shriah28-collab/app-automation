import postgres from 'postgres';

// STUDIO_DB_URL is the pooler address of the read-only role, kept as a Cloudflare secret.
export async function db(env, query) {
  const sql = postgres(env.STUDIO_DB_URL, { max: 1, prepare: false, fetch_types: false, connect_timeout: 10 });
  try {
    return await sql.begin('read only', (tx) => tx.unsafe(query));
  } finally {
    await sql.end({ timeout: 2 });
  }
}
