import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import worker from '../src/index.js';

let proxy, env, token;
const KEY = 'a'.repeat(64), SALT = 'b'.repeat(32);
before(async () => {
  proxy = await getPlatformProxy({ persist: false });
  env = { DB: proxy.env.DB, SETUP_CODE: 'test-setup-code' };
  const sql = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
  await env.DB.batch(sql.replace(/--.*$/gm, '').split(';').filter(s => s.trim()).map(s => env.DB.prepare(s)));
});
after(() => proxy.dispose());

async function call(path, body, { auth, ip = '1.1.1.1' } = {}) {
  const res = await worker.fetch(new Request('https://x.test' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'cf-connecting-ip': ip, ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  }), env);
  return { status: res.status, body: await res.json() };
}
const expense = (id, updatedAt, cents, deleted = false) =>
  ({ id, type: 'expense', updatedAt, deleted, data: { cents, category: 'Food', note: '<b>hi</b>', date: '2027-01-01' } });

test('setup needs the right code and works only once', async () => {
  assert.deepEqual((await call('/api/status')).body, { ready: false, salt: null });
  assert.equal((await call('/api/login', { key: KEY })).status, 401);
  assert.equal((await call('/api/setup', { code: 'wrong', salt: SALT, key: KEY })).status, 401);
  const ok = await call('/api/setup', { code: 'test-setup-code', salt: SALT, key: KEY });
  assert.equal(ok.status, 200);
  token = ok.body.token;
  assert.equal((await call('/api/setup', { code: 'test-setup-code', salt: SALT, key: 'c'.repeat(64) })).status, 409);
  assert.deepEqual((await call('/api/status')).body, { ready: true, salt: SALT });
});

test('sync is refused without a login', async () => {
  assert.equal((await call('/api/sync', { since: 0, changes: [] })).status, 401);
  assert.equal((await call('/api/sync', { since: 0, changes: [] }, { auth: 'nope' })).status, 401);
});

test('entries travel between devices, newest edit wins, deletions travel too', async () => {
  const phone = (await call('/api/login', { key: KEY })).body.token;
  const first = await call('/api/sync', { since: 0, changes: [expense('e1', 1000, 500)] }, { auth: token });
  assert.equal(first.status, 200);
  const pulled = await call('/api/sync', { since: 0, changes: [] }, { auth: phone });
  assert.deepEqual(pulled.body.changes, [expense('e1', 1000, 500)]);

  await call('/api/sync', { since: 0, changes: [expense('e1', 3000, 700)] }, { auth: phone });
  const stale = await call('/api/sync', { since: first.body.cursor, changes: [expense('e1', 2000, 600)] }, { auth: token });
  assert.equal(stale.body.changes[0].data.cents, 700);

  const gone = await call('/api/sync', { since: stale.body.cursor, changes: [expense('e1', 4000, 700, true)] }, { auth: token });
  const seen = await call('/api/sync', { since: stale.body.cursor, changes: [] }, { auth: phone });
  assert.equal(seen.body.changes[0].deleted, true);
  assert.deepEqual((await call('/api/sync', { since: gone.body.cursor, changes: [] }, { auth: phone })).body.changes, []);
});

test('a device clock in the future cannot block later edits', async () => {
  await call('/api/sync', { since: 0, changes: [expense('e2', Date.now() + 9e9, 100)] }, { auth: token });
  const later = await call('/api/sync', { since: 0, changes: [expense('e2', Date.now() + 60, 200)] }, { auth: token });
  assert.ok(later.body.changes.find(c => c.id === 'e2').updatedAt <= Date.now() + 1000);
});

test('500 entries fit in one sync, malformed ones are refused', async () => {
  const many = Array.from({ length: 500 }, (_, i) => expense('m' + i, 1000, i + 1));
  const res = await call('/api/sync', { since: 0, changes: many }, { auth: token });
  assert.equal(res.body.changes.filter(c => c.id.startsWith('m')).length, 500);
  for (const bad of [[{}], [null], [{ ...expense('x', 1, 1), type: 'hack' }], [{ ...expense('x', 1, 1), data: 'text' }], 'no'])
    assert.equal((await call('/api/sync', { since: 0, changes: bad }, { auth: token })).status, 400);
});

