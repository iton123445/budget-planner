// The same rules live in android/.../Calc.kt. Both are checked by shared/cases.json.
export const monthOf = date => date.slice(0, 7);
const pad = n => String(n).padStart(2, '0');

export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const i = y * 12 + m - 1 + n;
  return `${Math.floor(i / 12)}-${pad(i % 12 + 1)}`;
}
export function lastDay(month) {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
}
export function daysBetween(from, to) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
}
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Grouped once per list, because every screen asks for the same groups many times.
const groups = new WeakMap();
export function live(records, type) {
  let g = groups.get(records);
  if (!g) groups.set(records, g = Object.groupBy(records.filter(r => !r.deleted), r => r.type));
  return g[type] || [];
}
const sum = (list, f) => list.reduce((t, r) => t + f(r.data), 0);

/** Every bill due up to the end of `month`, with its payment if there is one. */
function duesUntil(records, month, bills = live(records, 'bill')) {
  const payments = new Map(live(records, 'payment').flatMap(p => [[`${p.data.billId}:${p.data.month}`, p], [p.data.billId, p]]));
  const out = [];
  for (const b of bills) {
    const first = monthOf(b.data.due);
    const day = b.data.due.slice(8), of = b.data.monthly && b.data.months || 0, every = b.data.every || 1;
    for (let m = first, part = 1; m <= month && (!of || part <= of); m = addMonths(m, every), part++) {
      const end = lastDay(m);
      const due = `${m}-${day}` > end ? end : `${m}-${day}`;
      const payment = payments.get(b.data.monthly ? `${b.id}:${m}` : b.id);
      out.push({ billId: b.id, month: m, name: b.data.name, due, part, of, cents: payment ? payment.data.cents : b.data.cents,
        paidOn: payment ? payment.data.paidOn : null, paymentId: payment ? payment.id : null, skipped: !!payment?.data.skipped });
      if (!b.data.monthly) break;
    }
  }
  return out;
}

/** Bills paid over a set number of months: how far along each one is. */
export function plans(records) {
  return live(records, 'bill').filter(b => b.data.monthly && b.data.months > 0).map(b => {
    const all = duesUntil(records, addMonths(monthOf(b.data.due), b.data.months - 1), [b]), paid = all.filter(d => d.paidOn), left = all.length - paid.length;
    return { billId: b.id, name: b.data.name, each: b.data.cents, paid: paid.length, of: all.length, left, cents: left * b.data.cents, last: all.at(-1).due,
      finishedOn: left ? null : paid.map(d => d.paidOn).sort().at(-1) };
  }).sort((a, b) => a.last.localeCompare(b.last));
}

const EVERY_DAY = ['Small steps add up. Keep it up!', 'Every entry makes your money clearer. Keep going!', 'You’re looking after your money. Well done!'];
/** One encouraging line for today, based on how the month is really going. Null until there is something to go on. */
export function cheer(records, now, money) {
  const month = monthOf(now), all = plans(records), s = summary(records, month), dues = billsFor(records, month);
  if (!records.some(r => !r.deleted && r.type !== 'settings')) return null;
  const finished = all.find(p => p.finishedOn && monthOf(p.finishedOn) === month), almost = all.find(p => p.left === 1);
  if (finished) return `${finished.name} is fully paid. That’s ${money(finished.each)} a month you can keep. Well done!`;
  if (s.free < 0) return 'This month is tight, but you can turn it around. Start with one thing you can skip.';
  if (almost) return `One last payment and ${almost.name} is done. You’re almost there!`;
  const day = Date.parse(now) / 86400000, goal = live(records, 'settings')[0]?.data.goalCents || 0;
  const lines = [
    dues.length > 0 && dues.every(d => d.paidOn) && 'Every bill this month is paid. Keep it up!',
    goal > 0 && s.savingsTotal >= goal && 'You reached your savings goal. Well done!',
    s.saved > 0 && `You saved ${money(s.saved)} this month. Keep it up!`,
    ...all.filter(p => p.paid > 0 && p.left > 0).map(p => `${p.paid} of ${p.of} payments done on ${p.name}. Keep going!`),
    EVERY_DAY[day % EVERY_DAY.length]
  ].filter(Boolean);
  return lines[day % lines.length];
}

