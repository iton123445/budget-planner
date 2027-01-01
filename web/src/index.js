const TYPES = new Set(['income', 'bill', 'payment', 'expense', 'saving', 'settings', 'rollover', 'payday']);
const SESSION_MS = 180 * 86400000, WINDOW_MS = 15 * 60000, MAX_TRIES = 10;
const RESET_MS = 86400000, MAX_WAITING = 50;
// The person who set the planner up. Only they can approve, pause, reset and remove people.
const OWNER = 'owner';

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const fail = (status, error) => json({ error }, status);
const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha256 = async text => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
// Both sides are hashed first, so the comparison time says nothing about the secret.
const same = async (a, b) => (await sha256(String(a))) === (await sha256(String(b)));

// The 3rd wrong password in a row locks login for 30 seconds. Each one after that locks it for longer, up to 2 hours.
const LOCKS = [0, 30, 120, 600, 1800, 3600, 7200].map(s => s * 1000), LOCK_MEMORY = 86400000;
// Wrong tries from everywhere together lock a username too, but much later, so a stranger can't easily lock someone out.
const FREE_TRIES = 2, FREE_TRIES_ANYWHERE = 29;
const waitText = ms => { const s = Math.ceil(ms / 1000), [n, unit] = s < 60 ? [s, 'second'] : s < 3600 ? [Math.ceil(s / 60), 'minute'] : [Math.ceil(s / 3600), 'hour']; return `${n} ${unit}${n === 1 ? '' : 's'}`; };
const locked = ms => json({ error: `Too many wrong tries. Try again in ${waitText(ms)}.`, retryAfter: Math.ceil(ms / 1000) }, 429);
/** Counts a try as wrong before the password is checked, so many tries at once can't slip through. */
async function countTry(env, ip, name) {
  const now = Date.now(), net = ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip, mine = `${net} ${name}`, all = `* ${name}`;
  const until = async () => (await env.DB.prepare('SELECT max(until) AS until FROM locks WHERE key IN (?, ?)').bind(mine, all).first()).until ?? 0;
  const before = await until();
  if (before > now) return { wait: before - now };
  const count = (key, free, only) => env.DB.prepare(`INSERT INTO locks VALUES (?1, 1, 0, ?2) ON CONFLICT (key) DO UPDATE SET at = ?2,
    fails = CASE WHEN at < ?3 THEN 1 ELSE fails + 1 END,
    until = ?2 + CASE WHEN at < ?3 THEN 0 ELSE json_extract(?4, '$[' || CAST(min(max(fails + 1 - ?5, 0), ${LOCKS.length - 1}) AS INTEGER) || ']') END ${only} RETURNING until`).bind(key, now, now - LOCK_MEMORY, JSON.stringify(LOCKS), free);
  const counted = await count(mine, FREE_TRIES, 'WHERE until <= ?2').first();
  if (!counted) return { wait: Math.max(1000, await until() - now) };
  const everywhere = await count(all, FREE_TRIES_ANYWHERE, '').first();
  return { next: Math.max(0, counted.until - now, everywhere.until - now), clear: () => env.DB.prepare('DELETE FROM locks WHERE key IN (?, ?)').bind(mine, all).run() };
}

const hexOf = (v, n) => typeof v === 'string' && v.length === n && /^[0-9a-f]+$/.test(v);
const BAD = 'That data could not be read.';
const cleanName = v => typeof v === 'string' && /^[a-z0-9][a-z0-9._-]{2,29}$/.test(v.trim().toLowerCase()) ? v.trim().toLowerCase() : null;
const BAD_NAME = 'Use 3 to 30 letters or numbers for the username. Dots, dashes and underscores are fine too.';
const publicUser = u => ({ id: u.id, name: u.name, owner: u.id === OWNER });

// Reset codes: 16 letters and digits, without look-alikes. Only their hash is stored.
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
    && r.data && typeof r.data === 'object' && !Array.isArray(r.data) && JSON.stringify(r.data).length <= 4000;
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
    env.DB.prepare("SELECT seq, (SELECT count(*) FROM users WHERE status = 'waiting') AS waiting FROM users WHERE id = ?").bind(user.id)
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
    ...(user.id === OWNER ? { waiting: results[1].results[0].waiting } : {}),
    cursor: results[1].results[0].seq,
    changes: results[0].results.map(r => ({ id: r.id, type: r.type, updatedAt: r.updated_at, deleted: !!r.deleted, data: JSON.parse(r.data) }))
  });
}