test('logout ends that login only', async () => {
  const other = (await call('/api/login', { key: KEY })).body.token;
  assert.equal((await call('/api/logout', {}, { auth: other })).status, 200);
  assert.equal((await call('/api/sync', { since: 0, changes: [] }, { auth: other })).status, 401);
  assert.equal((await call('/api/sync', { since: 0, changes: [] }, { auth: token })).status, 200);
});

test('changing the password needs the old one and logs out other devices', async () => {
  const NEW = 'e'.repeat(64), SALT2 = 'f'.repeat(32), ip = '7.7.7.7';
  const phone = (await call('/api/login', { key: KEY })).body.token;
  assert.equal((await call('/api/password', { key: KEY, newKey: NEW, salt: SALT2 })).status, 401);
  assert.equal((await call('/api/password', { key: NEW, newKey: NEW, salt: SALT2 }, { auth: token, ip })).status, 401);
  assert.equal((await call('/api/password', { key: KEY, newKey: 'short', salt: SALT2 }, { auth: token, ip })).status, 400);
  assert.equal((await call('/api/password', { key: KEY, newKey: NEW, salt: SALT2 }, { auth: token, ip })).status, 200);
  assert.equal((await call('/api/status')).body.salt, SALT2);
  assert.equal((await call('/api/login', { key: KEY }, { ip })).status, 401);
  assert.equal((await call('/api/login', { key: NEW }, { ip })).status, 200);
  assert.equal((await call('/api/sync', { since: 0, changes: [] }, { auth: phone })).status, 401);
  assert.equal((await call('/api/sync', { since: 0, changes: [] }, { auth: token })).status, 200);
});

test('a forgotten password is reset with the setup code, entries stay', async () => {
  const ip = '6.6.6.6';
  assert.equal((await call('/api/reset', { code: 'wrong', key: KEY, salt: SALT }, { ip })).status, 401);
  const old = token;
  const res = await call('/api/reset', { code: 'test-setup-code', key: KEY, salt: SALT }, { ip });
  assert.equal(res.status, 200);
  token = res.body.token;
  assert.equal((await call('/api/sync', { since: 0, changes: [] }, { auth: old })).status, 401);
  assert.ok((await call('/api/sync', { since: 0, changes: [] }, { auth: token })).body.changes.length > 0);
  assert.equal((await call('/api/login', { key: KEY }, { ip })).status, 200);
});

const FAM = '1'.repeat(64), FAM_SALT = '2'.repeat(32);
let family;
const JOIN = { name: 'Ana', about: 'Ana from work', key: FAM, salt: FAM_SALT, currency: 'PHP' };
const people = async () => (await call('/api/people', {}, { auth: token })).body.people;
test('anyone can ask for an account, but it stays locked until approved', async () => {
  const ip = '5.5.5.5';
  for (const bad of [{ name: 'x' }, { about: ' ' }, { currency: 'pesos' }, { key: 'short' }]) assert.equal((await call('/api/join', { ...JOIN, ...bad }, { ip })).status, 400);
  assert.equal((await call('/api/join', { ...JOIN, name: 'OWNER' }, { ip })).status, 409);
  assert.deepEqual((await call('/api/join', JOIN, { ip })).body, { waiting: true });
  assert.equal((await call('/api/join', JOIN, { ip })).status, 409);
  assert.equal((await call('/api/login', { name: 'ana', key: '9'.repeat(64) }, { ip })).status, 401);
  const locked = await call('/api/login', { name: 'ana', key: FAM }, { ip });
  assert.equal(locked.status, 403);
  assert.equal(locked.body.token, undefined);
  assert.equal((await call('/api/sync', { since: 0, changes: [] }, { auth: token })).body.waiting, 1);
  const ana = (await people()).find(p => p.name === 'ana');
  assert.deepEqual([ana.status, ana.about, ana.owner, ana.lastLogin], ['waiting', 'Ana from work', false, null]);
  assert.equal((await call('/api/reset-link', { id: ana.id }, { auth: token })).status, 409);
  assert.equal((await call('/api/access', { id: ana.id, status: 'owner' }, { auth: token })).status, 400);
  assert.equal((await call('/api/access', { id: ana.id, status: 'active' }, { auth: token })).status, 200);
  family = (await call('/api/login', { name: 'ana', key: FAM }, { ip })).body;
  assert.equal(family.user.owner, false);
  assert.equal((await call('/api/login', { key: FAM }, { ip })).status, 401);
  const first = (await call('/api/sync', { since: 0, changes: [] }, { auth: family.token })).body;
  assert.equal('waiting' in first, false);
  assert.deepEqual(first.changes.map(c => [c.id, c.data.currency]), [['settings', 'PHP']]);
});

