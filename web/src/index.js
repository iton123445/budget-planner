const TYPES = new Set(['income', 'bill', 'payment', 'expense', 'saving', 'settings', 'rollover', 'payday']);
const SESSION_MS = 180 * 86400000, WINDOW_MS = 15 * 60000, MAX_TRIES = 10;
const INVITE_MS = 7 * 86400000, RESET_MS = 86400000;
// The person who set the planner up. Only they can invite, reset and remove people.
const OWNER = 'owner';

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const fail = (status, error) => json({ error }, status);
const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha256 = async text => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
// Both sides are hashed first, so the comparison time says nothing about the secret.
const same = async (a, b) => (await sha256(String(a))) === (await sha256(String(b)));

const hexOf = (v, n) => typeof v === 'string' && v.length === n && /^[0-9a-f]+$/.test(v);
const BAD = 'That data could not be read.';
const cleanName = v => typeof v === 'string' && /^[a-z0-9][a-z0-9._-]{2,29}$/.test(v.trim().toLowerCase()) ? v.trim().toLowerCase() : null;
const BAD_NAME = 'Use 3 to 30 letters or numbers for the username. Dots, dashes and underscores are fine too.';
const publicUser = u => ({ id: u.id, name: u.name, owner: u.id === OWNER });

// Invite and reset codes: 16 letters and digits, without look-alikes. Only their hash is stored.
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => ALPHABET[b % 32]).join('').replace(/(.{4})(?=.)/g, '$1-');
const codeHash = code => sha256(String(code).toUpperCase().replace(/[^0-9A-Z]/g, ''));

async function newSession(env, user) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM logins WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO logins VALUES (?, ?, ?)').bind(await sha256(token), user.id, now + SESSION_MS)
  ]);
  return json({ token, user: publicUser(user) });
}

const sessionHash = async request => sha256((request.headers.get('authorization') || '').replace(/^Bearer /, ''));

function validRecord(r) {
  return r && typeof r.id === 'string' && r.id.length > 0 && r.id.length <= 100 && TYPES.has(r.type)
    && Number.isSafeInteger(r.updatedAt) && typeof r.deleted === 'boolean'
    && r.data && typeof r.data === 'object' && !Array.isArray(r.data) && JSON.stringify(r.data).length <= 2000;
}

async function sync(env, body, user) {
  const { since, changes } = body;
  if (!Number.isSafeInteger(since) || !Array.isArray(changes) || changes.length > 500 || !changes.every(validRecord)) {
    return fail(400, 'That data could not be read.');
  }
  const now = Date.now();
  const rows = changes.map(r => ({ id: r.id, type: r.type, at: Math.min(r.updatedAt, now), deleted: r.deleted ? 1 : 0, data: JSON.stringify(r.data) }));
  const read = [
    env.DB.prepare('SELECT * FROM entries WHERE user_id = ? AND seq > ? ORDER BY seq').bind(user.id, since),
    env.DB.prepare('SELECT seq FROM users WHERE id = ?').bind(user.id)
  ];
  // One statement for all rows: the free plan limits statements per request.
  const write = rows.length ? [
    env.DB.prepare('UPDATE users SET seq = seq + 1 WHERE id = ?').bind(user.id),
    env.DB.prepare(`INSERT INTO entries (user_id, id, type, updated_at, deleted, data, seq)
      SELECT u.id, value ->> 'id', value ->> 'type', value ->> 'at', value ->> 'deleted', value ->> 'data', u.seq
      FROM json_each(?) JOIN users u ON u.id = ? WHERE true
      ON CONFLICT (user_id, id) DO UPDATE SET type = excluded.type, updated_at = excluded.updated_at,
        deleted = excluded.deleted, data = excluded.data, seq = excluded.seq
      WHERE excluded.updated_at > entries.updated_at`).bind(JSON.stringify(rows), user.id)
  ] : [];
  const results = (await env.DB.batch([...write, ...read])).slice(-2);
  if (!results[1].results.length) return fail(401, 'Please log in again.');
  return json({
    user: publicUser(user),
    cursor: results[1].results[0].seq,
    changes: results[0].results.map(r => ({ id: r.id, type: r.type, updatedAt: r.updated_at, deleted: !!r.deleted, data: JSON.parse(r.data) }))
  });
}

