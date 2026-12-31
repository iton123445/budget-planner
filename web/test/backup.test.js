import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeBackup, readBackup, toRestore } from '../public/backup.js';

const cases = JSON.parse(readFileSync(new URL('../../shared/cases.json', import.meta.url)));
const rec = (id, cents, deleted = false) => ({ id, type: 'expense', updatedAt: 5, deleted, data: { cents, category: 'Food', note: '', date: '2027-01-01' } });

test('every kind of entry survives a backup', () => {
  for (const c of cases) {
    const all = c.records.map(r => ({ updatedAt: 1, deleted: false, ...r }));
    assert.deepEqual(readBackup(makeBackup(all)), all);
  }
});
test('files that are not a good backup are refused', () => {
  const wrap = records => JSON.stringify({ app: 'budget-planner', version: 1, records });
  const bad = data => wrap([{ ...rec('a', 1), data: { ...rec('a', 1).data, ...data } }]);
  for (const text of ['', 'hello', '[]', '{}', wrap([{}]), wrap([{ ...rec('a', 1), type: 'x' }]), bad({ cents: '5' }), bad({ cents: 1.5 }), bad({ date: '2027-13-01' }), bad({ date: '2027-02-30' })])
    assert.throws(() => readBackup(text), /backup/, text);
});
test('erased entries fit in a backup, and an older backup brings them back', () => {
  const erased = { ...rec('a', 1, true), data: {} };
  assert.deepEqual(readBackup(makeBackup([erased])), [erased]);
  assert.throws(() => readBackup(makeBackup([{ ...erased, deleted: false }])), /damaged/);
  assert.deepEqual(toRestore([erased], [rec('a', 1)]), [rec('a', 1)]);
});
test('restore brings back lost entries and keeps newer ones', () => {
  const now = [rec('same', 1), rec('changed', 9), rec('lost', 3, true), rec('added-later', 4), rec('kept', 6)];
  const back = toRestore(now, [rec('same', 1), rec('changed', 2), rec('lost', 3), rec('gone', 5), rec('kept', 6, true)]);
  assert.deepEqual(back.map(r => [r.id, r.data.cents]), [['changed', 2], ['lost', 3], ['gone', 5]]);
});

test('icons are kept, and a broken one is refused', async () => {
  const { makeBackup, readBackup } = await import('../public/backup.js');
  const settings = icons => ({ id: 'settings', type: 'settings', updatedAt: 1, deleted: false, data: { currency: 'PHP', savingsPlan: 0, goalName: '', goalCents: 0, icons } });
  const bill = icon => ({ id: 'b1', type: 'bill', updatedAt: 1, deleted: false, data: { name: 'TV', cents: 100, due: '2026-12-31', monthly: true, icon } });
  assert.equal(readBackup(makeBackup([settings({ Pets: 'paw-print' }), bill('tv')])).length, 2);
  assert.throws(() => readBackup(makeBackup([settings({ Pets: 5 })])));
  assert.throws(() => readBackup(makeBackup([bill(5)])));
});
