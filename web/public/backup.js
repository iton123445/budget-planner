// Reads and writes the backup file. Backup.kt on the phone uses the same format.
const text = v => typeof v === 'string' && v.length <= 200, cents = Number.isSafeInteger, flag = v => typeof v === 'boolean';
const day = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const month = v => typeof v === 'string' && day(v + '-01');
const list = check => v => v === undefined || (Array.isArray(v) && v.every(check));
const SCHEDULE = { notify: flag, unit: v => v === 'week' || v === 'month', interval: v => cents(v) && v >= 1 && v <= 4, from: day,
  days: v => Array.isArray(v) && v.length > 0 && v.every(d => cents(d) && d >= 0 && d <= 31) };
const schedule = v => v === undefined || (!!v && typeof v === 'object' && Object.entries(SCHEDULE).every(([key, check]) => check(v[key])));
const maybeDay = v => v === undefined || day(v);
const FIELDS = {
  income: { name: text, cents, date: day, received: flag }, bill: { name: text, cents, due: day, monthly: flag, months: v => v === undefined || (cents(v) && v >= 0 && v <= 360), every: v => v === undefined || (cents(v) && v >= 1 && v <= 12), icon: v => v === undefined || text(v) },
  payment: { billId: text, name: text, cents, month, paidOn: day }, expense: { cents, category: text, note: text, date: day },
  saving: { cents, date: day, leftover: flag }, settings: { currency: v => /^[A-Z]{3}$/.test(v), savingsPlan: cents, savingsSchedule: schedule, savingsStart: maybeDay, savingsEnd: maybeDay, goalName: text, goalCents: cents, categories: list(text), order: list(text), recapHide: list(text), hidden: list(text), icons: v => v === undefined || (!!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(text)), remind: list(v => cents(v) && v >= 0 && v <= 31) },
  rollover: { choice: text },
  payday: { name: text, cents, ...SCHEDULE }
};
// A deleted entry may be empty: clearing all data erases its details.
const good = r => r && text(r.id) && r.id && Object.hasOwn(FIELDS, r.type) && flag(r.deleted) && cents(r.updatedAt) && r.data && typeof r.data === 'object'
  && (r.deleted || Object.entries(FIELDS[r.type]).every(([key, check]) => check(r.data[key])));

export const makeBackup = records => JSON.stringify({ app: 'budget-planner', version: 1, savedAt: new Date().toISOString(), records });

export function readBackup(content) {
  let file;
  try { file = JSON.parse(content); } catch { /* handled below */ }
  if (file?.app !== 'budget-planner' || !Array.isArray(file.records)) throw new Error('That file isn’t a budget planner backup.');
  if (!file.records.every(good)) throw new Error('This backup is damaged, so nothing was restored.');
  return file.records;
}

/** What to put back: missing, deleted or changed entries. Anything added since the backup stays. */
export function toRestore(now, saved) {
  const current = new Map(now.map(r => [r.id, r]));
  return saved.filter(r => {
    const c = current.get(r.id);
    return !c || (!r.deleted && (c.deleted || JSON.stringify(c.data) !== JSON.stringify(r.data)));
  });
}
