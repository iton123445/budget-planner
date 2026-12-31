// node test/e2e.mjs seed|check : fills the local test server, then checks what the phone sent back.
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { today } from '../public/calc.js';
const site = 'http://127.0.0.1:8787/api/', salt = '00112233445566778899aabbccddeeff';
const key = pbkdf2Sync('local-test-only-1', Buffer.from(salt, 'hex'), 600000, 32, 'sha256').toString('hex');
const post = async (path, body, token) => {
  const res = await fetch(site + path, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  assert.equal(res.status, 200, path);
  return res.json();
};
const rec = (id, type, data) => ({ id, type, updatedAt: Date.now(), deleted: false, data });
if (process.argv[2] === 'seed') {
  const { token } = await post('setup', { code: 'local-test-code', name: 'tester', salt, key });
  await post('sync', { since: 0, changes: [
    rec('settings', 'settings', { currency: 'PHP', savingsPlan: 0, goalName: 'Laptop', goalCents: 3000000 }),
    rec('i1', 'income', { name: 'Gift', cents: 100000, date: today(), received: true, salary: false }),
    rec('b1', 'bill', { name: 'Water', cents: 20000, due: today(), monthly: false }),
    rec('p1', 'payday', { name: 'Salary', cents: 30000, notify: true, unit: 'week', interval: 1, days: [0, 1, 2, 3, 4, 5, 6], from: today() })
  ] }, token);
} else {
  const { token } = await post('login', { name: 'tester', key });
  const { changes } = await post('sync', { since: 0, changes: [] }, token);
  assert.deepEqual(changes.filter(r => r.type === 'expense').map(r => [r.data.category, r.data.cents]).sort(), [['Food', 5000], ['Pets', 500]]);
  assert.deepEqual(changes.find(r => r.id === 'settings').data.categories, ['Pets']);
  assert.equal(changes.find(r => r.id === `b1:${today().slice(0, 7)}`)?.type, 'payment');
  assert.equal(changes.find(r => r.id === `p1:${today()}`)?.data.received, true);
  const phone = changes.find(r => r.type === 'bill' && r.data.months === 8);
  assert.equal(changes.find(r => r.data.billId === phone?.id && !r.deleted)?.data.cents, 1000);
  console.log('The phone app and the server agree.');
}