test('accounts never see or change each other’s entries', async () => {
  const at = Date.now() - 5000;
  await call('/api/sync', { since: 0, changes: [expense('shared-id', at, 111)] }, { auth: token });
  const theirs = await call('/api/sync', { since: 0, changes: [expense('shared-id', at + 1000, 222), expense('e1', Date.now(), 1)] }, { auth: family.token });
  assert.deepEqual(theirs.body.changes.filter(c => c.type === 'expense').map(c => [c.id, c.data.cents]).sort(), [['e1', 1], ['shared-id', 222]]);
  const mine = (await call('/api/sync', { since: 0, changes: [] }, { auth: token })).body.changes;
  assert.equal(mine.find(c => c.id === 'shared-id').data.cents, 111);
  assert.equal(mine.find(c => c.id === 'e1').deleted, true);
});

test('only the owner manages people, and sees no entries', async () => {
  for (const path of ['people', 'access', 'reset-link', 'remove', 'decline-all']) {
    assert.equal((await call('/api/' + path, { id: 'owner', status: 'paused' }, { auth: family.token })).status, 403, path);
    assert.equal((await call('/api/' + path, {})).status, 401, path);
  }
  assert.deepEqual((await people()).map(p => Object.keys(p).sort().join()), Array(2).fill('about,id,lastLogin,name,owner,since,status'));
  for (const path of ['access', 'reset-link', 'remove']) assert.equal((await call('/api/' + path, { id: 'owner', status: 'paused' }, { auth: token })).status, 404, path);
});

test('pausing locks someone out at once and keeps their entries', async () => {
  const ip = '5.5.5.6', { id } = family.user;
  const count = (await call('/api/sync', { since: 0, changes: [] }, { auth: family.token })).body.changes.length;
  const { code } = (await call('/api/reset-link', { id }, { auth: token })).body;
  await call('/api/access', { id, status: 'paused' }, { auth: token });
  assert.equal((await call('/api/sync', { since: 0, changes: [] }, { auth: family.token })).status, 401);
  assert.equal((await call('/api/login', { name: 'ana', key: FAM }, { ip })).status, 403);
  assert.equal((await call('/api/reset', { code, key: FAM, salt: FAM_SALT }, { ip })).status, 401);
  await call('/api/access', { id, status: 'active' }, { auth: token });
  family = (await call('/api/login', { name: 'ana', key: FAM }, { ip })).body;
  assert.equal((await call('/api/sync', { since: 0, changes: [] }, { auth: family.token })).body.changes.length, count);
});

test('requests are limited, and can be declined together', async () => {
  const codes = [];
  for (let i = 0; i < 11; i++) codes.push((await call('/api/join', { ...JOIN, name: 'spam' + i }, { ip: '4.4.4.4' })).status);
  assert.deepEqual(codes, [...Array(10).fill(200), 429]);
  await env.DB.prepare("INSERT INTO users (id, name, salt, key_hash, created_at, status) SELECT 'w' || value, 'w' || value, '', '', 0, 'waiting' FROM json_each(?)").bind(JSON.stringify(Array.from({ length: 40 }, (_, i) => i))).run();
  assert.equal((await call('/api/join', { ...JOIN, name: 'late' }, { ip: '4.4.4.5' })).status, 429);
  await call('/api/decline-all', {}, { auth: token });
  assert.deepEqual((await people()).map(p => p.status), ['active', 'active']);
  assert.equal((await env.DB.prepare('SELECT count(*) AS n FROM entries WHERE user_id NOT IN (SELECT id FROM users)').first()).n, 0);
});

