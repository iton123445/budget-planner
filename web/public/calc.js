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

export const live = (records, type) => records.filter(r => r.type === type && !r.deleted);
const sum = (list, f) => list.reduce((t, r) => t + f(r.data), 0);

/** Every bill due up to the end of `month`, with its payment if there is one. */
function duesUntil(records, month) {
  const payments = live(records, 'payment');
  const out = [];
  for (const b of live(records, 'bill')) {
    const first = monthOf(b.data.due);
    const day = b.data.due.slice(8);
    for (let m = first; m <= month; m = addMonths(m, 1)) {
      const end = lastDay(m);
      const due = `${m}-${day}` > end ? end : `${m}-${day}`;
      const payment = payments.find(p => p.data.billId === b.id && (!b.data.monthly || p.data.month === m));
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
  const expected = sum(income, d => !d.received && inMonth(d.date) ? d.cents : 0);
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