/** What only the owner can do. Nothing here returns anyone's entries. */
async function manage(env, path, body) {
  const now = Date.now();
  if (path === '/api/people') {
    const { results } = await env.DB.prepare(`SELECT id, name, about, status, created_at,
      (SELECT max(expires_at) FROM logins WHERE user_id = users.id) AS until FROM users ORDER BY created_at`).all();
    return json({ people: results.map(u => ({ ...publicUser(u), about: u.about, status: u.status, since: u.created_at, lastLogin: u.until && u.until - SESSION_MS })) });
  }
  if (path === '/api/decline-all') {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM entries WHERE user_id IN (SELECT id FROM users WHERE status = 'waiting')"),
      env.DB.prepare("DELETE FROM users WHERE status = 'waiting'")
    ]);
    return json({ ok: true });
  }
  const person = await env.DB.prepare('SELECT id, name, status FROM users WHERE id = ?').bind(String(body.id)).first();
  if (!person || person.id === OWNER) return fail(404, 'That person was not found.');
  const forget = ['DELETE FROM logins WHERE user_id = ?', 'DELETE FROM invites WHERE user_id = ?'].map(sql => env.DB.prepare(sql).bind(person.id));
  if (path === '/api/reset-link') {
    if (person.status !== 'active') return fail(409, 'Approve this person first.');
    const code = newCode(), expires = now + RESET_MS;
    await env.DB.batch([
      env.DB.prepare('DELETE FROM invites WHERE expires_at <= ? OR user_id = ?').bind(now, person.id),
      env.DB.prepare('INSERT INTO invites VALUES (?, ?, ?)').bind(await codeHash(code), person.id, expires)
    ]);
    return json({ code, expires });
  }
  if (path === '/api/access') {
    if (body.status !== 'active' && body.status !== 'paused') return fail(400, BAD);
    await env.DB.batch([env.DB.prepare('UPDATE users SET status = ? WHERE id = ?').bind(body.status, person.id), ...(body.status === 'paused' ? forget : [])]);
    return json({ ok: true });
  }
  await env.DB.batch([env.DB.prepare('DELETE FROM entries WHERE user_id = ?').bind(person.id), ...forget, env.DB.prepare('DELETE FROM users WHERE id = ?').bind(person.id)]);
  return json({ ok: true });
}
const OWNER_ONLY = ['/api/people', '/api/access', '/api/reset-link', '/api/remove', '/api/decline-all'];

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
    user = await env.DB.prepare('SELECT u.* FROM logins l JOIN users u ON u.id = l.user_id WHERE l.token_hash = ? AND l.expires_at > ? AND u.status = \'active\'').bind(session, Date.now()).first();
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
    const refuse = async (message, next = 0) => {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM attempts WHERE at <= ?').bind(from),
        env.DB.prepare('INSERT INTO attempts VALUES (?, ?)').bind(ip, now),
        env.DB.prepare('DELETE FROM locks WHERE at < ?').bind(now - LOCK_MEMORY)
      ]);
      return next ? json({ error: `${message} You can try again in ${waitText(next)}.`, retryAfter: Math.ceil(next / 1000) }, 401) : fail(401, message);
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
      const claimed = await env.DB.prepare('INSERT OR IGNORE INTO users (id, name, salt, key_hash, created_at) VALUES (?, ?, ?, ?, ?)').bind(OWNER, name, body.salt, await sha256(body.key), now).run();
      return claimed.meta.changes ? newSession(env, { id: OWNER, name }) : fail(409, 'This planner is already set up. Log in instead.');
    }
    if (path === '/api/join') {
      // Anyone may ask. The account stays locked until the owner approves it.
      const name = cleanName(body.name), about = typeof body.about === 'string' ? body.about.trim().slice(0, 60) : '', id = crypto.randomUUID();
      if (!name) return fail(400, BAD_NAME);
      if (!about) return fail(400, 'Add your name, so the owner knows who you are.');
      if (!/^[A-Z]{3}$/.test(body.currency)) return fail(400, BAD);
      if (!await userBy('id', OWNER)) return fail(409, 'This planner isn’t set up yet.');
      if ((await env.DB.prepare("SELECT count(*) AS n FROM users WHERE status = 'waiting'").first()).n >= MAX_WAITING) return fail(429, 'Too many people are waiting for approval. Try again later.');
      const settings = JSON.stringify({ currency: body.currency, savingsPlan: 0, goalName: '', goalCents: 0 });
      const [made] = await env.DB.batch([
        env.DB.prepare("INSERT OR IGNORE INTO users (id, name, salt, key_hash, seq, created_at, status, about) VALUES (?, ?, ?, ?, 1, ?, 'waiting', ?)").bind(id, name, body.salt, await sha256(body.key), now, about),
        env.DB.prepare("INSERT INTO entries (user_id, id, type, updated_at, deleted, data, seq) SELECT id, 'settings', 'settings', ?, 0, ?, 1 FROM users WHERE id = ?").bind(now, settings, id),
        env.DB.prepare('INSERT INTO attempts VALUES (?, ?)').bind(ip, now) // Requests count as tries, so one person can't flood the list.
      ]);
      return made.meta.changes ? json({ waiting: true }) : fail(409, 'That username is taken. Try another.');
    }
    if (path === '/api/reset') {
      const id = await isSetupCode() ? OWNER : (await env.DB.prepare('DELETE FROM invites WHERE code_hash = ? AND user_id IS NOT NULL AND expires_at > ? RETURNING user_id').bind(await codeHash(body.code), now).first())?.user_id;
      if (!id) return refuse('That code is not right, was already used, or is too old.');
      const person = await userBy('id', id);
      if (!person) return fail(409, 'This planner isn’t set up yet.');
      await setPassword(id, body.key, '');
      await env.DB.prepare("DELETE FROM locks WHERE substr(key, instr(key, ' ') + 1) = ?").bind(person.name).run();
      return newSession(env, person);
    }
    if (path === '/api/password') {
      if (!hexOf(body.newKey, 64)) return fail(400, BAD);
      const tried = await countTry(env, ip, user.name);
      if (tried.wait) return locked(tried.wait);
      if (!await same(await sha256(body.key), user.key_hash)) return refuse('That password is not right.', tried.next);
      await tried.clear();
      await setPassword(user.id, body.newKey, session);
      return json({ ok: true });
    }
    // Without a name it's the owner, as before accounts existed.
    const name = cleanName(body.name ?? '');
    const found = body.name === undefined ? await userBy('id', OWNER) : name && await userBy('name', name);
    const tried = await countTry(env, ip, found?.name ?? name ?? '?');
    if (tried.wait) return locked(tried.wait);
    if (!await same(await sha256(body.key), found?.key_hash) || !found) return refuse('That username or password is not right.', tried.next);
    await tried.clear();
    if (found.status === 'waiting') return fail(403, 'Your account is waiting for approval. Try again after the owner approves it.');
    if (found.status !== 'active') return fail(403, 'Your account is paused. Ask the person who runs this site.');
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
