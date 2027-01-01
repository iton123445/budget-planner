import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { summary, reminders, leftoverPrompt, parseCents, paydayReminders, dueIncome, salaryFor, upcomingBills, plans, cheer, clearing, savingDue, arrangeBills, recap, recapReady, praise, shareWords, recapShown, countingUp, perDay } from '../public/calc.js';

const cases = JSON.parse(readFileSync(new URL('../../shared/cases.json', import.meta.url)));
for (const c of cases) test(c.name, () => {
  assert.deepEqual(summary(c.records, c.month), c.summary);
  assert.deepEqual(reminders(c.records, c.today).map(({ name, due, days }) => ({ name, due, days })), c.reminders);
  assert.deepEqual(leftoverPrompt(c.records, c.today), c.prompt);
  if (c.upcoming) assert.deepEqual(upcomingBills(c.records, c.month).map(d => d.due), c.upcoming);
  assert.equal(cheer(c.records, c.today, String), c.cheer);
  assert.deepEqual(savingDue(c.records, c.today), c.saving ?? null);
  if (c.plans) assert.deepEqual(plans(c.records).map(({ name, paid, of, left, cents, last }) => ({ name, paid, of, left, cents, last })), c.plans);
  if (c.recap) {
    const r = recap(c.records, c.recap.end, c.recap.count);
    assert.deepEqual(r, c.recap.is);
    assert.equal(praise(r, c.recap.count, String), c.recap.praise);
    assert.deepEqual([shareWords(r, c.recap.count), shareWords(r, c.recap.count, String)], c.recap.share);
  }
  if (c.ready) assert.deepEqual(recapReady(c.records, c.today), c.ready);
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

test('a recap is ready after every 3 months, until it is opened', () => {
  const entry = { id: 'e', type: 'expense', data: { cents: 1, category: 'Food', note: '', date: '2026-01-15' } }, seen = { id: 'recap:2026-03', type: 'rollover', data: { choice: 'skip' } };
  const count = (now, ...more) => recapReady([entry, ...more], now).count;
  assert.deepEqual(['2026-01-20', '2026-02-01', '2026-04-01', '2026-05-01', '2026-07-31', '2026-10-01', '2027-01-01', '2027-04-02', '2028-01-01'].map(d => count(d)), [0, 0, 3, 0, 6, 9, 12, 3, 12]);
  assert.equal(count('2026-04-02', seen), 0);
  assert.equal(count('2026-07-02', seen), 6);
  assert.equal(recapReady([entry], '2026-02-01').next, '2026-04');
  assert.equal(recapReady([], '2026-02-01'), null);
});

test('a recap only praises what really happened', () => {
  const r = { received: 0, paid: 0, spent: 0, saved: 0, bills: 0, before: null }, say = more => praise({ ...r, ...more }, 12, String);
  assert.match(say({}), /^Nothing here yet/);
  assert.match(say({ received: 1000, saved: 250, before: 250 }), /kept 25%/);
  assert.match(say({ received: 1000, saved: 250, before: 50 }), /200 more than the year before/);
  assert.match(say({ received: 100, saved: 250 }), /Every bit/);
  assert.match(say({ received: 1000, saved: -50, paid: 10, bills: 1 }), /paid 1 bill\./);
  assert.match(say({ received: 1000 }), /kept track/);
});

test('the share picture hides amounts unless asked', () => {
  const r = { received: 987654, paid: 43210, spent: 0, saved: 98765, bills: 3, onTime: 2, finished: ['Secret phone'], months: [{ month: '2026-12', saved: 98765 }] };
  const hidden = JSON.stringify(shareWords(r, 3));
  for (const secret of ['987654', '43210', '98765', 'Secret']) assert.ok(!hidden.includes(secret), secret);
  assert.match(hidden, /9%/);
  assert.ok(!JSON.stringify(shareWords(r, 3, String)).includes('987654'), 'income is never on it');
  assert.equal(shareWords({ ...r, received: 0 }, 3).big, '1 of 3');
  assert.equal(shareWords({ ...r, saved: 0 }, 3).big, '3 bills');
  assert.equal(shareWords({ ...r, saved: 0, bills: 0, onTime: 0 }, 3).big, 'tracking');
});

test('hidden parts of a recap are gone everywhere', () => {
  const r = { received: 70001, paid: 20002, spent: 10003, saved: 30004, bills: 2, onTime: 1, finished: ['Phone'], best: '2026-12', before: 5, top: { name: 'Food', cents: 10003 }, months: [{ month: '2026-12', saved: 30004 }] };
  assert.deepEqual(recapShown(r, []), { ...r, left: 9992 });
  for (const [part, secrets] of Object.entries({ saved: ['30004'], received: ['70001'], paid: ['20002', 'Phone'], spent: ['10003', 'Food'], left: ['9992'] })) {
    const shown = recapShown(r, [part]), words = JSON.stringify([shown, praise(shown, 3, String), shareWords(shown, 3, String)]);
    for (const secret of secrets) assert.ok(!words.includes(secret), `${part}: ${secret}`);
  }
  assert.ok(!shareWords(recapShown(r, ['received']), 3).big.includes('%'));
});

test('the share video counts up to exactly what the picture says', () => {
  const r = { received: 1000, paid: 300, saved: 80, bills: 4, onTime: 1, finished: [], months: [{ month: '2026-12', saved: 80 }] }, up = (x, part, money) => countingUp(shareWords(x, 3, money), x, part, money);
  assert.deepEqual([0, .5, 1].map(p => up(r, p)), ['0%', '4%', '8%']);
  assert.deepEqual([0, .5, 1].map(p => up(r, p, String)), ['0', '40', '80']);
  assert.deepEqual([0, .5, 1].map(p => up({ ...r, saved: 0 }, p, String)), ['0', '150', '300']);
  assert.equal(up({ ...r, saved: 0, bills: 0 }, .5), 'tracking');
});
test('free money is spread over the days left, today included', () => {
  assert.deepEqual(perDay(4222350, '2027-01-01'), { days: 31, cents: 136204 });
  assert.deepEqual(perDay(5000, '2027-01-31'), { days: 1, cents: 5000 });
  assert.deepEqual(perDay(100, '2028-02-27'), { days: 3, cents: 33 });
});
