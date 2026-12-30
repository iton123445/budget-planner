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

test('password guessing is slowed down', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await call('/api/login', { key: 'd'.repeat(64) }, { ip: '9.9.9.9' })).status, 401);
  assert.equal((await call('/api/login', { key: KEY }, { ip: '9.9.9.9' })).status, 429);
  assert.equal((await call('/api/login', { key: KEY }, { ip: '8.8.8.8' })).status, 200);
});