/** What only the owner can do. Nothing here returns anyone's entries. */
async function manage(env, path, body) {
  const now = Date.now();
  if (path === '/api/people') {
    const [people, open] = await env.DB.batch([
      env.DB.prepare('SELECT id, name, created_at FROM users ORDER BY created_at'),
      env.DB.prepare('SELECT count(*) AS n FROM invites WHERE user_id IS NULL AND expires_at > ?').bind(now)
    ]);
    return json({ people: people.results.map(u => ({ ...publicUser(u), since: u.created_at })), invites: open.results[0].n });
  }
  if (path === '/api/uninvite') {
    await env.DB.prepare('DELETE FROM invites WHERE user_id IS NULL').run();
    return json({ ok: true });
  }
  const person = body.id === undefined ? null : await env.DB.prepare('SELECT id, name FROM users WHERE id = ?').bind(String(body.id)).first();
  if (path === '/api/invite') {
    // With an id this is a password reset for that person, otherwise an invite for someone new.
    if (body.id !== undefined && (!person || person.id === OWNER)) return fail(404, 'That person was not found.');
    const code = newCode(), expires = now + (person ? RESET_MS : INVITE_MS);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM invites WHERE expires_at <= ? OR user_id = ?').bind(now, person?.id ?? ''),
      env.DB.prepare('INSERT INTO invites VALUES (?, ?, ?)').bind(await codeHash(code), person?.id ?? null, expires)
    ]);
    return json({ code, expires });
  }
  if (!person || person.id === OWNER) return fail(404, 'That person was not found.');
  await env.DB.batch(['DELETE FROM entries WHERE user_id = ?', 'DELETE FROM logins WHERE user_id = ?', 'DELETE FROM invites WHERE user_id = ?', 'DELETE FROM users WHERE id = ?']
    .map(sql => env.DB.prepare(sql).bind(person.id)));
  return json({ ok: true });
}
const OWNER_ONLY = ['/api/people', '/api/invite', '/api/uninvite', '/api/remove'];