test('a reset code changes only that person’s password', async () => {
  const ip = '3.3.3.3', NEXT = '3'.repeat(64);
  const { code } = (await call('/api/reset-link', { id: family.user.id }, { auth: token })).body;
  const old = family.token, res = await call('/api/reset', { code, key: NEXT, salt: FAM_SALT }, { ip });
  assert.equal(res.body.user.id, family.user.id);
  family = res.body;
  assert.equal((await call('/api/reset', { code, key: NEXT, salt: FAM_SALT }, { ip })).status, 401);
  assert.equal((await call('/api/sync', { since: 0, changes: [] }, { auth: old })).status, 401);
  assert.equal((await call('/api/sync', { since: 0, changes: [] }, { auth: token })).status, 200);
  assert.equal((await call('/api/login', { key: KEY }, { ip })).status, 200);
});

test('usernames can change, and the salt request does not reveal who has an account', async () => {
  assert.equal((await call('/api/rename', { name: family.user.name }, { auth: token })).status, 409);
  assert.equal((await call('/api/rename', { name: 'a b' }, { auth: token })).status, 400);
  assert.equal((await call('/api/rename', { name: 'Boss' }, { auth: token })).body.user.name, 'boss');
  assert.equal((await call('/api/salt', { name: 'BOSS ' })).body.salt, SALT);
  const guess = (await call('/api/salt', { name: 'nobody' })).body;
  assert.match(guess.salt, /^[0-9a-f]{32}$/);
  assert.deepEqual((await call('/api/salt', { name: 'nobody' })).body, guess);
});

test('removing someone deletes their data and nothing else', async () => {
  const before = (await call('/api/sync', { since: 0, changes: [] }, { auth: token })).body.changes.length;
  assert.equal((await call('/api/remove', { id: family.user.id }, { auth: token })).status, 200);
  assert.equal((await call('/api/sync', { since: 0, changes: [] }, { auth: family.token })).status, 401);
  assert.equal((await env.DB.prepare('SELECT count(*) AS n FROM entries WHERE user_id = ?').bind(family.user.id).first()).n, 0);
  assert.equal((await call('/api/sync', { since: 0, changes: [] }, { auth: token })).body.changes.length, before);
});

test('password guessing is slowed down', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await call('/api/login', { name: 'guess' + i, key: 'd'.repeat(64) }, { ip: '9.9.9.9' })).status, 401);
  assert.equal((await call('/api/login', { key: KEY }, { ip: '9.9.9.9' })).status, 429);
  assert.equal((await call('/api/login', { key: KEY }, { ip: '8.8.8.8' })).status, 200);
});

test('wrong passwords lock a username for longer and longer', async () => {
  const ip = '7.7.7.7', wrong = (from = ip) => call('/api/login', { name: 'boss', key: 'd'.repeat(64) }, { ip: from }), right = (from = ip) => call('/api/login', { name: 'boss', key: KEY }, { ip: from });
  const later = () => env.DB.prepare('UPDATE locks SET until = 0').run();
  const waits = [];
  for (let i = 0; i < 9; i++) { const r = await wrong(); assert.equal(r.status, 401); waits.push(r.body.retryAfter ?? 0); await later(); await env.DB.prepare('DELETE FROM attempts').run(); }
  assert.deepEqual(waits, [0, 0, 30, 120, 600, 1800, 3600, 7200, 7200]);
  const last = await wrong();
  assert.match(last.body.error, /not right\. You can try again in 2 hours\.$/);
  // While locked, even the right password has to wait, but other connections are not locked out.
  assert.deepEqual([(await right()).status, (await right('7.7.7.8')).status], [429, 200]);
  await later();
  assert.equal((await right()).status, 200);
  assert.equal((await wrong()).body.retryAfter, undefined); // Starts over after logging in.
  // Many tries at the same moment count one by one.
  const burst = await Promise.all(Array.from({ length: 8 }, () => wrong('7.7.7.9')));
  assert.equal(burst.filter(r => r.status === 401).length, 3);
  // Guessing from many places locks the username as well.
  await env.DB.prepare('DELETE FROM locks').run();
  for (let i = 0; i < 30; i++) await wrong('6.6.6.' + i);
  assert.equal((await right('5.5.5.1')).status, 429);
  // The setup code lets the owner back in at once.
  assert.equal((await call('/api/reset', { code: 'test-setup-code', key: KEY, salt: SALT }, { ip: '5.5.5.2' })).status, 200);
  assert.equal((await right('5.5.5.1')).status, 200);
});