/** Bills to show for a month: due in it, still unpaid from before, or paid during it. */
export function billsFor(records, month) {
  const dues = duesUntil(records, month)
    .filter(d => !d.skipped && (monthOf(d.due) === month || !d.paidOn || monthOf(d.paidOn) === month));
  const shown = new Set(dues.map(d => d.paymentId));
  for (const p of live(records, 'payment')) {
    if (!shown.has(p.id) && !p.data.skipped && monthOf(p.data.paidOn) === month) {
      dues.push({ billId: p.data.billId, month: p.data.month, name: p.data.name, due: null,
        cents: p.data.cents, paidOn: p.data.paidOn, paymentId: p.id });
    }
  }
  return dues.sort((a, b) => (a.paidOn ? 1 : 0) - (b.paidOn ? 1 : 0) || (a.due || '').localeCompare(b.due || ''));
}

/** Bills to look at: 'all', 'unpaid' or 'paid', by 'due', 'amount' (highest first) or 'name'. Unpaid ones always come first. */
export function arrangeBills(list, show, by) {
  const order = { due: (a, b) => (a.due || '').localeCompare(b.due || ''), amount: (a, b) => b.cents - a.cents, name: (a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0 }[by];
  return list.filter(d => show === 'all' || (show === 'paid') === !!d.paidOn)
    .sort((a, b) => (a.paidOn ? 1 : 0) - (b.paidOn ? 1 : 0) || order(a, b) || (a.due || '').localeCompare(b.due || ''));
}

/** Dates a salary or saving schedule falls on, from `start` to `end`. Weeks start on Monday and count from the schedule's first week. */
function paydayDates(p, start, end) {
  const out = new Set(), first = p.from > start ? p.from : start;
  if (p.unit === 'month') {
    for (let m = monthOf(first); m <= monthOf(end); m = addMonths(m, 1)) {
      for (const day of p.days) { const d = `${m}-${pad(day)}`, last = lastDay(m); out.add(d > last ? last : d); }
    }
  } else {
    const number = d => Date.parse(d) / 86400000, week = n => Math.floor((n + 3) / 7), base = week(number(p.from));
    for (let n = number(first); n <= number(end); n++) {
      const d = new Date(n * 86400000);
      if (p.days.includes(d.getUTCDay()) && (week(n) - base) % p.interval === 0) out.add(d.toISOString().slice(0, 10));
    }
  }
  return [...out].filter(d => d >= first && d <= end).sort();
}

/** A month's income, including salary days not recorded yet. Those have no `updatedAt`. A deleted one stays skipped. */
export function incomeFor(records, month) {
  const known = new Set(records.filter(r => r.type === 'income').map(r => r.id));
  const planned = live(records, 'payday').flatMap(p => paydayDates(p.data, `${month}-01`, lastDay(month)).map(date => (
    { id: `${p.id}:${date}`, type: 'income', data: { name: p.data.name, cents: p.data.cents, date, received: false, salary: true } })));
  return [...live(records, 'income').filter(r => monthOf(r.data.date) === month), ...planned.filter(r => !known.has(r.id))]
    .sort((a, b) => a.data.date.localeCompare(b.data.date));
}

/** Income that should have arrived by now, this month or last, but isn't marked received. */
export function dueIncome(records, now) {
  const month = monthOf(now);
  return [...incomeFor(records, addMonths(month, -1)), ...incomeFor(records, month)].filter(r => !r.data.received && r.data.date <= now);
}

/** Salary to notify about: on the day and for two days after, until it is marked received. */
export function paydayReminders(records, now) {
  const on = live(records, 'payday').filter(p => p.data.notify);
  return dueIncome(records, now).filter(r => daysBetween(r.data.date, now) <= 2 && on.some(p => r.id.startsWith(p.id + ':')));
}

export function salaryFor(records, month) {
  const list = incomeFor(records, month).filter(r => r.data.salary);
  return { received: sum(list, d => d.received ? d.cents : 0), expected: sum(list, d => d.received ? 0 : d.cents), count: list.length };
}

/** The next unpaid date after `month` for each bill. */
export function upcomingBills(records, month) {
  const next = addMonths(month, 1);
  return live(records, 'bill').flatMap(b => {
    const first = monthOf(b.data.due), m = first > next ? first : next;
    if (!b.data.monthly && first <= month) return [];
    return duesUntil(records, addMonths(m, (b.data.every || 1) - 1), [b]).filter(d => d.month >= m).slice(0, 1).filter(d => !d.paidOn);
  }).sort((a, b) => a.due.localeCompare(b.due));
}

/** Saving days from `start` to `end`, without the skipped ones or those after the plan's own end. */
function savingDates(records, { savingsSchedule, savingsEnd }, start, end) {
  const skipped = new Set(live(records, 'rollover').map(r => r.id));
  return paydayDates(savingsSchedule, start, end).filter(d => !(savingsEnd && d > savingsEnd) && !skipped.has(`saveskip:${d}`));
}
/** Money put aside for the plan in a month. What was saved before a schedule started doesn't count for it. */
const savedForPlan = (records, month, from = '') => sum(live(records, 'saving'), d => monthOf(d.date) === month && d.date >= from && !d.leftover && d.cents > 0 ? d.cents : 0);

/** What should have been saved by now this month but wasn't: the amount, its latest day, and the days to skip instead. */
export function savingDue(records, now) {
  const s = live(records, 'settings')[0]?.data, schedule = s?.savingsSchedule, month = monthOf(now);
  if (!schedule || !s.savingsPlan) return null;
  const dates = savingDates(records, s, `${month}-01`, now), cents = dates.length * s.savingsPlan - savedForPlan(records, month, schedule.from);
  return cents > 0 ? { cents, date: dates.at(-1), skip: dates.slice(-Math.ceil(cents / s.savingsPlan)) } : null;
}

export function summary(records, month) {
  const end = lastDay(month);
  const start = `${month}-01`;
  const income = live(records, 'income');
  const payments = live(records, 'payment');
  const expenses = live(records, 'expense');
  const savings = live(records, 'saving');
  const settings = live(records, 'settings')[0]?.data;
  const inMonth = d => d >= start && d <= end;
  const before = d => d < start;

  const received = sum(income, d => d.received && inMonth(d.date) ? d.cents : 0);
  const expected = sum(incomeFor(records, month), d => d.received ? 0 : d.cents);
  const paid = sum(payments, d => inMonth(d.paidOn) ? d.cents : 0);
  const spent = sum(expenses, d => inMonth(d.date) ? d.cents : 0);
  const saved = sum(savings, d => inMonth(d.date) ? d.cents : 0);
  const schedule = settings?.savingsSchedule, { savingsStart = '', savingsEnd } = settings || {};
  // Without saving days, a plan counts for every month it touches.
  const times = schedule ? savingDates(records, settings, start, end).length : savingsStart <= end && !(savingsEnd && savingsEnd < start) ? 1 : 0;
  const reserve = Math.max(0, (settings?.savingsPlan || 0) * times - savedForPlan(records, month, schedule?.from));
  const carried = sum(income, d => d.received && before(d.date) ? d.cents : 0)
    - sum(payments, d => before(d.paidOn) ? d.cents : 0)
    - sum(expenses, d => before(d.date) ? d.cents : 0)
    - sum(savings, d => before(d.date) ? d.cents : 0);
  const unpaid = duesUntil(records, month)
    .reduce((t, d) => t + (d.paidOn && d.paidOn <= end ? 0 : d.cents), 0);
  const bills = paid + unpaid;
  const leftover = carried + received - bills - saved - spent;
  return { carried, received, expected, bills, unpaid, saved, reserve, spent,
    free: leftover - reserve, leftover, savingsTotal: sum(savings, d => d.cents) };
}

export const REMIND = [3, 1, 0];
/** Bills to notify about today: on the chosen days before (0 is the day itself), and every day while overdue. */
export function reminders(records, now) {
  const on = live(records, 'settings')[0]?.data.remind || REMIND;
  return duesUntil(records, addMonths(monthOf(now), 1))
    .filter(d => !d.paidOn)
    .map(d => ({ ...d, days: daysBetween(now, d.due) }))
    .filter(d => d.days < 0 || on.includes(d.days))
    .sort((a, b) => a.due.localeCompare(b.due));
}

/** Months with entries, newest first. */
export function usedMonths(records) {
  return [...new Set(records.filter(r => !r.deleted && !r.data.skipped).map(r => r.data.date || r.data.paidOn).filter(Boolean).map(monthOf))].sort().reverse();
}
/**
 * What to change to erase a month ("2027-01"), a year ("2027") or, without a period, everything. Erased entries become empty deleted ones.
 * Within a period, bills still to pay stay. A repeating bill's payment becomes a hidden one of 0, so that month doesn't turn overdue again.
 */
export function clearing(records, period, now, settings) {
  const gone = r => ({ id: r.id, type: r.type, deleted: true, data: {} }), full = r => !r.deleted || Object.keys(r.data).length > 0;
  if (!period) return [...records.filter(r => r.type !== 'settings' && full(r)).map(gone), { id: 'settings', type: 'settings', deleted: false, data: settings }];
  const inside = r => (r.data.date || r.data.paidOn || '').startsWith(period), known = new Set(records.map(r => r.id)), bills = new Map(live(records, 'bill').map(b => [b.id, b]));
  const months = (period.length === 7 ? [period] : Array.from({ length: 12 }, (_, i) => `${period}-${pad(i + 1)}`)).filter(m => m <= monthOf(now));
  return [
    ...records.filter(r => full(r) && inside(r)).flatMap(r => {
      if (r.type !== 'payment' || r.deleted) return [gone(r)];
      const bill = bills.get(r.data.billId);
      if (bill?.data.monthly) return r.data.skipped ? [] : [{ id: r.id, type: r.type, deleted: false, data: { ...r.data, name: '', cents: 0, skipped: true } }];
      return bill ? [gone(r), gone(bill)] : [gone(r)];
    }),
    // Salary days nobody recorded would otherwise show up as expected again.
    ...months.flatMap(m => incomeFor(records, m)).filter(r => !known.has(r.id) && r.data.date <= now).map(gone)
  ];
}

export function leftoverPrompt(records, now) {
  const month = addMonths(monthOf(now), -1);
  if (live(records, 'rollover').some(r => r.id === `rollover:${month}`)) return null;
  const cents = summary(records, month).leftover;
  return cents > 0 ? { month, cents } : null;
}

/** What happened in the `count` months up to `end`. `before` is what was saved in as many months before that, if the planner was in use then. */
export function recap(records, end, count) {
  const list = Array.from({ length: count }, (_, i) => addMonths(end, i - count + 1)), inside = d => list.includes(monthOf(d));
  const of = (type, day = 'date') => live(records, type).filter(r => inside(r.data[day])), savings = live(records, 'saving');
  const savedIn = m => sum(savings, d => monthOf(d.date) === m ? d.cents : 0), months = list.map(month => ({ month, saved: savedIn(month) }));
  const payments = of('payment', 'paidOn').filter(r => !r.data.skipped), spending = of('expense'), by = {};
  for (const { data: d } of spending) by[d.category] = (by[d.category] || 0) + d.cents;
  const [top] = Object.entries(by).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const best = months.reduce((a, b) => b.saved > a.saved ? b : a), earlier = addMonths(list[0], -count), first = usedMonths(records).at(-1);
  return {
    months, received: sum(of('income'), d => d.received ? d.cents : 0), paid: sum(payments, d => d.cents), spent: sum(spending, d => d.cents), saved: sum(months.map(data => ({ data })), d => d.saved),
    bills: payments.length, onTime: duesUntil(records, addMonths(end, 12)).filter(d => d.paidOn && !d.skipped && inside(d.paidOn) && d.paidOn <= d.due).length,
    best: best.saved > 0 ? best.month : null, finished: plans(records).filter(p => p.finishedOn && inside(p.finishedOn)).map(p => p.name), top: top ? { name: top[0], cents: top[1] } : null,
    before: first && first <= earlier ? Array.from({ length: count }, (_, i) => savedIn(addMonths(earlier, i))).reduce((a, b) => a + b, 0) : null
  };
}
/** One kind, true sentence about a recap. */
export function praise(r, count, money) {
  if (!r.received && !r.paid && !r.spent && !r.saved) return 'Nothing here yet. Your recap fills up as you log income, bills and savings.';
  const part = r.received > 0 ? Math.floor(r.saved * 100 / r.received) : 0;
  if (r.saved > 0 && r.before !== null && r.saved > r.before) return `That’s ${money(r.saved - r.before)} more than the ${count === 12 ? 'year' : `${count} months`} before. Great job!`;
  if (r.saved > 0 && part > 0 && part <= 100) return `You kept ${part}% of everything you received. Great job!`;
  if (r.saved > 0) return 'Every bit you save counts. Keep it up!';
  if (r.bills > 0) return `You paid ${r.bills} ${r.bills === 1 ? 'bill' : 'bills'}. That takes discipline. Well done!`;
  return 'You kept track of your money. That’s how it starts. Keep going!';
}
/** The big words of the share video on the way up: `part` goes from 0 to 1. */
export const countingUp = (words, r, part, money) => part >= 1 ? words.big : money && (r.saved > 0 || r.bills > 0) ? money(Math.round((r.saved > 0 ? r.saved : r.paid) * part)) : words.big.replace(/^\d+/, n => Math.round(n * part));
/** A recap without the parts someone chose to hide, so nothing built from it can show them. `hide` holds saved, received, paid, spent or left. */
export function recapShown(r, hide) {
  const out = { ...r, left: hide.includes('left') ? null : r.received - r.paid - r.spent - r.saved };
  if (hide.includes('saved')) Object.assign(out, { saved: 0, best: null, before: null, months: r.months.map(m => ({ ...m, saved: 0 })) });
  if (hide.includes('received')) out.received = 0;
  if (hide.includes('paid')) Object.assign(out, { paid: 0, bills: 0, onTime: 0, finished: [] });
  if (hide.includes('spent')) Object.assign(out, { spent: 0, top: null });
  return out;
}
/** The words on the picture people can share. Without `money` it shows no amounts at all. Names of bills and categories never appear. */
export function shareWords(r, count, money) {
  const part = r.received > 0 ? Math.floor(r.saved * 100 / r.received) : 0, span = count === 12 ? '1 year' : `${count} months`, good = r.months.filter(m => m.saved > 0).length;
  const bills = `${r.bills} ${r.bills === 1 ? 'bill' : 'bills'}`;
  const [label, big, line] = r.saved > 0
    ? money ? ['I saved', money(r.saved), `in ${span}`] : part > 0 && part <= 100 ? ['I saved', `${part}%`, 'of everything I received'] : ['I saved money in', `${good} of ${count}`, 'months']
    : r.bills > 0 ? ['I paid', money ? money(r.paid) : bills, money ? `in bills over ${span}` : `in ${span}`] : ['I’m', 'tracking', 'my money'];
  const facts = [];
  if (r.bills > 0) facts.push(r.bills === 1 && r.onTime === 1 ? `${bills} paid on time` : r.onTime === r.bills ? `${bills} paid, all on time` : r.onTime > 0 ? `${bills} paid, ${r.onTime} on time` : `${bills} paid`);
  if (r.finished.length) facts.push(`${r.finished.length} payment ${r.finished.length === 1 ? 'plan' : 'plans'} finished`);
  return { label, big, line, facts };
}
/** The recap that is ready this month: after every 3 months of using the planner, for 3, 6, 9 or 12 months. `next` is the month the following one is ready. */
export function recapReady(records, now) {
  const first = usedMonths(records).at(-1), month = monthOf(now);
  if (!first || first > month) return null;
  const used = (Number(month.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(month.slice(5)) - Number(first.slice(5));
  const end = addMonths(month, -1), ready = used > 0 && used % 3 === 0, seen = live(records, 'rollover').some(r => r.id === `recap:${end}`);
  return { count: ready && !seen ? used % 12 || 12 : 0, end, next: addMonths(month, 3 - used % 3) };
}

/** "1,500.50" -> 150050, or null when it is not a usable amount. */
export function parseCents(text) {
  const t = text.trim().replace(/,/g, '');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
  const [whole, part = ''] = t.split('.');
  return Number(whole) * 100 + Number(part.padEnd(2, '0')) || null;
}
/** What is free, spread over the days left this month, today included. */
export function perDay(free, now) {
  const days = daysBetween(now, lastDay(monthOf(now))) + 1;
  return { days, cents: Math.floor(free / days) };
}
