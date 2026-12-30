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
    const day = b.data.due.slice(8);
    for (let m = first; m <= month; m = addMonths(m, 1)) {
      const end = lastDay(m);
      const due = `${m}-${day}` > end ? end : `${m}-${day}`;
      const payment = payments.get(b.data.monthly ? `${b.id}:${m}` : b.id);
      out.push({ billId: b.id, month: m, name: b.data.name, due, cents: payment ? payment.data.cents : b.data.cents,
        paidOn: payment ? payment.data.paidOn : null, paymentId: payment ? payment.id : null });
      if (!b.data.monthly) break;
    }
  }
  return out;
}

/** Bills to show for a month: due in it, still unpaid from before, or paid during it. */
export function billsFor(records, month) {
  const dues = duesUntil(records, month)
    .filter(d => monthOf(d.due) === month || !d.paidOn || monthOf(d.paidOn) === month);
  const shown = new Set(dues.map(d => d.paymentId));
  for (const p of live(records, 'payment')) {
    if (!shown.has(p.id) && monthOf(p.data.paidOn) === month) {
      dues.push({ billId: p.data.billId, month: p.data.month, name: p.data.name, due: null,
        cents: p.data.cents, paidOn: p.data.paidOn, paymentId: p.id });
    }
  }
  return dues.sort((a, b) => (a.paidOn ? 1 : 0) - (b.paidOn ? 1 : 0) || (a.due || '').localeCompare(b.due || ''));
}

/** Dates a salary schedule falls on, from `start` to `end`. Weeks start on Monday and count from the schedule's first week. */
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
    return duesUntil(records, m, [b]).filter(d => d.month === m && !d.paidOn);
  }).sort((a, b) => a.due.localeCompare(b.due));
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
  const planned = sum(savings, d => inMonth(d.date) && !d.leftover && d.cents > 0 ? d.cents : 0);
  const reserve = Math.max(0, (settings?.savingsPlan || 0) - planned);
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

/** Bills to notify about today: 3 days before, 1 day before, on the day, and every day while overdue. */
export function reminders(records, now) {
  return duesUntil(records, addMonths(monthOf(now), 1))
    .filter(d => !d.paidOn)
    .map(d => ({ ...d, days: daysBetween(now, d.due) }))
    .filter(d => d.days <= 1 || d.days === 3)
    .sort((a, b) => a.due.localeCompare(b.due));
}

export function leftoverPrompt(records, now) {
  const month = addMonths(monthOf(now), -1);
  if (live(records, 'rollover').some(r => r.id === `rollover:${month}`)) return null;
  const cents = summary(records, month).leftover;
  return cents > 0 ? { month, cents } : null;
}

/** "1,500.50" -> 150050, or null when it is not a usable amount. */
export function parseCents(text) {
  const t = text.trim().replace(/,/g, '');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
  const [whole, part = ''] = t.split('.');
  return Number(whole) * 100 + Number(part.padEnd(2, '0')) || null;
}
