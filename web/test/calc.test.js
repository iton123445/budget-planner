import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { summary, reminders, leftoverPrompt, parseCents, paydayReminders, dueIncome, salaryFor, upcomingBills, plans, cheer, clearing, savingDue, arrangeBills } from '../public/calc.js';

const cases = JSON.parse(readFileSync(new URL('../../shared/cases.json', import.meta.url)));
for (const c of cases) test(c.name, () => {
  assert.deepEqual(summary(c.records, c.month), c.summary);
  assert.deepEqual(reminders(c.records, c.today).map(({ name, due, days }) => ({ name, due, days })), c.reminders);
  assert.deepEqual(leftoverPrompt(c.records, c.today), c.prompt);
  if (c.upcoming) assert.deepEqual(upcomingBills(c.records, c.month).map(d => d.due), c.upcoming);
  assert.equal(cheer(c.records, c.today, String), c.cheer);
  assert.deepEqual(savingDue(c.records, c.today), c.saving ?? null);
  if (c.plans) assert.deepEqual(plans(c.records).map(({ name, paid, of, left, cents, last }) => ({ name, paid, of, left, cents, last })), c.plans);
  if (c.clear) {
    const changed = clearing(c.records, c.clear.period, c.today, null), ids = f => changed.filter(f).map(r => r.id).sort();
    assert.deepEqual(ids(r => r.deleted && !Object.keys(r.data).length), c.clear.gone);
    assert.deepEqual(ids(r => !r.deleted), c.clear.skipped);
    const after = [...new Map([...c.records, ...changed].map(r => [r.id, r])).values()];
    assert.deepEqual(summary(after, c.month), c.clear.summary);
    assert.deepEqual(clearing(after, c.clear.period, c.today, null), []);
    const all = clearing(c.records, null, c.today, { currency: 'PHP' });
    assert.ok(all.every(r => r.type === 'settings' ? r.data.currency === 'PHP' : r.deleted && !Object.keys(r.data).length));
  }
  if (!c.salary) return;
  assert.deepEqual(paydayReminders(c.records, c.today).map(r => ({ name: r.data.name, date: r.data.date })), c.paydays);
  assert.deepEqual(dueIncome(c.records, c.today).map(r => r.data.date), c.due);
  assert.deepEqual(salaryFor(c.records, c.month), c.salary);
});

test('amounts are read as whole cents', () => {
  assert.equal(parseCents('1,500.50'), 150050);
  assert.equal(parseCents('0.1'), 10);
  assert.equal(parseCents(' 20 '), 2000);
  for (const bad of ['', '0', '-5', '1.234', 'abc', '1e5', '99999999999']) assert.equal(parseCents(bad), null, bad);
});

test('bills can be filtered and sorted, unpaid first', () => {
  const bill = (name, cents, due, paidOn = null) => ({ name, cents, due, paidOn });
  const list = [bill('rent', 500, '2027-01-20'), bill('Gym', 900, '2027-01-25'), bill('Water', 9000, '2027-01-02', '2027-01-02'), bill('Internet', 700, '2027-01-05')];
  const names = (show, by) => arrangeBills(list, show, by).map(b => b.name).join(' ');
  assert.equal(names('all', 'due'), 'Internet rent Gym Water');
  assert.equal(names('all', 'amount'), 'Gym Internet rent Water');
  assert.equal(names('unpaid', 'name'), 'Gym Internet rent');
  assert.equal(names('paid', 'due'), 'Water');
  assert.equal(list[0].name, 'rent'); // The list given stays as it was.
});