async function api(request, env) {
  const path = new URL(request.url).pathname;
  const userBy = (column, value) => env.DB.prepare(`SELECT * FROM users WHERE ${column} = ?`).bind(value).first();
  if (path === '/api/status' && request.method === 'GET') {
    const owner = await userBy('id', OWNER);
    return json({ ready: !!owner, salt: owner?.salt ?? null });
  }
  if (request.method !== 'POST') return fail(404, 'Not found.');
  let body;
  try { body = await request.json(); } catch { return fail(400, BAD); }
  if (!body || typeof body !== 'object') return fail(400, BAD);

  if (path === '/api/salt') {
    const name = cleanName(body.name), user = name && await userBy('name', name);
    // An unknown name gets a made-up salt, so this doesn't tell who has an account.
    return json({ salt: user?.salt ?? (await sha256(`${env.SETUP_CODE} ${name ?? String(body.name)}`)).slice(0, 32) });
  }

  let user = null, session = '';
  if (['/api/sync', '/api/logout', '/api/password', '/api/rename', ...OWNER_ONLY].includes(path)) {
    session = await sessionHash(request);
    user = await env.DB.prepare('SELECT u.* FROM logins l JOIN users u ON u.id = l.user_id WHERE l.token_hash = ? AND l.expires_at > ?').bind(session, Date.now()).first();
    if (!user) return fail(401, 'Please log in again.');
    if (path === '/api/sync') return sync(env, body, user);
    if (path === '/api/logout') {
      await env.DB.prepare('DELETE FROM logins WHERE token_hash = ?').bind(session).run();
      return json({ ok: true });
    }
    if (path === '/api/rename') {
      const name = cleanName(body.name);
      if (!name) return fail(400, BAD_NAME);
      if (name !== user.name && !(await env.DB.prepare('UPDATE OR IGNORE users SET name = ? WHERE id = ?').bind(name, user.id).run()).meta.changes) return fail(409, 'That username is taken. Try another.');
      return json({ user: publicUser({ ...user, name }) });
    }
    if (OWNER_ONLY.includes(path)) return user.id === OWNER ? manage(env, path, body) : fail(403, 'Only the person who set up this planner can do that.');
  }

  if (['/api/setup', '/api/login', '/api/password', '/api/reset', '/api/join'].includes(path)) {
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const now = Date.now(), from = now - WINDOW_MS;
    const tries = await env.DB.prepare('SELECT count(*) AS n FROM attempts WHERE ip = ? AND at > ?').bind(ip, from).first();
    if (tries.n >= MAX_TRIES) return fail(429, 'Too many tries. Wait 15 minutes and try again.');
    const refuse = async message => {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM attempts WHERE at <= ?').bind(from),
        env.DB.prepare('INSERT INTO attempts VALUES (?, ?)').bind(ip, now)
      ]);
      return fail(401, message);
    };
    // The browser or phone stretches the password into `key`; only a hash of that is stored.
    if (!hexOf(body.key, 64)) return fail(400, BAD);
    if (path !== '/api/login' && !hexOf(body.salt, 32)) return fail(400, BAD);
    const setPassword = async (id, key, keepSession) => env.DB.batch([
      env.DB.prepare('UPDATE users SET salt = ?, key_hash = ? WHERE id = ?').bind(body.salt, await sha256(key), id),
      env.DB.prepare('DELETE FROM logins WHERE user_id = ? AND token_hash <> ?').bind(id, keepSession)
    ]);
    const isSetupCode = async () => !!env.SETUP_CODE && same(body.code, env.SETUP_CODE);

    if (path === '/api/setup') {
      if (!await isSetupCode()) return refuse('That setup code is not right.');
      const name = cleanName(body.name ?? 'owner');
      if (!name) return fail(400, BAD_NAME);
      const claimed = await env.DB.prepare('INSERT OR IGNORE INTO users VALUES (?, ?, ?, ?, 0, ?)').bind(OWNER, name, body.salt, await sha256(body.key), now).run();
      return claimed.meta.changes ? newSession(env, { id: OWNER, name }) : fail(409, 'This planner is already set up. Log in instead.');
    }
    if (path === '/api/join') {
      const hash = await codeHash(body.code);
      if (!await env.DB.prepare('SELECT 1 FROM invites WHERE code_hash = ? AND user_id IS NULL AND expires_at > ?').bind(hash, now).first()) return refuse('That invite is not right, was already used, or is too old. Ask for a new one.');
      const name = cleanName(body.name), id = crypto.randomUUID();
      if (!name) return fail(400, BAD_NAME);
      // Both run together, so one invite can never make two accounts.
      const [made] = await env.DB.batch([
        env.DB.prepare('INSERT OR IGNORE INTO users SELECT ?, ?, ?, ?, 0, ? FROM invites WHERE code_hash = ? AND user_id IS NULL').bind(id, name, body.salt, await sha256(body.key), now, hash),
        env.DB.prepare('DELETE FROM invites WHERE code_hash = ? AND EXISTS (SELECT 1 FROM users WHERE id = ?)').bind(hash, id)
      ]);
      return made.meta.changes ? newSession(env, { id, name }) : fail(409, 'That username is taken. Try another.');
    }
    if (path === '/api/reset') {
      const id = await isSetupCode() ? OWNER : (await env.DB.prepare('DELETE FROM invites WHERE code_hash = ? AND user_id IS NOT NULL AND expires_at > ? RETURNING user_id').bind(await codeHash(body.code), now).first())?.user_id;
      if (!id) return refuse('That code is not right, was already used, or is too old.');
      const person = await userBy('id', id);
      if (!person) return fail(409, 'This planner isn’t set up yet.');
      await setPassword(id, body.key, '');
      return newSession(env, person);
    }
    if (path === '/api/password') {
      if (!hexOf(body.newKey, 64)) return fail(400, BAD);
      if (!await same(await sha256(body.key), user.key_hash)) return refuse('That password is not right.');
      await setPassword(user.id, body.newKey, session);
      return json({ ok: true });
    }
    // Without a name it's the owner, as before accounts existed.
    const name = cleanName(body.name ?? '');
    const found = body.name === undefined ? await userBy('id', OWNER) : name && await userBy('name', name);
    if (!await same(await sha256(body.key), found?.key_hash) || !found) return refuse('That username or password is not right.');
    return newSession(env, found);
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
