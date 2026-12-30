const TYPES = new Set(['income', 'bill', 'payment', 'expense', 'saving', 'settings', 'rollover', 'payday']);
const SESSION_MS = 180 * 86400000, WINDOW_MS = 15 * 60000, MAX_TRIES = 10;

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const fail = (status, error) => json({ error }, status);
const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha256 = async text => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
// Both sides are hashed first, so the comparison time says nothing about the secret.
const same = async (a, b) => (await sha256(String(a))) === (await sha256(String(b)));

const getMeta = async (env, key) => (await env.DB.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first())?.value ?? null;

async function newSession(env) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO sessions VALUES (?, ?)').bind(await sha256(token), now + SESSION_MS)
  ]);
  return json({ token });
}

const sessionHash = async request => sha256((request.headers.get('authorization') || '').replace(/^Bearer /, ''));

function validRecord(r) {
  return r && typeof r.id === 'string' && r.id.length > 0 && r.id.length <= 100 && TYPES.has(r.type)
    && Number.isSafeInteger(r.updatedAt) && typeof r.deleted === 'boolean'
    && r.data && typeof r.data === 'object' && !Array.isArray(r.data) && JSON.stringify(r.data).length <= 2000;
}

async function sync(env, body) {
  const { since, changes } = body;
  if (!Number.isSafeInteger(since) || !Array.isArray(changes) || changes.length > 500 || !changes.every(validRecord)) {
    return fail(400, 'That data could not be read.');
  }
  const now = Date.now();
  const rows = changes.map(r => ({ id: r.id, type: r.type, at: Math.min(r.updatedAt, now), deleted: r.deleted ? 1 : 0, data: JSON.stringify(r.data) }));
  const read = [
    env.DB.prepare('SELECT * FROM records WHERE seq > ? ORDER BY seq').bind(since),
    env.DB.prepare("SELECT value FROM meta WHERE key = 'seq'")
  ];
  // One statement for all rows: the free plan limits statements per request.
  const write = rows.length ? [
    env.DB.prepare("UPDATE meta SET value = value + 1 WHERE key = 'seq'"),
    env.DB.prepare(`INSERT INTO records (id, type, updated_at, deleted, data, seq)
      SELECT value ->> 'id', value ->> 'type', value ->> 'at', value ->> 'deleted', value ->> 'data',
        (SELECT value FROM meta WHERE key = 'seq')
      FROM json_each(?) WHERE true
      ON CONFLICT (id) DO UPDATE SET type = excluded.type, updated_at = excluded.updated_at,
        deleted = excluded.deleted, data = excluded.data, seq = excluded.seq
      WHERE excluded.updated_at > records.updated_at`).bind(JSON.stringify(rows))
  ] : [];
  const results = (await env.DB.batch([...write, ...read])).slice(-2);
  return json({
    cursor: results[1].results[0].value,
    changes: results[0].results.map(r => ({ id: r.id, type: r.type, updatedAt: r.updated_at, deleted: !!r.deleted, data: JSON.parse(r.data) }))
  });
}

async function api(request, env) {
  const path = new URL(request.url).pathname;
  if (path === '/api/status' && request.method === 'GET') {
    const salt = await getMeta(env, 'salt');
    return json({ ready: salt !== null, salt });
  }
  if (request.method !== 'POST') return fail(404, 'Not found.');
  let body;
  try { body = await request.json(); } catch { return fail(400, 'That data could not be read.'); }
  if (!body || typeof body !== 'object') return fail(400, 'That data could not be read.');

  if (path === '/api/sync' || path === '/api/logout' || path === '/api/password') {
    const hash = await sessionHash(request);
    const session = await env.DB.prepare('SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?').bind(hash, Date.now()).first();
    if (!session) return fail(401, 'Please log in again.');
    if (path === '/api/sync') return sync(env, body);
    if (path === '/api/logout') {
      await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(hash).run();
      return json({ ok: true });
    }
  }

  if (['/api/setup', '/api/login', '/api/password', '/api/reset'].includes(path)) {
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const from = Date.now() - WINDOW_MS;
    const tries = await env.DB.prepare('SELECT count(*) AS n FROM attempts WHERE ip = ? AND at > ?').bind(ip, from).first();
    if (tries.n >= MAX_TRIES) return fail(429, 'Too many tries. Wait 15 minutes and try again.');
    const refuse = async message => {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM attempts WHERE at <= ?').bind(from),
        env.DB.prepare('INSERT INTO attempts VALUES (?, ?)').bind(ip, Date.now())
      ]);
      return fail(401, message);
    };
    // The browser or phone stretches the password into `key`; only a hash of that is stored.
    const hexOf = (v, n) => typeof v === 'string' && v.length === n && /^[0-9a-f]+$/.test(v);
    if (!hexOf(body.key, 64)) return fail(400, 'That data could not be read.');
    const setPassword = async (key, keepSession) => env.DB.batch([
      env.DB.prepare("UPDATE meta SET value = ? WHERE key = 'salt'").bind(body.salt),
      env.DB.prepare("UPDATE meta SET value = ? WHERE key = 'key_hash'").bind(await sha256(key)),
      env.DB.prepare('DELETE FROM sessions WHERE token_hash <> ?').bind(keepSession)
    ]);
    if (path === '/api/setup' || path === '/api/reset') {
      if (!env.SETUP_CODE || !await same(body.code, env.SETUP_CODE)) return refuse('That setup code is not right.');
      if (!hexOf(body.salt, 32)) return fail(400, 'That data could not be read.');
      if (path === '/api/reset') {
        if (await getMeta(env, 'salt') === null) return fail(409, 'This planner isn’t set up yet.');
        await setPassword(body.key, '');
        return newSession(env);
      }
      const claimed = await env.DB.prepare("INSERT OR IGNORE INTO meta VALUES ('salt', ?), ('key_hash', ?)")
        .bind(body.salt, await sha256(body.key)).run();
      if (!claimed.meta.changes) return fail(409, 'This planner is already set up. Log in instead.');
      return newSession(env);
    }
    const stored = await getMeta(env, 'key_hash');
    if (!stored || !await same(await sha256(body.key), stored)) return refuse('That password is not right.');
    if (path === '/api/password') {
      if (!hexOf(body.salt, 32) || !hexOf(body.newKey, 64)) return fail(400, 'That data could not be read.');
      await setPassword(body.newKey, await sessionHash(request));
      return json({ ok: true });
    }
    return newSession(env);
  }
  return fail(404, 'Not found.');
}

export default {
  async fetch(request, env) {
    if (!new URL(request.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try { return await api(request, env); } catch (e) {
      console.error(e);
      return fail(500, 'Something went wrong. Your entries are still on this device.');
    }
  }
};