test('a planner from before accounts keeps its login and entries', async () => {
  const old = await getPlatformProxy({ persist: false }), db = old.env.DB;
  const run = sql => db.batch(sql.replace(/--.*$/gm, '').split(';').filter(s => s.trim()).map(s => db.prepare(s)));
  const saved = env;
  try {
    await run(`DROP TABLE IF EXISTS users; DROP TABLE IF EXISTS entries; DROP TABLE IF EXISTS logins; DROP TABLE IF EXISTS invites; DROP TABLE IF EXISTS attempts;
      CREATE TABLE records (id TEXT PRIMARY KEY, type TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL, data TEXT NOT NULL, seq INTEGER NOT NULL);
      CREATE TABLE meta (key TEXT PRIMARY KEY, value); CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)`);
    const sha = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(b => b.toString(16).padStart(2, '0')).join('');
    await db.batch([db.prepare('INSERT INTO meta VALUES (?, ?), (?, ?), (?, ?)').bind('seq', 7, 'salt', SALT, 'key_hash', await sha(KEY)),
      db.prepare('INSERT INTO sessions VALUES (?, ?)').bind(await sha('phone'), Date.now() + 1e9),
      db.prepare('INSERT INTO records VALUES (?, ?, ?, 0, ?, 7)').bind('r1', 'expense', 1000, JSON.stringify(expense('r1', 1000, 42).data))]);
    const upgrade = async () => { for (const f of ['schema.sql', 'upgrade-to-accounts.sql']) await run(readFileSync(new URL('../' + f, import.meta.url), 'utf8')); };
    await upgrade(); await upgrade();
    env = { DB: db, SETUP_CODE: 'test-setup-code' };
    const res = (await call('/api/sync', { since: 6, changes: [expense('r2', 2000, 43)] }, { auth: 'phone' })).body;
    assert.deepEqual([res.cursor, res.changes.map(c => c.id), res.user], [8, ['r1', 'r2'], { id: 'owner', name: 'owner', owner: true }]);
    assert.equal((await call('/api/login', { name: 'owner', key: KEY })).status, 200);
    assert.equal((await call('/api/login', { key: KEY })).status, 200);
  } finally { env = saved; await old.dispose(); }
});

test('accounts from before sign-up requests stay active', async () => {
  const old = await getPlatformProxy({ persist: false }), db = old.env.DB, saved = env;
  const run = sql => db.batch(sql.replace(/--.*$/gm, '').split(';').filter(s => s.trim()).map(s => db.prepare(s)));
  try {
    await run('DROP TABLE IF EXISTS users; CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, key_hash TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)');
    await run(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
    const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(KEY)))].map(b => b.toString(16).padStart(2, '0')).join('');
    await db.prepare("INSERT INTO users VALUES ('owner', 'owner', ?, ?, 9, 1)").bind(SALT, sha).run();
    await run(readFileSync(new URL('../upgrade-to-approval.sql', import.meta.url), 'utf8'));
    env = { DB: db, SETUP_CODE: 'test-setup-code' };
    assert.equal((await call('/api/login', { name: 'owner', key: KEY })).status, 200);
  } finally { env = saved; await old.dispose(); }
});
