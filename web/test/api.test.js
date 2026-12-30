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
  await env.DB.batch(sql.split(';').filter(s => s.trim()).map(s => env.DB.prepare(s)));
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
test('an invite makes one separate account, once', async () => {
  const ip = '5.5.5.5';
  const { code } = (await call('/api/invite', {}, { auth: token })).body;
  assert.match(code, /^([2-9A-Z]{4}-){3}[2-9A-Z]{4}$/);
  assert.equal((await call('/api/join', { code: 'AAAA-AAAA-AAAA-AAAA', name: 'ana', key: FAM, salt: FAM_SALT }, { ip })).status, 401);
  assert.equal((await call('/api/join', { code, name: 'x', key: FAM, salt: FAM_SALT }, { ip })).status, 400);
  assert.equal((await call('/api/join', { code, name: 'OWNER', key: FAM, salt: FAM_SALT }, { ip })).status, 409);
  const both = await Promise.all(['Ana', 'ben'].map(name => call('/api/join', { code: code.toLowerCase(), name, key: FAM, salt: FAM_SALT }, { ip })));
  assert.equal(both.filter(r => r.status === 200).length, 1);
  family = both.find(r => r.status === 200).body;
  assert.equal(family.user.owner, false);
  assert.equal((await call('/api/login', { name: family.user.name, key: FAM }, { ip })).status, 200);
  assert.equal((await call('/api/login', { key: FAM }, { ip })).status, 401);
});

test('accounts never see or change each other’s entries', async () => {
  const at = Date.now() - 5000;
  assert.deepEqual((await call('/api/sync', { since: 0, changes: [] }, { auth: family.token })).body.changes, []);
  await call('/api/sync', { since: 0, changes: [expense('shared-id', at, 111)] }, { auth: token });
  const theirs = await call('/api/sync', { since: 0, changes: [expense('shared-id', at + 1000, 222), expense('e1', Date.now(), 1)] }, { auth: family.token });
  assert.deepEqual(theirs.body.changes.map(c => [c.id, c.data.cents]).sort(), [['e1', 1], ['shared-id', 222]]);
  const mine = (await call('/api/sync', { since: 0, changes: [] }, { auth: token })).body.changes;
  assert.equal(mine.find(c => c.id === 'shared-id').data.cents, 111);
  assert.equal(mine.find(c => c.id === 'e1').deleted, true);
});

test('only the owner manages people, and sees no entries', async () => {
  for (const path of ['people', 'invite', 'uninvite', 'remove']) {
    assert.equal((await call('/api/' + path, { id: 'owner' }, { auth: family.token })).status, 403, path);
    assert.equal((await call('/api/' + path, {})).status, 401, path);
  }
  const list = (await call('/api/people', {}, { auth: token })).body;
  assert.deepEqual(list.people.map(p => Object.keys(p).sort().join()), Array(2).fill('id,name,owner,since'));
  assert.equal((await call('/api/remove', { id: 'owner' }, { auth: token })).status, 404);
  assert.equal((await call('/api/invite', { id: 'owner' }, { auth: token })).status, 404);
  const { code } = (await call('/api/invite', {}, { auth: token })).body;
  assert.equal((await call('/api/people', {}, { auth: token })).body.invites, 1);
  await call('/api/uninvite', {}, { auth: token });
  assert.equal((await call('/api/join', { code, name: 'carl', key: FAM, salt: FAM_SALT }, { ip: '4.4.4.4' })).status, 401);
});

test('old invites stop working', async () => {
  const { code } = (await call('/api/invite', {}, { auth: token })).body;
  await env.DB.prepare('UPDATE invites SET expires_at = 1').run();
  assert.equal((await call('/api/join', { code, name: 'carl', key: FAM, salt: FAM_SALT }, { ip: '4.4.4.4' })).status, 401);
});

test('a reset code changes only that person’s password', async () => {
  const ip = '3.3.3.3', NEXT = '3'.repeat(64);
  const { code } = (await call('/api/invite', { id: family.user.id }, { auth: token })).body;
  assert.equal((await call('/api/join', { code, name: 'dan', key: FAM, salt: FAM_SALT }, { ip })).status, 401);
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
  for (let i = 0; i < 10; i++) assert.equal((await call('/api/login', { key: 'd'.repeat(64) }, { ip: '9.9.9.9' })).status, 401);
  assert.equal((await call('/api/login', { key: KEY }, { ip: '9.9.9.9' })).status, 429);
  assert.equal((await call('/api/login', { key: KEY }, { ip: '8.8.8.8' })).status, 200);
});

test('a planner from before accounts keeps its login and entries', async () => {
  const old = await getPlatformProxy({ persist: false }), db = old.env.DB;
  const run = sql => db.batch(sql.replace(/^--.*$/gm, '').split(';').filter(s => s.trim()).map(s => db.prepare(s)));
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
