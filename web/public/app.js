import * as store from './store.js';
import { makeBackup, readBackup } from './backup.js';
import icons from './icons.js';
import { summary, incomeFor, dueIncome, salaryFor, upcomingBills, savingDue, arrangeBills, recap, recapReady, praise, shareWords, recapShown, countingUp, perDay, billsFor, plans, cheer, usedMonths, clearing, REMIND, leftoverPrompt, parseCents, live, today, monthOf, addMonths, lastDay, daysBetween } from './calc.js';

const root = document.getElementById('app'), dialog = document.getElementById('dialog');
const CATEGORY_ICONS = { Food: 'utensils', Transport: 'bus', Shopping: 'shopping-bag', Health: 'heart-pulse', Fun: 'party-popper', Family: 'users', Other: 'ellipsis' };
const CATEGORIES = Object.keys(CATEGORY_ICONS);
// Icons to pick for a category or bill, with the names read out for them. ICONS on the phone has the same ones.
const ICON_CHOICES = { 'paw-print': 'Pets', 'graduation-cap': 'School', 'book-open': 'Books', car: 'Car', fuel: 'Fuel', plane: 'Travel', gift: 'Gifts', smartphone: 'Phone', laptop: 'Laptop', tv: 'TV', wifi: 'Internet', zap: 'Electricity',
  droplet: 'Water', flame: 'Gas', house: 'Home', shirt: 'Clothes', dumbbell: 'Gym', 'gamepad-2': 'Games', coffee: 'Coffee', baby: 'Baby', heart: 'Heart', pill: 'Medicine', shield: 'Insurance', 'credit-card': 'Card', landmark: 'Bank',
  briefcase: 'Work', scissors: 'Haircut', wrench: 'Repairs', utensils: 'Food', bus: 'Transport', 'shopping-bag': 'Shopping', 'heart-pulse': 'Health', 'party-popper': 'Fun', users: 'Family', 'piggy-bank': 'Savings', wallet: 'Money' };
const picked = name => typeof name === 'string' && Object.hasOwn(ICON_CHOICES, name) ? name : '';
const categoryIcon = c => { const { icons } = settings(); return (Object.hasOwn(icons, c) && picked(icons[c])) || (Object.hasOwn(CATEGORY_ICONS, c) ? CATEGORY_ICONS[c] : 'tag'); };
let tab = 'Home', month = monthOf(today()), ready = null, loadError = '', enter = '';
// Earlier months only show what happened, until someone chooses to edit one. That lasts while they stay in that month.
let editing = '';
const MONTH_TABS = ['Home', 'Bills', 'Money', 'Savings'];
const isPast = () => month < monthOf(today()) && MONTH_TABS.includes(tab);
const viewOnly = () => isPast() && editing !== month;
// Animations follow the device unless chosen in Settings. The choice stays on this device.
const systemCalm = matchMedia('(prefers-reduced-motion: reduce)');
const motion = () => localStorage.getItem('budget-motion') || 'device';
const calm = () => motion() === 'off' || (motion() === 'device' && systemCalm.matches);
const applyMotion = () => document.documentElement.classList.toggle('calm', calm());
systemCalm.addEventListener('change', applyMotion);
applyMotion();

// Builds elements from text only, so names someone types can never become HTML.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list') el[k] = v;
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...children.flat().filter(c => c != null && c !== false));
  return el;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'icon'); svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', icons[name]); svg.append(path);
  return svg;
}

const settings = () => ({ currency: 'USD', savingsPlan: 0, goalName: '', goalCents: 0, categories: [], hidden: [], order: [], recapHide: [], icons: {}, remind: REMIND, ...live(store.records(), 'settings')[0]?.data });
const money = cents => new Intl.NumberFormat(undefined, { style: 'currency', currency: settings().currency, currencyDisplay: 'narrowSymbol' }).format(cents / 100);
const signed = cents => (cents > 0 ? '+' : cents < 0 ? '−' : '') + money(Math.abs(cents));
/** The categories to choose from, in the user's own order. New ones come last. */
const categories = (s = settings()) => {
  const place = c => s.order.includes(c) ? s.order.indexOf(c) : s.order.length;
  return [...CATEGORIES.filter(c => !s.hidden.includes(c)), ...s.categories].sort((a, b) => place(a) - place(b));
};
const plainAmount = cents => cents ? (cents / 100).toFixed(2) : '';
const monthName = m => new Date(m + '-01T00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const dayName = d => new Date(d + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const fullDate = d => `${dayName(d)}, ${d.slice(0, 4)}`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function dueText(d) {
  const part = !d.of ? '' : d.part === d.of ? ', last payment' : `, payment ${d.part} of ${d.of}`;
  if (d.paidOn) return `Paid ${dayName(d.paidOn)}${part}`;
  const n = daysBetween(today(), d.due);
  return 'Unpaid, ' + (n < 0 ? `overdue by ${plural(-n, 'day')}` : n === 0 ? 'due today' : n === 1 ? 'due tomorrow' : n <= 14 ? `due in ${n} days` : `due ${dayName(d.due)}`) + part;
}
const dateFor = () => month === monthOf(today()) ? today() : `${month}-01`;

/* ---------- feedback ---------- */
const toastBox = document.getElementById('toast');
let toastTimer;
// tone: 'good' (saved, money in), 'warn' (deleted, money out) or 'info' (moved around, undone)
function toast(text, undo, name = 'check', tone = 'good') {
  clearTimeout(toastTimer);
  toastBox.replaceChildren(h('div', {}, h('i', { class: tone }, icon(name)), h('span', {}, text),
    undo && h('button', { onclick: () => { undo(); toast('Undone.', null, 'undo-2', 'info'); } }, 'Undo')));
  toastTimer = setTimeout(() => toastBox.replaceChildren(), undo ? 6000 : 4000);
}
const byId = id => store.records().find(r => r.id === id && !r.deleted);
/** Saves an entry and says so. Undo puts back what was there before. */
function save(type, data, id = crypto.randomUUID(), text, name, tone) {
  // A planned salary isn't stored until it changes, so look it up in the schedule.
  const old = byId(id) || (type === 'income' && id.includes(':') && incomeFor(store.records(), monthOf(id.slice(id.lastIndexOf(':') + 1))).find(r => r.id === id));
  store.put(type, data, id);
  toast(text, () => { if (old) store.put(old.type, old.data, old.id); else if (byId(id)) store.remove(byId(id)); }, name, tone);
}
function removeWithUndo(r, text) {
  store.remove(r);
  toast(text, () => store.put(r.type, r.data, r.id), 'trash-2', 'warn');
}
function freeNow(date) {
  if (monthOf(date) !== monthOf(today())) return '';
  const { free } = summary(store.records(), monthOf(today()));
  return free < 0 ? ` You’re short by ${money(-free)}.` : ` Free to spend: ${money(free)}.`;
}
// The big number counts from what was showing to its new value.
let shownFree = null, counting;
function countTo(el, to) {
  cancelAnimationFrame(counting);
  const from = shownFree ?? to, start = performance.now();
  const show = v => { shownFree = v; el.textContent = money(Math.abs(v)); };
  if (from === to || calm()) return show(to);
  show(from);
  const step = now => {
    const p = Math.min(1, (now - start) / 600);
    show(Math.round(from + (to - from) * (1 - (1 - p) ** 3)));
    if (p < 1 && el.isConnected) counting = requestAnimationFrame(step); else shownFree = to;
  };
  counting = requestAnimationFrame(step);
}

/* ---------- forms ---------- */
function field(label, name, props = {}, choices) {
  const input = choices
    ? h('select', { name, ...props }, choices.map(c => h('option', { value: c, selected: c === props.value }, label === 'Currency' ? `${c} (${currencyNames.of(c)})` : c)))
    : h('input', { name, ...props });
  return props.type === 'checkbox' ? h('label', { class: 'check' }, input, label) : h('label', {}, label, input);
}
const amount = (label, name, cents, required = true) =>
  field(label, name, { inputMode: 'decimal', autocomplete: 'off', value: plainAmount(cents), required });

function openForm(title, fields, onSave, onDelete, saveText = 'Save') {
  const error = h('p', { class: 'warn', role: 'alert' });
  const form = h('form', { onsubmit: async e => {
    e.preventDefault();
    const button = form.querySelector('.main');
    let problem = onSave(Object.fromEntries(new FormData(form)), form);
    if (problem instanceof Promise) { button.disabled = true; error.textContent = ''; problem = await problem; button.disabled = false; }
    if (problem) error.textContent = problem; else dialog.close();
  } }, h('h2', { id: 'dialog-title' }, title), fields, error,
  h('div', { class: 'buttons' }, h('button', { class: 'main' }, saveText),
    h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'),
    onDelete && h('button', { type: 'button', class: 'plain danger', onclick: () => { onDelete(); dialog.close(); } }, 'Delete')));
  dialog.replaceChildren(form);
  dialog.showModal();
}
const iconField = chosen => h('fieldset', { class: 'chips icon-choices' }, h('legend', {}, 'Icon (optional)'), ['', ...Object.keys(ICON_CHOICES)].map(n =>
  h('label', { class: 'chip', title: ICON_CHOICES[n] || 'No icon' }, h('input', { type: 'radio', name: 'icon', value: n, checked: n === chosen, 'aria-label': ICON_CHOICES[n] || 'No icon' }), n ? icon(n) : 'None')));
const BAD_AMOUNT = 'Enter an amount above zero, like 1,500 or 99.50.';

const NOT_YET = 'That date hasn’t happened yet.';
const pastDate = value => field('Date', 'date', { type: 'date', value, required: true, max: today() });
function incomeForm(r) {
  const d = r?.data || { name: '', cents: 0, date: dateFor(), received: true, salary: false };
  openForm(r ? 'Edit income' : 'Add income', [
    field('Name', 'name', { value: d.name, required: true, maxLength: 80, placeholder: 'Salary' }), amount('Amount', 'cents', d.cents),
    field('Date', 'date', { type: 'date', value: d.date, required: true }),
    field('I’ve received this money', 'received', { type: 'checkbox', checked: d.received }),
    field('Count as salary', 'salary', { type: 'checkbox', checked: !!d.salary })
  ], v => {
    const cents = parseCents(v.cents); if (!cents) return BAD_AMOUNT;
    if (v.received && v.date > today()) return 'Money you’ve received can’t have a future date. Change the date, or turn off “received”.';
    const name = v.name.trim() || 'Income';
    save('income', { name, cents, date: v.date, received: !!v.received, salary: !!v.salary }, r?.id,
      r ? `${name} updated.` : v.received ? `${name}: ${money(cents)} received.` : `${name}: ${money(cents)} expected on ${dayName(v.date)}.`, 'arrow-down-left');
  }, r && (() => removeWithUndo(r, `Deleted ${r.data.name}.`)));
}
const receive = r => {
  store.put('income', { ...r.data, received: true }, r.id);
  toast(`${r.data.salary ? 'Salary of ' : ''}${money(r.data.cents)} received.${freeNow(r.data.date)}`, () => store.put('income', { ...r.data, received: false }, r.id), r.data.salary ? 'wallet' : 'arrow-down-left');
};
const weekday = (n, style = 'long') => new Date(Date.UTC(2027, 0, 3 + n)).toLocaleDateString(undefined, { weekday: style, timeZone: 'UTC' });
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const joined = list => new Intl.ListFormat(undefined, { type: 'conjunction' }).format(list);
function scheduleText(p) {
  if (p.unit === 'month') return `Every month on day ${joined([...p.days].sort((a, b) => a - b).map(String))}`;
  if (p.interval === 1 && p.days.length === 7) return 'Every day';
  return `${p.interval === 1 ? 'Every' : `Every ${p.interval} weeks on`} ${joined(WEEK.filter(d => p.days.includes(d)).map(d => weekday(d)))}`;
}
/** Weekdays or dates of the month to tick. Call draw to switch between them. */
function dayPicker(unit, chosen) {
  const chip = (value, text, on) => h('label', { class: 'chip' }, h('input', { type: 'checkbox', name: 'day', value, checked: on }), text);
  const box = h('fieldset', { class: 'chips' });
  const draw = (unit, chosen) => {
    box.className = unit === 'month' ? 'chips dates' : 'chips days';
    box.replaceChildren(h('legend', {}, unit === 'month' ? 'On these dates' : 'On these days'),
      ...(unit === 'month' ? Array.from({ length: 31 }, (_, i) => chip(i + 1, String(i + 1), chosen.includes(i + 1))) : WEEK.map(n => chip(n, weekday(n, 'short'), chosen.includes(n)))),
      ...(unit === 'month' ? [h('p', { class: 'muted' }, 'In shorter months, 29 to 31 means the last day.')] : []));
  };
  draw(unit, chosen);
  return { box, draw, chosen: () => [...box.querySelectorAll(':checked')].map(x => Number(x.value)) };
}
const sameDays = (a, b) => [a, b].map(p => JSON.stringify([p.unit, p.interval, [...p.days].sort()])).reduce((x, y) => x === y);
function paydayForm(r) {
  const d = r?.data || { name: 'Salary', cents: 0, notify: true, unit: 'week', interval: 1, days: [5], from: today() };
  const days = dayPicker(d.unit, d.days);
  const now = d.unit === 'month' ? 'month' : String(d.interval);
  const repeat = h('select', { name: 'repeat', onchange: e => days.draw(e.target.value === 'month' ? 'month' : 'week', e.target.value === 'month' ? [15, 30] : [5]) },
    [['1', 'Every week'], ['2', 'Every 2 weeks'], ['3', 'Every 3 weeks'], ['4', 'Every 4 weeks'], ['month', 'Every month']].map(([value, text]) => h('option', { value, selected: value === now }, text)));
  openForm(r ? 'Edit salary days' : 'Add salary days', [
    field('Name', 'name', { value: d.name, required: true, maxLength: 80 }), amount('Amount each time', 'cents', d.cents),
    h('label', {}, 'Repeats', repeat), days.box, field('Starting from', 'from', { type: 'date', value: d.from, required: true }),
    field('Notify me on my phone', 'notify', { type: 'checkbox', checked: d.notify })
  ], v => {
    const cents = parseCents(v.cents); if (!cents) return BAD_AMOUNT;
    const chosen = days.chosen();
    if (!chosen.length) return 'Choose at least one day.';
    const next = { name: v.name.trim() || 'Salary', cents, notify: !!v.notify, unit: v.repeat === 'month' ? 'month' : 'week', interval: Number(v.repeat) || 1, days: chosen, from: v.from };
    // A changed schedule applies from today, so it doesn't invent paydays in the past.
    if (r && !sameDays(d, next) && next.from === d.from && next.from < today()) next.from = today();
    save('payday', next, r?.id, `${next.name} days ${r ? 'updated' : 'added'}: ${scheduleText(next)}.`, 'wallet');
  }, r && (() => removeWithUndo(r, `Deleted ${r.data.name}. Salary you received stays.`)));
}
function billForm(r) {
  const d = r?.data || { name: '', cents: 0, due: dateFor(), monthly: true };
  const now = !d.monthly ? 'once' : d.months ? 'months' : String(d.every || 1);
  const count = h('div', { class: 'col tight', hidden: now !== 'months' }, field('Months to pay', 'months', { type: 'number', inputMode: 'numeric', min: 1, max: 360, value: d.months || '', placeholder: '8' }),
    h('p', { class: 'muted' }, r ? 'Counted from the first due date.' : 'Already started? Use your next due date and the months you have left.'));
  const repeat = h('select', { name: 'repeat', onchange: e => { count.hidden = e.target.value !== 'months'; } },
    [['1', 'Every month'], ['months', 'For a number of months'], ['2', 'Every 2 months'], ['3', 'Every 3 months'], ['6', 'Every 6 months'], ['12', 'Every year'], ['once', 'Just once']].map(([value, text]) => h('option', { value, selected: value === now }, text)));
  openForm(r ? 'Edit bill' : 'Add bill', [
    field('Name', 'name', { value: d.name, required: true, maxLength: 80, placeholder: 'Internet' }), amount('Amount', 'cents', d.cents),
    field(r ? 'First due date' : 'Due date', 'due', { type: 'date', value: d.due, required: true }),
    h('label', {}, 'How often', repeat), count, iconField(picked(d.icon)),
    r && h('p', { class: 'muted' }, 'Deleting a bill stops it from now on. Payments you already made stay.')
  ], v => {
    const cents = parseCents(v.cents); if (!cents) return BAD_AMOUNT;
    const name = v.name.trim() || 'Bill', months = v.repeat === 'months' ? Number(v.months) : 0;
    if (v.repeat === 'months' && !(Number.isInteger(months) && months >= 1 && months <= 360)) return 'Enter how many months you’ll pay, from 1 to 360.';
    save('bill', { name, cents, due: v.due, monthly: v.repeat !== 'once', months, every: Number(v.repeat) || 1, icon: v.icon || '' }, r?.id,
      r ? `${name} updated.` : months ? `${name} added: ${money(cents)} for ${plural(months, 'month')}.` : `${name} added: ${money(cents)}, due ${dayName(v.due)}.`, 'receipt-text');
  }, r && (() => removeWithUndo(r, `Deleted ${r.data.name}.`)));
}
function expenseForm(r) {
  const d = r.data;
  openForm('Edit spending', [
    amount('Amount', 'cents', d.cents), field('Category', 'category', { value: d.category }, [...new Set([...categories(), d.category])]),
    field('Note (optional)', 'note', { value: d.note, maxLength: 200 }), pastDate(d.date)
  ], v => {
    const cents = parseCents(v.cents); if (!cents) return BAD_AMOUNT;
    if (v.date > today()) return NOT_YET;
    save('expense', { cents, category: v.category, note: v.note.trim(), date: v.date }, r.id, 'Spending updated.');
  }, () => removeWithUndo(r, 'Spending deleted.'));
}
/** Adds a spending category of the user's own and picks it, or changes the icon of one they have. */
function categoryForm(existing) {
  openForm(existing ? `Icon for ${existing}` : 'Add category', [!existing && field('Name', 'name', { required: true, maxLength: 24, autocomplete: 'off', placeholder: 'Pets' }), iconField(existing ? picked(settings().icons[existing]) : '')], v => {
    const s = settings(), withIcon = name => { const icons = { ...s.icons }; delete icons[name]; if (v.icon) icons[name] = v.icon; return icons; };
    if (existing) return save('settings', { ...s, icons: withIcon(existing) }, 'settings', `${existing} has a new icon.`, v.icon || categoryIcon(existing));
    const name = v.name.trim();
    if (!name) return 'Enter a name.';
    if (categories(s).some(c => c.toLowerCase() === name.toLowerCase())) return `You already have ${name}.`;
    if (s.categories.length >= 20) return 'You can have 20 categories of your own. Remove one in Settings first.';
    // Adding a usual one that was removed brings it back.
    const usual = CATEGORIES.find(c => c.toLowerCase() === name.toLowerCase()), saved = usual || name, icons = withIcon(saved);
    save('settings', usual ? { ...s, icons, hidden: s.hidden.filter(c => c !== usual) } : { ...s, icons, categories: [...s.categories, name] }, 'settings', `${saved} added to your categories.`, v.icon || categoryIcon(saved));
    const quick = root.querySelector('.quick');
    if (quick) quick.elements.category.value = saved;
  }, null, existing ? 'Save' : 'Add');
}
/** The same tiles as on Home, to drag into another order. Arrow keys work too. */
function arrangeForm() {
  const said = h('p', { class: 'muted', role: 'status' }, 'Drag them into the order you want. The first one is picked for you on Home.');
  const grid = h('div', { class: 'chips arrange' }, categories().map(c => h('button', { type: 'button', class: 'chip', 'data-name': c, 'aria-label': `${c}. Use the arrow keys to move it` }, icon(categoryIcon(c)), h('span', {}, c))));
  const tiles = () => [...grid.children];
  let held = null, grabX = 0, grabY = 0;
  grid.addEventListener('pointerdown', e => {
    held = e.target.closest('.chip'); if (!held || e.button) { held = null; return; }
    const r = held.getBoundingClientRect(); grabX = e.clientX - r.left; grabY = e.clientY - r.top;
    grid.setPointerCapture(e.pointerId); held.classList.add('held');
  });
  grid.addEventListener('pointermove', e => {
    if (!held) return;
    const { clientX: x, clientY: y } = e;
    if (y < 90) dialog.scrollBy(0, -12); else if (y > innerHeight - 90) dialog.scrollBy(0, 12);
    const over = tiles().find(t => { const r = t.getBoundingClientRect(); return t !== held && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });
    if (over) { if (tiles().indexOf(over) > tiles().indexOf(held)) over.after(held); else over.before(held); }
    held.style.transform = 'none';
    const r = held.getBoundingClientRect();
    held.style.transform = `translate(${x - grabX - r.left}px, ${y - grabY - r.top}px)`;
  });
  const drop = () => { if (held) { held.style.transform = ''; held.classList.remove('held'); held = null; } };
  grid.addEventListener('pointerup', drop); grid.addEventListener('pointercancel', drop);
  grid.addEventListener('keydown', e => {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key], tile = e.target.closest('.chip');
    if (!step || !tile) return;
    e.preventDefault();
    const next = step < 0 ? tile.previousElementSibling : tile.nextElementSibling;
    if (!next) return;
    if (step < 0) next.before(tile); else next.after(tile);
    tile.focus(); said.textContent = `${tile.dataset.name} is now number ${tiles().indexOf(tile) + 1} of ${tiles().length}.`;
  });
  openForm('Arrange categories', [said, grid], () => save('settings', { ...settings(), order: tiles().map(t => t.dataset.name) }, 'settings', 'Your categories are in their new order.', 'tag'));
}
function savingForm(sign) {
  const total = summary(store.records(), month).savingsTotal;
  openForm(sign > 0 ? 'Move to savings' : 'Take from savings', [amount('Amount', 'cents', 0),
    pastDate(dateFor())], v => {
    const cents = parseCents(v.cents); if (!cents) return BAD_AMOUNT;
    if (v.date > today()) return NOT_YET;
    if (sign < 0 && cents > total) return `You have ${money(total)} in savings.`;
    save('saving', { cents: cents * sign, date: v.date, leftover: false }, undefined, `${money(cents)} ${sign > 0 ? 'moved to' : 'taken from'} savings.${sign > 0 ? ' Keep it up!' : ''}`, 'piggy-bank', sign > 0 ? 'good' : 'warn');
  }, null, sign > 0 ? 'Move to savings' : 'Take out');
}
/** A date that can be left empty or removed. */
function optionalDate(label, name, value = '') {
  const input = h('input', { type: 'date', name, value }), remove = h('button', { type: 'button', class: 'plain', hidden: !value, 'aria-label': `Remove ${label.toLowerCase()}`, onclick: () => { input.value = ''; remove.hidden = true; input.focus(); } }, 'Remove');
  input.addEventListener('input', () => { remove.hidden = !input.value; });
  return h('div', { class: 'col tight' }, h('label', {}, `${label} (optional)`, input), remove);
}
function planForm() {
  const s = settings(), old = s.savingsSchedule, daily = old?.unit === 'week' && old.interval === 1 && old.days.length === 7;
  const now = !old ? 'any' : daily ? 'day' : old.unit === 'month' ? 'month' : String(old.interval);
  const days = dayPicker(old?.unit || 'week', old && !daily ? old.days : [5]), name = h('span');
  const notify = field('Remind me on my phone', 'notify', { type: 'checkbox', checked: old?.notify ?? true });
  const show = v => { name.textContent = v === 'any' ? 'Save each month' : 'Save each time'; days.box.hidden = v === 'any' || v === 'day'; notify.hidden = v === 'any'; };
  const often = h('select', { name: 'often', onchange: e => { const v = e.target.value; days.draw(v === 'month' ? 'month' : 'week', v === 'month' ? [15, 30] : [5]); show(v); } },
    [['any', 'Any time in the month'], ['day', 'Every day'], ['1', 'Every week'], ['2', 'Every 2 weeks'], ['3', 'Every 3 weeks'], ['4', 'Every 4 weeks'], ['month', 'On dates each month']].map(([value, text]) => h('option', { value, selected: value === now }, text)));
  show(now);
  openForm('Savings plan', [h('label', {}, 'When to save', often), days.box,
    h('label', {}, name, h('input', { name: 'plan', inputMode: 'decimal', autocomplete: 'off', value: plainAmount(s.savingsPlan) })), notify,
    optionalDate('Start date', 'start', s.savingsStart), optionalDate('End date', 'end', s.savingsEnd),
    field('Saving for', 'goalName', { value: s.goalName, maxLength: 80, placeholder: 'Emergency fund' }), amount('Goal amount', 'goal', s.goalCents, false),
    h('p', { class: 'muted' }, 'Home sets this money aside so you don’t spend it. It counts as saved only when you say so. With no dates, the plan keeps going until you change it.'),
    s.savingsPlan > 0 && h('button', { type: 'button', class: 'plain', onclick: e => { const { form } = e.target; form.elements.plan.value = ''; form.requestSubmit(); } }, 'Stop plan')], v => {
    const read = t => t.trim() === '' || /^0+(\.0+)?$/.test(t.trim()) ? 0 : parseCents(t);
    const savingsPlan = read(v.plan), goalCents = read(v.goal);
    if (savingsPlan === null || goalCents === null) return BAD_AMOUNT;
    if (savingsPlan && v.start && v.end && v.end < v.start) return 'The end date is before the start date.';
    const { savingsSchedule, savingsStart, savingsEnd, ...next } = { ...s, savingsPlan, goalCents, goalName: v.goalName.trim() };
    if (savingsPlan && v.start) next.savingsStart = v.start;
    if (savingsPlan && v.end) next.savingsEnd = v.end;
    if (v.often !== 'any' && savingsPlan) {
      const chosen = v.often === 'day' ? [0, 1, 2, 3, 4, 5, 6] : days.chosen();
      if (!chosen.length) return 'Choose at least one day.';
      const schedule = { unit: v.often === 'month' ? 'month' : 'week', interval: Number(v.often) || 1, days: chosen, notify: !!v.notify };
      // Unless a new start date says otherwise, new or changed days count from today, so nothing is missing from before.
      const same = old && sameDays(old, schedule), newStart = v.start && v.start !== s.savingsStart, now = today();
      const from = newStart || v.start > now ? v.start : same && old.from < now ? old.from : now;
      next.savingsSchedule = { ...schedule, from };
    }
    save('settings', next, 'settings', s.savingsPlan && !savingsPlan ? 'Savings plan stopped. Money you saved stays.' : 'Savings plan updated.', 'piggy-bank');
  });
}
/** What to say after paying: how much of a plan is left, or that the month is done. */
function wellDone(d) {
  const plan = plans(store.records()).find(p => p.billId === d.billId);
  if (plan) return plan.left ? ` ${plural(plan.left, 'month')} left. Keep it up!` : ' That was the last one. Fully paid, well done!';
  return billsFor(store.records(), monthOf(today())).every(b => b.paidOn) ? ' Every bill this month is paid. Keep it up!' : '';
}
function togglePaid(d) {
  if (d.paidOn) {
    const p = store.records().find(r => r.id === d.paymentId);
    if (p) store.remove(p);
    toast(`${d.name} is unpaid again.`, p && (() => store.put(p.type, p.data, p.id)), 'undo-2', 'info');
  } else {
    store.put('payment', { billId: d.billId, name: d.name, cents: d.cents, month: d.month, paidOn: today() }, `${d.billId}:${d.month}`);
    stamp(d.name);
    toast(`${d.name} is paid: ${money(d.cents)}.${wellDone(d)}`, () => { const p = byId(`${d.billId}:${d.month}`); if (p) store.remove(p); });
  }
}

/* ---------- screens ---------- */
function item(tile, title, sub, right, onEdit, warn) {
  return h('li', {}, tile,
    h('div', { class: 'what' }, onEdit && !viewOnly() ? h('button', { onclick: onEdit, 'aria-label': `Edit ${title}` }, title) : h('strong', {}, title),
      sub && h('small', { class: warn ? 'warn' : '' }, sub)),
    h('div', { class: 'end' }, right));
}
const iconTile = (name, cls = '') => h('div', { class: `tile ${cls}` }, icon(name));
const dateTile = (date, late) => h('div', { class: late ? 'tile late' : 'tile', 'aria-hidden': 'true' },
  String(Number(date.slice(8))), h('small', {}, new Date(date + 'T00:00').toLocaleDateString(undefined, { month: 'short' })));
const amountText = (t, cls = '') => h('span', { class: `num ${cls}` }, t);
const inOut = cents => amountText(signed(cents), cents > 0 ? 'good' : 'warn');
// A just-saved entry flashes once so it's easy to spot.
const flash = (li, r) => { if (r && Date.now() - r.updatedAt < 500) li.classList.add('new'); return li; };
const totalOf = dues => dues.length > 0 && `${money(dues.reduce((t, d) => t + d.cents, 0))} in total for ${plural(dues.length, 'bill')}.`;
const unpaidOf = dues => dues.length > 0 && `${money(dues.reduce((t, d) => t + d.cents, 0))} unpaid for ${plural(dues.length, 'bill')}.`;
function section(title, items, empty, action, note, tools) {
  return h('section', {}, h('div', { class: 'row' }, h('h2', {}, title), action), note && h('p', { class: 'total' }, note), tools,
    items.length ? h('ul', { class: 'list' }, items) : h('p', { class: 'empty' }, empty));
}
const addButton = (text, onclick) => !viewOnly() && h('button', { class: 'plain', onclick }, icon('plus'), text);
function billItem(d) {
  const bill = store.records().find(r => r.id === d.billId && !r.deleted), late = !d.paidOn && d.due < today();
  const li = item(d.paidOn ? iconTile('check', 'good') : dateTile(d.due, late), d.name, dueText(d), [amountText(money(d.cents), d.paidOn ? 'good' : late ? 'warn' : ''),
    !viewOnly() && h('button', { class: d.paidOn ? 'small' : 'small pay', onclick: () => togglePaid(d), 'aria-label': `${d.paidOn ? 'Undo payment for' : 'Mark as paid:'} ${d.name}` }, d.paidOn ? 'Undo' : 'Paid')],
  bill && (() => billForm(bill)), late);
  li.classList.add('bill');
  if (picked(bill?.data.icon)) li.querySelector('.what').firstChild.prepend(icon(bill.data.icon));
  return flash(li, store.records().find(r => r.id === (d.paymentId || d.billId)));
}

// Shows how this month's money splits. Pieces grow or shrink from their last size.
let lastSplit = {};
function splitBar(parts) {
  const total = parts.reduce((t, p) => t + p[2], 0), shown = parts.filter(p => p[2] > 0), before = lastSplit;
  lastSplit = Object.fromEntries(shown.map(p => [p[0], p[2] / total]));
  const next = lastSplit;
  return h('div', { class: 'split', 'aria-hidden': 'true' }, total ? shown.map(([cls]) => {
    const el = h('span', { class: cls });
    el.style.flexGrow = before[cls] ?? 0;
    requestAnimationFrame(() => requestAnimationFrame(() => { el.style.flexGrow = next[cls]; }));
    return el;
  }) : (() => { const el = h('span', { class: 'none' }); el.style.flexGrow = 1; return el; })());
}

function Home(all) {
  const s = summary(all, month), current = month === monthOf(today());
  const prompt = current && leftoverPrompt(all, today());
  const coming = billsFor(all, month).filter(d => !d.paidOn);
  const later = current ? upcomingBills(all, month) : [];
  const choose = choice => {
    const id = `rollover:${prompt.month}`, moved = crypto.randomUUID(), saving = choice === 'save';
    if (saving) store.put('saving', { cents: prompt.cents, date: lastDay(prompt.month), leftover: true }, moved);
    store.put('rollover', { choice }, id);
    toast(`${money(prompt.cents)} ${saving ? 'moved to savings' : 'carried over to this month'}.`, () => [id, moved].map(byId).filter(Boolean).forEach(store.remove), saving ? 'piggy-bank' : 'check');
  };
  const waiting = current ? dueIncome(all, today()).reverse() : [];
  const putAside = current && savingDue(all, today());
  const line = current && cheer(all, today(), money);
  const quick = h('form', { class: 'quick', onsubmit: e => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(quick)), cents = parseCents(v.cents), box = quick.elements.cents;
    if (!cents) { box.setCustomValidity(BAD_AMOUNT); box.reportValidity(); return; }
    quick.reset();
    const date = dateFor(), id = crypto.randomUUID();
    store.put('expense', { cents, category: v.category, note: '', date }, id);
    toast(`${money(cents)} spent on ${v.category}.${freeNow(date)}`, () => { if (byId(id)) store.remove(byId(id)); }, categoryIcon(v.category), 'warn');
  } }, h('div', { class: 'row' }, h('h2', {}, 'Log spending'), h('button', { type: 'button', class: 'plain', onclick: arrangeForm }, 'Arrange')),
  h('fieldset', { class: 'chips' }, h('legend', {}, 'Category'), categories().map((c, i) =>
    h('label', { class: 'chip' }, h('input', { type: 'radio', name: 'category', value: c, defaultChecked: i === 0 }), icon(categoryIcon(c)), h('span', { title: c }, c))), h('button', { type: 'button', class: 'chip new-chip', 'aria-label': 'New category', onclick: () => categoryForm() }, icon('plus'), 'New')),
  h('div', { class: 'add' }, amount('Amount', 'cents', 0), h('button', { class: 'main' }, 'Add')));
  quick.elements.cents.addEventListener('input', e => e.target.setCustomValidity(''));

  const saved = s.saved + s.reserve, max = Math.max(1, s.received + s.carried);
  const mood = s.free < 0 ? 'short' : s.free < max * .15 ? 'low' : 'fine';
  const point = cls => () => root.querySelectorAll('.split span').forEach(p => p.classList.toggle('dim', !!cls && !p.classList.contains(cls)));
  const legend = (cls, name, v, to, note) => h(to ? 'button' : 'div', { class: 'key', onmouseenter: point(cls), onmouseleave: point(), onfocus: point(cls), onblur: point(),
    ...(to && { onclick: () => go(to, true), 'aria-label': `${name} ${money(v)}. ${note ? note + '. ' : ''}Open ${to}` }) },
  h('span', { class: 'name' }, h('span', { class: `dot ${cls}` }), name), h('span', { class: 'num' }, money(v)), note && h('small', {}, note));
  const toSave = s.reserve ? (s.reserve === saved ? 'Not saved yet' : `${money(s.reserve)} not saved yet`) : s.saved > 0 ? 'Saved' : '';
  const big = h('p', { class: 'big num' });
  countTo(big, s.free);
  const ready = current && recapReady(all, today());
  return [h('div', { class: 'col' },
    ready && ready.count > 0 && h('section', { class: 'notice recap-ready' }, h('h2', {}, icon('party-popper'), `Your ${spanName(ready.count)} recap is ready`),
      h('p', {}, 'See what you received, paid and saved.'),
      h('div', { class: 'buttons' }, h('button', { class: 'main', onclick: () => { recapSheet(ready.end, ready.count, true); seenRecap(ready.end); } }, 'See my recap'), h('button', { onclick: () => seenRecap(ready.end) }, 'Later'))),
    prompt && h('section', { class: 'notice payday' },
      h('p', {}, h('strong', {}, `You have ${money(prompt.cents)} left from ${monthName(prompt.month)}.`), ' What should happen to it?'),
      h('div', { class: 'buttons' }, h('button', { class: 'main', onclick: () => choose('save') }, 'Move to savings'),
        h('button', { onclick: () => choose('carry') }, 'Carry it over'))),
    waiting.length > 0 && h('section', { class: 'notice payday' }, h('h2', {}, waiting.some(r => r.data.salary && r.data.date === today()) ? 'It’s salary day' : 'Did this money arrive?'),
      waiting.slice(0, 2).map(r => h('div', { class: 'col tight' }, h('div', { class: 'what' }, h('strong', {}, r.data.name), h('small', {}, `${money(r.data.cents)}, ${dayName(r.data.date)}`)),
        h('div', { class: 'buttons' }, h('button', { 'aria-label': `Change ${r.data.name}`, onclick: () => incomeForm(r) }, 'Change'),
          h('button', { class: 'main', 'aria-label': `Received ${r.data.name}`, onclick: () => receive(r) }, 'Received')))),
      waiting.length > 2 && h('button', { onclick: () => go('Money', true) }, `See all ${waiting.length}`)),
    putAside && h('section', { class: 'notice payday' }, h('h2', {}, 'Time to save'),
      h('p', {}, h('strong', {}, money(putAside.cents)), putAside.skip.length > 1 ? ` for ${putAside.skip.length} saving days, up to ${dayName(putAside.date)}.` : ` for ${dayName(putAside.date)}.`),
      h('div', { class: 'buttons' }, h('button', { class: 'main', onclick: () => save('saving', { cents: putAside.cents, date: today(), leftover: false }, undefined, `${money(putAside.cents)} saved. Keep it up!`, 'piggy-bank') }, 'I saved it'),
        h('button', { onclick: () => {
          const ids = putAside.skip.map(d => `saveskip:${d}`);
          ids.forEach(id => store.put('rollover', { choice: 'skip' }, id));
          toast('Skipped. Nothing was saved.', () => ids.map(byId).filter(Boolean).forEach(store.remove), 'piggy-bank', 'info');
        } }, 'Skip'))),
    h('section', { class: `hero ${mood}` },
      h('div', {}, h('h2', {}, s.free < 0 ? 'Short by' : mood === 'low' && s.received + s.carried > 0 ? 'Free to spend, running low' : 'Free to spend'),
        big,
        h('p', { class: 'muted' }, s.free < 0 ? 'Your bills, savings and spending add up to more than you’ve received.'
          : `Out of ${money(s.received)} received${s.carried ? ` and ${money(s.carried)} carried over` : ''}.`)),
      current && s.free > 0 && dailyLine(s.free),
      splitBar([['bills', 'Bills', s.bills], ['savings', 'Savings', Math.max(0, saved)], ['spent', 'Spent', s.spent], ['left', 'Free', Math.max(0, s.free)]]),
      h('div', { class: 'legend' }, legend('bills', 'Bills', s.bills, 'Bills', s.unpaid ? (s.unpaid === s.bills ? 'Not paid yet' : `${money(s.unpaid)} unpaid`) : s.bills ? 'All paid' : ''), legend('savings', 'Savings', saved, 'Savings', toSave), legend('spent', 'Spent', s.spent, 'Money'), legend('left', 'Free', Math.max(0, s.free))),
      s.expected > 0 && h('p', { class: 'muted' }, `${money(s.expected)} more is expected this month. It isn’t counted yet.`)),
    line && h('p', { class: 'cheer' }, icon('party-popper'), h('span', {}, line)),
    !viewOnly() && quick),
  h('div', { class: 'col' }, section('Bills to pay', coming.map(billItem), 'Nothing left to pay this month.', addButton('Add bill', () => billForm()), unpaidOf(coming)),
    later.length > 0 && h('button', { class: 'later', onclick: () => go('Bills', true) }, h('span', {}, h('strong', {}, 'Coming up later'), h('small', {}, totalOf(later))), icon('chevron-right')),
    ready && h('button', { class: 'later', onclick: () => recapSheet(month, 3) }, h('span', {}, h('strong', {}, 'Your recap'), h('small', {}, `The last 3, 6, 9 or 12 months. ${ready.count ? '' : `The next big one is ready in ${monthName(ready.next)}.`}`)), icon('chevron-right')))];
}
/** What is free, spread over the days left this month, today included. */
function dailyLine(free) {
  const { days, cents } = perDay(free, today()), last = lastDay(monthOf(today()));
  return h('p', { class: 'per-day' }, icon('calendar'), h('span', {}, h('strong', { class: 'num' }, `${money(cents)} a day`), h('small', {}, days === 1 ? 'Today is the last day of the month' : `Spend about this much and it lasts until ${dayName(last)}`)));
}
/** A rubber stamp when a bill gets paid. */
function stamp(name) {
  if (calm()) return;
  document.querySelector('.stamp')?.remove();
  const mark = h('div', { class: 'stamp', 'aria-hidden': 'true' }, h('div', {}, h('strong', {}, 'Paid'), h('span', {}, name)));
  document.body.append(mark);
  setTimeout(() => mark.remove(), 1500);
}
const spanName = n => n === 12 ? '1-year' : `${n}-month`;
const seenRecap = end => store.put('rollover', { choice: 'skip' }, `recap:${end}`);
/** What happened over the last months, with the good parts first. `party`: it was just earned, so the pieces of the logo rain down. */
function recapSheet(end, first, party = false) {
  const all = store.records(), now = monthOf(today()), box = h('div', { class: 'recap col tight' });
  const draw = (count, rain) => {
    const full = recap(all, end, count), nothing = x => !x.received && !x.paid && !x.spent && !x.saved, empty = nothing(full);
    const hide = settings().recapHide, r = recapShown(full, hide), left = r.left, see = part => !hide.includes(part);
    const [title, cents] = r.saved > 0 ? ['You saved', r.saved] : r.paid > 0 ? ['You paid in bills', r.paid] : r.received > 0 || empty ? ['You received', r.received] : r.spent > 0 ? ['You spent', r.spent] : ['Well done', null];
    const big = cents !== null && h('p', { class: 'big num' }, money(cents)), top = Math.max(1, ...r.months.map(m => m.saved));
    const said = h('p', { class: 'muted', role: 'status' }, r.best ? `Best month: ${monthName(r.best)}, ${money(r.months.find(m => m.month === r.best).saved)}.` : '');
    const stat = (name, label, value, note, tone = '') => h('div', { class: 'stat' }, iconTile(name, tone), h('span', { class: 'muted' }, label), h('strong', { class: 'num' }, value), note && h('small', {}, note));
    const wins = [r.finished.length > 0 && ['check', `Fully paid: ${r.finished.join(', ')}.`], r.onTime > 0 && ['calendar', `${plural(r.onTime, 'bill')} paid on time.`],
      r.top && [categoryIcon(r.top.name), `Most of your spending was ${r.top.name}: ${money(r.top.cents)}.`]].filter(Boolean);
    const bits = rain && !calm() && h('div', { class: 'rain', 'aria-hidden': 'true' }, Array.from({ length: 24 }, (_, i) => {
      const bit = h('i');
      bit.style.cssText = `left: ${(i * 37 + 5) % 100}%; animation-delay: ${(i * 7 % 10) * .09}s; animation-duration: ${1.8 + i % 4 * .3}s; background: var(--${['savings', 'free', 'bills', 'spent'][i % 4]}); --turn: ${i % 2 ? 1 : -1}turn; --drift: ${(i * 13 % 9 - 4) * 8}px;`;
      return bit;
    }));
    box.replaceChildren(...[
      h('h2', { id: 'dialog-title' }, count === 12 ? 'Your last year' : `Your last ${count} months`),
      h('fieldset', { class: 'segments slim four' }, h('legend', { class: 'hide' }, 'How far back'), [3, 6, 9, 12].map(n => h('label', {}, h('input', { type: 'radio', name: 'span', value: n, checked: n === count, onchange: () => { draw(n); box.querySelector('input:checked').focus(); } }), n === 12 ? '1 year' : `${n} months`))),
      h('section', { class: 'hero fine' }, bits, h('div', {}, h('p', { class: 'muted' }, `${shortMonthYear(r.months[0].month)} to ${shortMonthYear(end)}${end === now ? ', so far' : ''}`), h('h2', {}, title), big), h('p', {}, !empty && nothing(r) ? 'You kept track of your money. Keep going!' : praise(r, count, money))),
      !empty && h('button', { class: 'plain small pick', onclick: () => pickView(count) }, icon('settings'), 'Choose what to show'),
      !empty && hide.length < 5 && h('div', { class: 'stats' }, see('received') && stat('arrow-down-left', 'Received', money(r.received), '', 'good'), see('paid') && stat('receipt-text', 'Bills paid', money(r.paid), r.bills ? plural(r.bills, 'bill') : ''), see('spent') && stat('shopping-bag', 'Spent', money(r.spent)),
        see('left') && stat('wallet', left < 0 ? 'Used from before' : 'Left over', money(Math.abs(left)))),
      r.best && h('section', { class: 'col tight' }, h('h2', {}, 'Saved each month'), h('div', { class: 'bars' }, r.months.map(m => {
        const bar = h('span', { class: m.month === r.best ? 'best' : '' }), name = `${monthName(m.month)}: ${money(Math.abs(m.saved))} ${m.saved < 0 ? 'taken out' : 'saved'}`;
        bar.style.height = `${Math.max(0, m.saved) / top * 100}%`;
        const show = () => { said.textContent = `${name}.`; };
        return h('button', { type: 'button', 'aria-label': name, onclick: show, onmouseenter: show, onfocus: show }, h('span', { class: 'track' }, bar), new Date(m.month + '-01T00:00').toLocaleDateString(undefined, { month: count > 6 ? 'narrow' : 'short' }));
      })), said),
      wins.length > 0 && h('ul', { class: 'wins' }, wins.map(([name, text]) => h('li', {}, icon(name), h('span', {}, text)))),
      h('div', { class: 'buttons' }, !empty && h('button', { class: 'main', onclick: () => shareView(r, count) }, icon('share-2'), 'Share'), h('button', { onclick: () => dialog.close() }, 'Done'))].filter(Boolean));
    if (!calm() && cents > 0) {
      const start = performance.now(), step = now => {
        const p = Math.min(1, Math.max(0, now - start) / 1100);
        big.textContent = money(Math.round(cents * (1 - (1 - p) ** 3)));
        if (p < 1 && big.isConnected) requestAnimationFrame(step);
      };
      big.textContent = money(0);
      requestAnimationFrame(step);
      setTimeout(() => { big.textContent = money(cents); }, 1200); // Also right when the browser pauses animations.
    }
  };
  const pickView = count => {
    const row = ([part, name, what]) => h('label', { class: 'check between' }, h('span', { class: 'what' }, name, h('small', {}, what)), h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: !settings().recapHide.includes(part),
      onchange: e => store.put('settings', { ...settings(), recapHide: [...settings().recapHide.filter(x => x !== part), ...(e.target.checked ? [] : [part])] }, 'settings') }));
    box.replaceChildren(h('h2', { id: 'dialog-title' }, 'Choose what to show'), h('p', { class: 'muted' }, 'This is only for your recap and its picture. Your entries stay the same.'),
      h('div', {}, [['saved', 'Savings', 'Your total, the monthly bars and your best month'], ['received', 'Received', 'All the money you got'], ['paid', 'Bills paid', 'Bills, on-time payments and finished plans'], ['spent', 'Spent', 'Your spending and top category'], ['left', 'Left over', 'What was left after everything']].map(row)),
      h('button', { class: 'main', onclick: () => draw(count, false) }, 'Show my recap'));
    dialog.scrollTop = 0;
  };
  const shareView = (r, count) => {
    const canvas = h('canvas', { width: 1080, height: 1350, class: 'share-card', role: 'img' }), type = videoType();
    const actions = h('div', { class: 'buttons' }), said = h('p', { class: 'muted', role: 'status' });
    let shown = false, video = false, turn = 0, design = localStorage.getItem('budget-recap-design') || 'classic';
    const ready = file => {
      const name = video ? 'video' : 'picture', canSend = navigator.canShare?.({ files: [file] });
      const save = () => {
        const url = URL.createObjectURL(file);
        h('a', { href: url, download: file.name }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        dialog.close();
        toast(`${video ? 'Video' : 'Picture'} saved. Look in your downloads.`);
      };
      const send = async () => { try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') save(); } };
      actions.replaceChildren(...[canSend && h('button', { class: 'main', onclick: send }, icon('share-2'), 'Share'), h('button', { class: canSend ? '' : 'main', onclick: save }, `Save ${name}`)].filter(Boolean));
    };
    const make = async () => {
      // A newer choice, or closing the recap, makes this one stop.
      const mine = ++turn, stopped = () => mine !== turn || !canvas.isConnected || !dialog.open;
      actions.replaceChildren(h('button', { disabled: true }, video ? 'Making your video…' : 'Making your picture…'));
      said.textContent = video ? 'Keep this open for 6 seconds.' : '';
      try {
        const paint = await shareCard(canvas, r, count, end, shown, design);
        if (stopped()) return;
        canvas.setAttribute('aria-label', paint(video ? 0 : VIDEO_MS));
        const blob = video ? await record(canvas, paint, type, stopped) : await new Promise(ok => canvas.toBlob(ok, 'image/png'));
        if (stopped()) return;
        if (!blob?.size) throw new Error('empty');
        const kind = video ? type.split(';')[0] : 'image/png';
        said.textContent = kind === 'video/webm' ? 'This browser makes WebM videos. Some apps only take MP4: use Chrome or the phone app for that.' : '';
        ready(new File([blob], `budget-recap-${end}.${kind.split('/')[1]}`, { type: kind }));
      } catch {
        if (stopped()) return;
        said.textContent = `That ${video ? 'video' : 'picture'} didn’t work. Keep this page open and try again.`;
        actions.replaceChildren(h('button', { class: 'main', onclick: make }, 'Try again'));
      }
    };
    const pick = (label, on) => h('label', {}, h('input', { type: 'radio', name: 'kind', checked: video === on, onchange: () => { video = on; make(); } }), label);
    box.replaceChildren(...[h('h2', { id: 'dialog-title' }, 'Share my recap'),
      type && h('fieldset', { class: 'segments slim two' }, h('legend', { class: 'hide' }, 'Picture or video'), pick('Picture', false), pick('Video', true)),
      h('fieldset', { class: 'segments slim four' }, h('legend', { class: 'hide' }, 'Design'), DESIGNS.map(([id, name]) => h('label', {}, h('input', { type: 'radio', name: 'design', checked: design === id, onchange: () => { design = id; localStorage.setItem('budget-recap-design', id); make(); } }), name))), canvas,
      h('label', { class: 'check between' }, h('span', { class: 'what' }, 'Show my amounts', h('small', {}, 'Off: no money amounts on it.')), h('input', { type: 'checkbox', class: 'switch', role: 'switch', onchange: e => { shown = e.target.checked; make(); } })),
      said, actions, h('button', { class: 'plain', onclick: () => { turn++; draw(count, false); } }, 'Back to my recap')].filter(Boolean));
    dialog.scrollTop = 0;
    make();
  };
  draw(first, party);
  const more = h('button', { type: 'button', class: 'more', 'aria-label': 'Scroll down', onclick: () => dialog.scrollBy({ top: dialog.clientHeight * .7, behavior: calm() ? 'auto' : 'smooth' }) }, icon('chevron-right'));
  const check = () => { more.classList.toggle('gone', dialog.scrollHeight - dialog.clientHeight - dialog.scrollTop < 40); };
  const watch = new ResizeObserver(check), stop = new AbortController();
  // A tap on the dark area around the recap closes it.
  dialog.addEventListener('click', e => {
    const at = dialog.getBoundingClientRect();
    if (e.target === dialog && (e.clientX < at.left || e.clientX > at.right || e.clientY < at.top || e.clientY > at.bottom)) dialog.close();
  }, { signal: stop.signal });
  dialog.addEventListener('scroll', check, { signal: stop.signal, passive: true });
  dialog.addEventListener('close', () => { stop.abort(); watch.disconnect(); }, { signal: stop.signal });
  watch.observe(box);
  dialog.replaceChildren(box, h('div', { class: 'more-at' }, more));
  dialog.showModal();
  dialog.scrollTop = 0;
}
const VIDEO_MS = 6000;
/** The best kind of video this browser can make, or nothing. */
const videoType = () => window.MediaRecorder && HTMLCanvasElement.prototype.captureStream && ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
/** Plays the card once and films it. */
function record(canvas, paint, type, stopped) {
  return new Promise((ok, fail) => {
    const stream = canvas.captureStream(30), film = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8e6 }), parts = [];
    let start, last, bad = null;
    const end = error => { bad ??= error; if (film.state !== 'inactive') film.stop(); };
    film.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
    film.onerror = () => end(new Error('film'));
    film.onstop = () => { stream.getTracks().forEach(t => t.stop()); if (bad) fail(bad); else ok(new Blob(parts, { type: type.split(';')[0] })); };
    const frame = () => {
      const now = performance.now();
      start ??= last ??= now;
      // A hidden page stands still, which would leave a hole in the video.
      if (stopped() || document.hidden || now - last > 1500) return end(new Error('stopped'));
      last = now;
      paint(now - start);
      if (now - start < VIDEO_MS) requestAnimationFrame(frame); else setTimeout(end, 150);
    };
    document.addEventListener('visibilitychange', () => end(new Error('hidden')), { once: true });
    film.start();
    requestAnimationFrame(frame);
  });
}
/** Gets the card people can post ready. The function it gives back paints the card as it is `ms` into the video and returns its words; at VIDEO_MS it is the finished picture. RecapShare.kt draws the same one. */
const DESIGNS = [['classic', 'Classic'], ['ring', 'Ring'], ['coins', 'Coins'], ['receipt', 'Receipt']];
async function shareCard(canvas, r, count, end, shown, design) {
  const w = shareWords(r, count, shown ? money : null), c = canvas.getContext('2d'), range = `${shortMonthYear(r.months[0].month)} to ${shortMonthYear(end)}`;
  const font = (size, weight) => `${weight} ${size}px 'Plus Jakarta Sans', sans-serif`;
  await Promise.all([500, 700, 800].map(weight => document.fonts.load(font(40, weight), w.big + 'Abc0'))).catch(() => {});
  const text = (value, x, y, size, weight, color, width = 900, fit = value) => {
    do c.font = font(size, weight); while (c.measureText(fit).width > width && (size -= 4) > 20);
    c.fillStyle = color; c.fillText(value, x, y);
  };
  const block = (x, y, width, height, radius, color) => { c.fillStyle = color; c.beginPath(); c.roundRect(x, y, width, height, radius); c.fill(); };
  const names = r.months.map(m => new Date(m.month + '-01T00:00').toLocaleDateString(undefined, { month: count > 6 ? 'narrow' : 'short' }));
  const from = [[-30, 34, -70, 7, 27], [38, -26, 95, 31, 12.5], [34, 30, -120, 36, 41.5]];
  const title = `My ${spanName(count)} recap`, said = [`${title}, ${range}.`, `${w.label} ${w.big} ${w.line}.`, ...w.facts].join(' ');
  const mid = (...a) => { c.textAlign = 'center'; text(...a); c.textAlign = 'left'; }, right = (...a) => { c.textAlign = 'right'; text(...a); c.textAlign = 'left'; };
  const tools = ms => {
    const at = (start, length) => Math.min(1, Math.max(0, (ms - start) / length)), ease = p => 1 - (1 - p) ** 3, fade = (start, paint) => { c.globalAlpha = at(start, 350); paint(); c.globalAlpha = 1; };
    const logo = (left, top, size, colors) => LOGO.forEach(([, d], i) => {
      const jump = at(200 + i * 150, 600), away = 1 - ease(jump), [dx, dy, turn, x, y] = from[i];
      c.save(); c.globalAlpha = Math.min(1, jump * 3); c.translate(left, top); c.scale(size, size); c.translate(x + dx * away, y + dy * away); c.rotate(turn * away * Math.PI / 180); c.translate(-x, -y); c.fillStyle = colors[i]; c.fill(new Path2D(d)); c.restore();
    });
    return { at, ease, fade, logo, counted: countingUp(w, r, ease(at(1100, 1400)), shown ? money : null) };
  };
  const part = r.saved > 0 && r.received > 0 ? r.saved / r.received : r.saved <= 0 && r.bills > 0 ? r.onTime / r.bills : r.saved > 0 ? 1 : 0;
  const ring = ms => {
    const { at, ease, fade, logo, counted } = tools(ms);
    c.fillStyle = '#042c53'; c.fillRect(0, 0, 1080, 1350);
    logo(90, 90, 1.6, ['#ffffff', '#f6c044', '#85b7eb']);
    fade(600, () => text('Budget planner', 200, 148, 40, 700, '#ffffff', 700));
    fade(800, () => { mid(title, 540, 300, 60, 800, '#ffffff'); mid(range, 540, 356, 36, 500, '#b5d4f4'); });
    const round = (to, color) => { c.beginPath(); c.arc(540, 695, 262, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * to); c.lineWidth = 54; c.lineCap = 'round'; c.strokeStyle = color; c.stroke(); };
    fade(900, () => round(1, '#154a80'));
    const full = Math.min(1, part) * ease(at(1100, 1600)); if (full > 0) round(full, '#f6c044');
    fade(1100, () => { mid(w.label, 540, 610, 44, 700, '#ffffff', 400); mid(counted, 540, 735, 130, 800, '#ffffff', 400, w.big); });
    if (shown && r.saved > 0 && r.received > 0 && part <= 1) fade(2300, () => mid(`${Math.floor(part * 100)}% of what I received`, 540, 800, 32, 500, '#b5d4f4', 380));
    fade(2400, () => mid(w.line, 540, 1060, 46, 700, '#ffffff'));
    w.facts.forEach((fact, i) => fade(3300 + i * 350, () => mid(fact, 540, 1150 + i * 64, 40, 500, '#b5d4f4')));
    return said;
  };
  const coins = ms => {
    const { at, ease, fade, logo, counted } = tools(ms);
    c.fillStyle = '#085041'; c.fillRect(0, 0, 1080, 1350);
    logo(90, 90, 1.6, ['#ffffff', '#f6c044', '#5dcaa5']);
    fade(600, () => text('Budget planner', 200, 148, 40, 700, '#ffffff', 700));
    fade(800, () => { text(title, 90, 300, 56, 800, '#ffffff'); text(range, 90, 356, 36, 500, '#9fe1cb'); });
    fade(1100, () => { text(w.label, 90, 475, 48, 700, '#ffffff'); text(counted, 90, 625, 160, 800, '#f6c044', 900, w.big); });
    fade(2200, () => text(w.line, 90, 695, 44, 500, '#ffffff'));
    let y = 820;
    if (r.best) {
      const top = Math.max(...r.months.map(m => m.saved)), slot = 900 / count, wide = Math.min(slot - 10, 150);
      r.months.forEach((m, i) => {
        const many = m.saved > 0 ? Math.max(1, Math.round(m.saved / top * 9)) : 0, x = 90 + slot * i + (slot - wide) / 2;
        for (let k = 0; k < many; k++) {
          const fall = at(2400 + i * 900 / count + k * 110, 420); if (!fall) continue;
          const y = 1092 - (k + 1) * 32 - (1 - ease(fall)) * 420;
          c.globalAlpha = Math.min(1, fall * 3); block(x, y, wide, 30, 12, '#b9791a'); block(x, y, wide, 24, 12, '#f6c044'); block(x + wide * .18, y + 9, wide * .64, 5, 2, '#d99a24'); c.globalAlpha = 1;
        }
        fade(2300, () => mid(names[i], x + wide / 2, 1140, 32, 500, '#9fe1cb', slot));
      });
      fade(2300, () => block(90, 1095, 900, 3, 0, '#2b7a66'));
      y = 1220;
    }
    w.facts.forEach((fact, i) => fade(3900 + i * 350, () => { block(90, y + i * 62 - 29, 30, 30, 15, '#f6c044'); text(fact, 142, y + i * 62, 38, 700, '#ffffff', 848); }));
    return said;
  };
  const receipt = ms => {
    const { at, ease, fade, logo, counted } = tools(ms);
    c.fillStyle = '#14654a'; c.fillRect(0, 0, 1080, 1350);
    const ink = '#10382b', soft = '#4b5f57', L = 220, R = 860, all = r.months.filter(m => shown ? m.saved : m.saved > 0), good = all.slice(all.length > 5 ? -4 : 0), older = all.slice(0, all.length - good.length);
    const rows = [older.length > 0 && [`${older.length} earlier months`, shown ? money(older.reduce((sum, m) => sum + m.saved, 0)) : 'Saved'], ...good.map(m => [monthName(m.month), shown ? money(m.saved) : 'Saved']), r.bills > 0 && ['Bills paid', String(r.bills)], r.onTime > 0 && ['Paid on time', String(r.onTime)], r.finished.length > 0 && ['Plans finished', String(r.finished.length)]].filter(Boolean);
    const foot = (rows.length ? 455 : 405) + rows.length * 54, bottom = foot + 455, slide = (1 - ease(at(0, 1500))) * -bottom;
    c.save(); c.translate(0, Math.max(0, (1350 - bottom - 60) / 2) + slide);
    c.fillStyle = '#fffdf6'; c.beginPath(); c.moveTo(160, 60); c.lineTo(920, 60); c.lineTo(920, bottom);
    for (let i = 0; i < 20; i++) c.lineTo(920 - 38 * i - 19, bottom + 24), c.lineTo(920 - 38 * (i + 1), bottom);
    c.closePath(); c.fill();
    logo(506, 105, 1.3, [ink, '#f0a914', '#1f9d6b']);
    const dash = y => { c.strokeStyle = '#a9b8b0'; c.lineWidth = 3; c.setLineDash([14, 10]); c.beginPath(); c.moveTo(L, y); c.lineTo(R, y); c.stroke(); c.setLineDash([]); };
    mid('Budget planner', 540, 232, 36, 700, ink, 640); mid(title, 540, 300, 50, 800, ink, 640); mid(range, 540, 348, 32, 500, soft, 640); dash(385);
    rows.forEach(([name, value], i) => fade(1300 + i * 220, () => { text(name, L, 440 + i * 54, 34, 500, ink, 400); right(value, R, 440 + i * 54, 34, 700, ink, 230); }));
    dash(foot - 20);
    fade(2400, () => mid(w.label, 540, foot + 45, 40, 700, ink, 640));
    c.globalAlpha = at(2400, 200); mid(countingUp(w, r, ease(at(2400, 1300)), shown ? money : null), 540, foot + 165, 124, 800, '#14654a', 640, w.big); c.globalAlpha = 1;
    fade(3500, () => mid(w.line, 540, foot + 220, 36, 500, ink, 640));
    dash(foot + 255);
    fade(3900, () => mid('Thank you for looking after your money', 540, foot + 308, 30, 500, soft, 640));
    fade(4100, () => { let x = 300; for (let i = 0; x < 780; i++) { const wide = [4, 9, 5, 13, 4, 7][(i * 7 + count) % 6]; block(x, foot + 335, wide, 76, 0, ink); x += wide + [6, 10, 5][i % 3]; } });
    c.restore();
    return said;
  };
  const other = { ring, coins, receipt }[design];
  if (other) return other;
  return ms => {
    const at = (start, length) => Math.min(1, Math.max(0, (ms - start) / length)), ease = p => 1 - (1 - p) ** 3, fade = (start, paint) => { c.globalAlpha = at(start, 350); paint(); c.globalAlpha = 1; };
    c.fillStyle = '#10382b'; c.fillRect(0, 0, 1080, 1350);
    for (let k = 0; k < 4; k++) for (let i = 0; i < 5; i++) {
      const fall = at(2300 + (i * 5 + k * 7) % 12 * 70, 1100), left = 1 - ease(fall);
      c.save(); c.globalAlpha = Math.min(1, fall * 4); c.translate(670 + i * 80 + (k * 37 + i * 23) % 50, 55 + k * 85 + (i * 53 + k * 29) % 60 - left * 480); c.rotate(i * 1.3 + k + left * (i % 2 ? 7 : -7)); block(-11, -17, 22, 34, 7, ['#f6c044', '#3fcf8e', '#ff8468', '#9db9ff'][(i * 3 + k * 2 + (k >> 1)) % 4]); c.restore();
    }
    LOGO.forEach(([, d], i) => {
      const jump = at(200 + i * 150, 600), left = 1 - ease(jump), [dx, dy, turn, x, y] = from[i];
      c.save(); c.globalAlpha = Math.min(1, jump * 3); c.translate(90, 90); c.scale(1.6, 1.6); c.translate(x + dx * left, y + dy * left); c.rotate(turn * left * Math.PI / 180); c.translate(-x, -y); c.fillStyle = ['#ffffff', '#f6c044', '#3fcf8e'][i]; c.fill(new Path2D(d)); c.restore();
    });
    fade(600, () => text('Budget planner', 200, 148, 40, 700, '#ffffff', 420));
    fade(800, () => { text(`My ${spanName(count)} recap`, 90, 330, 56, 800, '#ffffff', 540); text(range, 90, 388, 36, 500, '#cfe5da', 540); });
    fade(1100, () => { text(w.label, 90, 530, 48, 700, '#ffffff'); text(countingUp(w, r, ease(at(1100, 1400)), shown ? money : null), 90, 690, 170, 800, '#8df0bd', 900, w.big); });
    fade(2200, () => text(w.line, 90, 765, 44, 500, '#ffffff'));
    let y = 880;
    if (r.best) {
      const top = Math.max(...r.months.map(m => m.saved)), slot = 900 / count, wide = Math.min(slot - 12, 110);
      r.months.forEach((m, i) => {
        const tall = Math.max(0, m.saved) / top * 200 * ease(at(2600 + 700 * i / count, 700)), x = 90 + slot * i + (slot - wide) / 2;
        if (tall > 0) block(x, 1060 - tall, wide, tall, [Math.min(10, tall), Math.min(10, tall), 0, 0], m.month === r.best ? '#f6c044' : '#4f8f76');
        c.textAlign = 'center'; fade(2400, () => text(names[i], x + wide / 2, 1105, 32, 500, '#cfe5da', slot)); c.textAlign = 'left';
      });
      fade(2400, () => block(90, 1060, 900, 3, 0, '#2e5f4c'));
      y = 1195;
    }
    w.facts.forEach((fact, i) => fade(3700 + i * 350, () => { block(90, y + i * 66 - 29, 30, 30, 9, '#3fcf8e'); text(fact, 142, y + i * 66, 40, 700, '#ffffff', 848); }));
    return [`My ${spanName(count)} recap, ${range}.`, `${w.label} ${w.big} ${w.line}.`, ...w.facts].join(' ');
  };
}
function planItem(p) {
  const bill = byId(p.billId);
  const li = item(iconTile(p.left ? picked(bill.data.icon) || 'receipt-text' : 'check', p.left ? '' : 'good'), p.name, p.left ? `${p.paid} of ${p.of} paid, ${plural(p.left, 'month')} left. Last one ${dayName(p.last)}, ${p.last.slice(0, 4)}.` : `All ${p.of} paid. Well done!`,
    p.left ? [amountText(money(p.cents)), h('small', { class: 'muted' }, 'left to pay')] : amountText('Done', 'good'), () => billForm(bill));
  li.querySelector('.what').append(goalBar(p.paid / p.of));
  li.classList.add('plan');
  return li;
}
// How the Bills page is filtered and sorted. Back to normal after a reload, so no bill stays hidden.
const billView = { show: 'all', by: 'due' };
function choices(key, label, options) {
  return h('fieldset', { class: 'segments slim' }, h('legend', {}, label), options.map(([value, text]) => h('label', {}, h('input', { type: 'radio', name: key, value, checked: billView[key] === value,
    onchange: () => { billView[key] = value; render(); root.querySelector(`input[name=${key}]:checked`)?.focus(); } }), text)));
}
function Bills(all) {
  const running = plans(all).filter(p => p.left || monthOf(p.finishedOn) === monthOf(today()));
  const bills = billsFor(all, month), s = summary(all, month), next = month === monthOf(today()) ? upcomingBills(all, month) : [];
  const many = bills.length + next.length > 1, show = many ? billView.show : 'all', by = many ? billView.by : 'due';
  const list = arrangeBills(bills, show, by), count = bills.filter(d => !d.paidOn).length;
  const empty = show === 'unpaid' && bills.length ? 'Nothing left to pay this month.' : show === 'paid' && bills.length ? 'Nothing paid yet this month.' : 'No bills this month. Add rent, internet or anything with a due date.';
  return [section('Bills', list.map(billItem), empty, addButton('Add bill', () => billForm()), bills.length > 0 && `${money(s.unpaid)} unpaid, ${money(s.bills - s.unpaid)} paid.`,
    many && h('div', { class: 'col tight tools' }, choices('show', 'Show', [['all', `All (${bills.length})`], ['unpaid', `Unpaid (${count})`], ['paid', `Paid (${bills.length - count})`]]), choices('by', 'Sort by', [['due', 'Due date'], ['amount', 'Highest'], ['name', 'Name']]))),
    show !== 'paid' && running.length > 0 && section('Payment plans', running.map(planItem)),
    show !== 'paid' && next.length > 0 && section('Coming up', arrangeBills(next, 'all', by).map(billItem), '', null, totalOf(next))];
}
// Received salary for the last six months; tapping a month opens it.
function salaryChart(all) {
  const months = Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5)).map(m => [m, salaryFor(all, m)]);
  const top = Math.max(1, ...months.map(([, v]) => v.received + v.expected));
  return h('div', { class: 'chart' }, months.map(([m, v]) => {
    const got = h('span', { class: 'left' }), due = h('span', { class: 'due' });
    got.style.height = `${v.received / top * 100}%`; due.style.height = `${v.expected / top * 100}%`;
    return h('button', { 'aria-label': `${monthName(m)}: ${money(v.received)} received, ${money(v.expected)} to come`, 'aria-current': m === month ? 'true' : null,
      onclick: () => showMonth(m) }, h('span', { class: 'bar' }, due, got),
    new Date(m + '-01T00:00').toLocaleDateString(undefined, { month: 'short' }));
  }));
}
function Money(all) {
  const of = type => live(all, type).filter(r => monthOf(r.data.date) === month).sort((a, b) => b.data.date.localeCompare(a.data.date));
  const spent = of('expense'), salary = salaryFor(all, month), pay = incomeFor(all, month);
  const totals = [...new Set(spent.map(r => r.data.category))].map(c => [c, spent.reduce((t, r) => t + (r.data.category === c ? r.data.cents : 0), 0)]).filter(c => c[1]).sort((a, b) => b[1] - a[1]);
  return [
    (salary.count > 0 || live(all, 'payday').length > 0) && h('section', { class: 'hero fine' },
      h('div', {}, h('h2', {}, 'Salary this month'), h('p', { class: 'big num' }, money(salary.received + salary.expected)),
        h('p', { class: 'muted' }, `${plural(salary.count, 'payday')}: ${money(salary.received)} received, ${money(salary.expected)} still to come.`)),
      salaryChart(all)),
    section('Income', pay.map(r => flash(item(iconTile('arrow-down-left', r.data.received ? 'good' : ''), r.data.name, `${r.data.received ? 'Received' : 'Expected'} ${dayName(r.data.date)}`,
      [r.data.received ? inOut(r.data.cents) : amountText(money(r.data.cents), 'muted'), !r.data.received && !viewOnly() && h('button', { class: 'small pay', disabled: r.data.date > today(), title: r.data.date > today() ? 'Not arrived yet' : '', onclick: () => receive(r) }, 'Received')], () => incomeForm(r)), r)),
    'No income this month yet.', addButton('Add income', () => incomeForm())),
    totals.length > 0 && section('Spending by category', totals.map(([c, v]) => item(iconTile(categoryIcon(c)), c, '', amountText(money(v))))),
    section('Spending', spent.map(r => flash(item(iconTile(categoryIcon(r.data.category)), r.data.note || r.data.category, `${r.data.note ? r.data.category + ', ' : ''}${dayName(r.data.date)}`, inOut(-r.data.cents), () => expenseForm(r)), r)),
      'No spending this month. Log it from Home.')
  ];
}
function goalBar(part) {
  const fill = h('span');
  fill.style.width = `${Math.max(0, Math.min(1, part)) * 100}%`;
  return h('div', { class: 'goal', 'aria-hidden': 'true' }, fill);
}
function Savings(all) {
  const s = settings(), now = summary(all, month), total = now.savingsTotal;
  const list = live(all, 'saving').sort((a, b) => b.data.date.localeCompare(a.data.date));
  return [
    h('section', { class: 'hero' }, h('div', { class: 'row' }, h('h2', {}, 'Saved so far'), !viewOnly() && h('button', { class: 'plain', onclick: planForm }, 'Edit plan')),
      h('p', { class: 'big num' }, money(total)),
      s.goalCents > 0 && goalBar(total / s.goalCents),
      h('p', { class: 'muted' }, s.goalCents > 0 ? `${Math.max(0, Math.floor(total / s.goalCents * 100))}% of ${money(s.goalCents)}${s.goalName ? ` for ${s.goalName}` : ''}.` : 'Set a goal to see your progress.',
        s.savingsPlan > 0 ? ` You plan to save ${money(s.savingsPlan)} ${s.savingsSchedule ? scheduleText(s.savingsSchedule).replace('Every', 'every') : 'each month'}${s.savingsStart ? ` from ${fullDate(s.savingsStart)}` : ''}${s.savingsEnd ? ` until ${fullDate(s.savingsEnd)}` : ''}.` : ''),
      s.savingsPlan > 0 && h('p', { class: 'total' }, `${monthName(month)}: ${money(Math.max(0, now.saved))} saved, ${money(now.reserve)} not saved yet.`),
      !viewOnly() && h('div', { class: 'buttons stack' }, h('button', { class: 'main', onclick: () => savingForm(1) }, 'Move to savings'), h('button', { onclick: () => savingForm(-1), disabled: total <= 0 }, 'Take from savings'))),
    section('History', list.map(r => flash(item(iconTile('piggy-bank', r.data.cents > 0 ? 'good' : ''), r.data.cents < 0 ? 'Taken out' : r.data.leftover ? 'Month’s leftover' : 'Saved', `${dayName(r.data.date)}`,
      [inOut(r.data.cents), !viewOnly() && h('button', { class: 'plain danger', 'aria-label': `Delete entry of ${money(r.data.cents)}`, onclick: () => removeWithUndo(r, 'Savings entry deleted.') }, 'Delete')]), r)), 'Nothing saved yet.')
  ];
}
const explain = err => err instanceof TypeError ? 'You seem to be offline. Try again when you’re connected.' : err.message;
const newPassword = label => [field(label, 'password', { type: 'password', required: true, autocomplete: 'new-password' }),
  field('Repeat the password', 'repeat', { type: 'password', required: true, autocomplete: 'new-password' })];
const MISMATCH = 'The two passwords don’t match.';
function passwordForm() {
  openForm('Change password', [field('Current password', 'old', { type: 'password', required: true, autocomplete: 'current-password' }), ...newPassword('New password'),
    h('p', { class: 'muted' }, 'Your other devices will ask you to log in again.')], async v => {
    if (v.password !== v.repeat) return MISMATCH;
    try { await store.changePassword(v.old, v.password); toast('Password changed.'); } catch (err) { return explain(err); }
  }, null, 'Change password');
}
const nameField = value => field('Username', 'name', { value: value || '', required: true, minLength: 3, maxLength: 30, autocomplete: 'username', autocapitalize: 'none', spellcheck: false });
function renameForm() {
  openForm('Change username', [nameField(store.user()?.name), h('p', { class: 'muted' }, 'You’ll use it the next time you log in, here and in the phone app.')], async v => {
    try { await store.rename(v.name); toast(`Your username is now ${store.user().name}.`, null, 'users'); } catch (err) { return explain(err); }
  });
}

/* ---------- people (owner only) ---------- */
let people = null;
async function loadPeople() {
  if (!store.user()?.owner) return;
  try { people = (await store.people()).people; } catch (err) { people = { error: explain(err) }; }
  if (tab === 'People') render();
}
// Runs a change to the people list, then shows the new list.
async function managePeople(work, text, name = 'users', tone = 'info') {
  try { await work(); toast(text, null, name, tone); } catch (err) { toast(explain(err), null, 'ellipsis', 'warn'); }
  await Promise.all([loadPeople(), store.sync()]);
}
function showLink(title, intro, link, text, note) {
  const box = h('input', { value: link, readOnly: true, 'aria-label': 'Link', onfocus: e => e.target.select() });
  const copy = h('button', { class: 'main', onclick: async () => {
    try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; } catch { box.focus(); copy.textContent = 'Press Ctrl+C to copy'; }
  } }, 'Copy message');
  dialog.replaceChildren(h('div', { class: 'col tight' }, h('h2', { id: 'dialog-title' }, title), h('p', {}, intro), box, h('p', { class: 'muted' }, note),
    h('div', { class: 'buttons' }, copy, h('button', { onclick: () => dialog.close() }, 'Done'))));
  dialog.showModal();
}
const shareSignUp = () => showLink('Share your planner', 'Anyone with this link can ask for an account. Nobody gets in until you approve them here.', `${location.origin}/#join`,
  `Ask for your own budget planner here: ${location.origin}/#join`, 'The link always works, so you can send it to as many people as you like.');
async function shareReset(p) {
  let made;
  try { made = await store.resetLink(p.id); } catch (err) { return toast(explain(err), null, 'ellipsis', 'warn'); }
  const link = `${location.origin}/#reset=${made.code}`, until = new Date(made.expires).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  showLink(`New password for ${p.name}`, `Send this link only to ${p.about || p.name}. It works once, until ${until}.`, link, `Choose a new password for your budget planner: ${link}`, 'This link is shown only now. If you lose it, make a new one.');
}
const dayOf = ms => dayName(new Date(ms).toLocaleDateString('en-CA'));
function removePerson(p) {
  if (confirm(`Remove ${p.about || p.name}? Their account and all their entries will be deleted for good.`)) managePeople(() => store.removePerson(p.id), `${p.name} was removed.`, 'trash-2', 'warn');
}
function People() {
  const others = Array.isArray(people) ? people.filter(p => !p.owner) : [], by = status => others.filter(p => p.status === status);
  const waiting = by('waiting'), active = by('active'), paused = by('paused');
  const person = (p, sub, tone, ...buttons) => h('li', {}, iconTile('users', tone), h('div', { class: 'what' }, h('strong', {}, p.about || p.name), h('small', {}, `${p.about ? `Username: ${p.name}. ` : ''}${sub}`)), h('div', { class: 'end' }, buttons));
  const act = (text, p, cls, onclick) => h('button', { class: cls, 'aria-label': `${text}: ${p.about || p.name}`, onclick }, text);
  const access = (p, status, text, name, tone) => () => managePeople(() => store.setAccess(p.id, status), text, name, tone);
  const count = (n, text, cls) => h('div', { class: `count ${n ? cls : ''}` }, h('strong', { class: 'num' }, String(n)), text);
  if (!Array.isArray(people)) return [h('p', { class: 'empty', role: 'status' }, people?.error || 'Loading…'), people?.error && h('button', { onclick: loadPeople }, 'Try again')];
  return [
    h('div', { class: 'counts' }, count(waiting.length, 'Waiting', 'ask'), count(active.length, 'Active', 'ok'), count(paused.length, 'Paused', 'off')),
    h('section', { class: 'people' }, h('div', { class: 'row' }, h('h2', {}, 'Waiting for you'), addButton('Share link', shareSignUp)),
      waiting.length ? h('ul', { class: 'list' }, waiting.map(p => person(p, `Asked ${dayOf(p.since)}.`, 'ask',
        act('Decline', p, 'plain danger', () => { if (confirm(`Decline ${p.about || p.name}? Their request will be deleted.`)) managePeople(() => store.removePerson(p.id), `${p.name} was declined.`, 'trash-2', 'warn'); }),
        act('Approve', p, 'small pay', access(p, 'active', `${p.name} is approved and can log in now.`, 'check', 'good')))))
        : h('p', { class: 'empty' }, 'No one is waiting. New requests show up here.'),
      waiting.length > 3 && h('button', { class: 'plain danger', onclick: () => { if (confirm(`Decline all ${waiting.length} requests?`)) managePeople(store.declineAll, 'All requests were declined.', 'trash-2', 'warn'); } }, 'Decline all')),
    h('section', { class: 'people' }, h('h2', {}, 'Active'),
      active.length ? h('ul', { class: 'list' }, active.map(p => person(p, p.lastLogin ? `Last logged in ${dayOf(p.lastLogin)}.` : 'Hasn’t logged in yet.', 'good',
        act('Reset password', p, 'small', () => shareReset(p)), act('Pause', p, 'small', access(p, 'paused', `${p.name} is paused. Their entries are kept.`)), act('Remove', p, 'plain danger', () => removePerson(p)))))
        : h('p', { class: 'empty' }, 'Only you so far.')),
    paused.length > 0 && h('section', { class: 'people' }, h('h2', {}, 'Paused'), h('ul', { class: 'list' }, paused.map(p => person(p, 'Can’t log in. Entries are kept.', 'late',
      act('Turn back on', p, 'small pay', access(p, 'active', `${p.name} can log in again.`, 'check', 'good')), act('Remove', p, 'plain danger', () => removePerson(p)))))),
    h('p', { class: 'muted' }, 'You never see anyone’s entries here, but they are stored in your Cloudflare account, so let people know that.')];
}
function downloadBackup() {
  const url = URL.createObjectURL(new Blob([makeBackup(store.records())], { type: 'application/json' }));
  h('a', { href: url, download: `budget-backup-${today()}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  toast('Backup downloaded. Keep it somewhere private.');
}
async function restoreBackup(file) {
  try {
    const saved = readBackup(await file.text());
    if (!confirm('Restore this backup? Entries in it replace the ones here. Anything you added since then stays.')) return;
    const n = store.restore(saved);
    toast(n ? `${n === 1 ? '1 entry' : `${n} entries`} restored.` : 'Everything in this backup is already here.');
  } catch (err) { toast(err.message, null, 'ellipsis', 'warn'); }
}
function clearForm() {
  const all = store.records(), months = usedMonths(all), years = [...new Set(months.map(m => m.slice(0, 4)))];
  const about = h('p', {}), option = (value, text) => h('option', { value }, text);
  const label = v => v === 'all' ? 'everything' : v.length === 4 ? v : monthName(v);
  const choose = h('select', { name: 'what', required: true, onchange: e => draw(e.target.value) }, option('', 'Choose…'),
    months.length > 0 && h('optgroup', { label: 'One month' }, months.map(m => option(m, monthName(m)))),
    years.length > 0 && h('optgroup', { label: 'A whole year' }, years.map(y => option(y, y))), option('all', 'Everything'));
  openForm('Clear data', [
    h('label', {}, 'What to clear', choose), about,
    h('p', { class: 'warn' }, h('strong', {}, 'This can’t be undone.'), ' Without a backup, those entries are gone for good, on every device you use.'),
    h('button', { type: 'button', onclick: downloadBackup }, 'Download a backup first'),
    field('Type DELETE to confirm', 'sure', { autocomplete: 'off', autocapitalize: 'characters', spellcheck: false })
  ], async v => {
    if (v.sure.trim().toUpperCase() !== 'DELETE') return 'Type DELETE to confirm.';
    const period = v.what === 'all' ? null : v.what;
    const everywhere = await store.clear(records => clearing(records, period, today(), { currency: settings().currency, savingsPlan: 0, goalName: '', goalCents: 0 }));
    toast(`${period ? `${label(period)} is cleared.` : 'All data cleared. You can start fresh.'}${everywhere ? '' : ' Your account and other devices will follow when you’re online.'}`, null, 'trash-2', 'warn');
  }, null, 'Delete');
  const button = dialog.querySelector('.main');
  button.classList.add('risk');
  const draw = v => {
    about.textContent = !v ? 'Pick a month, a year or everything.' : v === 'all' ? 'Deletes all your income, salary days, bills, spending, savings and settings. Your login and currency stay.'
      : `Deletes the income, spending, savings and paid bills from ${label(v)}. Salary days, repeating bills and unpaid bills stay. Money left over from then no longer counts in later months.`;
    button.textContent = v ? `Delete ${label(v)}` : 'Delete';
  };
  draw('');
}
const REMIND_CHOICES = [[14, '2 weeks before'], [7, '1 week before'], [5, '5 days before'], [3, '3 days before'], [2, '2 days before'], [1, '1 day before'], [0, 'On the day']];
const currencyNames = new Intl.DisplayNames(undefined, { type: 'currency' });
const currencies = () => Intl.supportedValuesOf('currency');
// Parts of Settings someone opened. They close again when the page is reloaded.
const opened = new Set();
function toggleOpen(key) {
  if (!opened.delete(key)) opened.add(key);
  render();
  root.querySelector(`[data-key=${key}]`)?.focus();
}
/** A row that opens to show more, so Settings stays short. */
function fold(key, name, title, sub, ...inside) {
  const isOpen = opened.has(key);
  return h('div', { class: isOpen ? 'fold open' : 'fold' },
    h('h2', {}, h('button', { class: 'fold-row', 'data-key': key, 'aria-expanded': String(isOpen), onclick: () => toggleOpen(key) }, iconTile(name), h('span', { class: 'what' }, title, h('small', {}, sub)), icon('chevron-right'))),
    isOpen && h('div', { class: 'col tight inside' }, inside));
}
const THEMES = [['device', 'Auto', 'smartphone', 'Colors now follow your device.'], ['light', 'Light', 'sun', 'Light mode is on.'], ['dark', 'Dark', 'moon', 'Dark mode is on.']];
function Settings() {
  const s = settings(), paydays = live(store.records(), 'payday'), all = categories(s);
  const shown = all.length <= 3 || opened.has('categories') ? all : all.slice(0, 2), reminders = REMIND_CHOICES.filter(([n]) => s.remind.includes(n)).map(([, text]) => text);
  const theme = localStorage.getItem('budget-theme') || 'device';
  return [h('section', {}, h('div', { class: 'row' }, h('h2', {}, 'Salary days'), addButton('Add', () => paydayForm())),
    paydays.length ? h('ul', { class: 'list' }, paydays.map(r => flash(item(iconTile('wallet', 'good'), r.data.name, `${scheduleText(r.data)}. ${r.data.notify ? 'Reminder on' : 'Reminder off'}.`, amountText(money(r.data.cents)), () => paydayForm(r)), r)))
      : h('p', { class: 'empty' }, 'Add the days you get paid, like every Friday or the 15th and 30th. They’ll show up in your income.')),
  h('section', {}, h('div', { class: 'row' }, h('h2', {}, 'Spending categories'), addButton('Add', () => { if (!opened.has('categories')) toggleOpen('categories'); categoryForm(); })),
    h('ul', { class: 'list' }, shown.map(c => item(iconTile(categoryIcon(c)), c, '', categories(s).length > 1 && h('button', { class: 'plain danger', 'aria-label': `Remove ${c}`,
    onclick: () => save('settings', s.categories.includes(c) ? { ...s, categories: s.categories.filter(x => x !== c), icons: Object.fromEntries(Object.entries(s.icons).filter(([x]) => x !== c)) } : { ...s, hidden: [...s.hidden, c] }, 'settings', `${c} removed. Past spending keeps it.`, 'trash-2', 'warn') }, 'Remove'), () => categoryForm(c)))),
    h('div', { class: 'buttons' }, all.length > 1 && h('button', { onclick: arrangeForm }, 'Arrange'), all.length > 3 && h('button', { 'data-key': 'categories', 'aria-expanded': String(opened.has('categories')), onclick: () => toggleOpen('categories') }, opened.has('categories') ? 'Show less' : `Show all ${all.length}`))),
  h('section', { class: 'col' }, h('h2', {}, 'Look'),
    h('fieldset', { class: 'segments' }, h('legend', {}, 'Light or dark on this device'), THEMES.map(([value, text, name, said]) => h('label', {}, h('input', { type: 'radio', name: 'theme', value, checked: value === theme,
      onchange: () => { localStorage.setItem('budget-theme', value); applyTheme(); toast(said, null, name, 'info'); } }), icon(name), text)), h('p', { class: 'muted' }, 'Auto follows your device.')),
    h('label', { class: 'check between' }, icon('zap'), h('span', { class: 'what' }, 'Animations'), h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: !calm(),
      onchange: e => { localStorage.setItem('budget-motion', e.target.checked ? 'on' : 'off'); applyMotion(); toast(e.target.checked ? 'Animations are on.' : 'Animations are off.', null, 'zap', 'info'); } })),
    field('Currency', 'currency', { value: s.currency, onchange: e => save('settings', { ...s, currency: e.target.value }, 'settings', `Amounts now show in ${e.target.value}.`, 'wallet') }, currencies())),
  h('section', { class: 'folds' }, h('h2', {}, 'More'),
    fold('reminders', 'bell', 'Bill reminders', reminders.length ? joined(reminders.map((t, i) => i ? t.toLowerCase() : t)) : 'Only for overdue bills', h('p', { class: 'muted' }, 'When your phone reminds you. Overdue bills remind you every day.'),
      h('fieldset', { class: 'chips', 'aria-label': 'Bill reminders' }, REMIND_CHOICES.map(([n, text]) => h('label', { class: 'chip' }, h('input', { type: 'checkbox', checked: s.remind.includes(n),
      onchange: e => save('settings', { ...s, remind: e.target.checked ? [...s.remind, n].sort((a, b) => b - a) : s.remind.filter(x => x !== n) }, 'settings', e.target.checked ? `Reminder on: ${text.toLowerCase()}.` : `Reminder off: ${text.toLowerCase()}.`, 'receipt-text', 'info') }), text)))),
    fold('data', 'shield', 'Your data', 'Back up, restore or clear', h('p', { class: 'muted' }, 'A backup saves every entry to a file. Anyone who has the file can read it, so keep it somewhere private.'),
      h('div', { class: 'buttons' }, h('button', { onclick: downloadBackup }, 'Download backup'), h('button', { onclick: () => {
        h('input', { type: 'file', accept: '.json,application/json', onchange: e => { if (e.target.files[0]) restoreBackup(e.target.files[0]); } }).click();
      } }, 'Restore a backup'), h('button', { class: 'danger', onclick: clearForm }, 'Clear data'))),
    fold('account', 'users', 'Your account', store.user() ? `Logged in as ${store.user().name}` : 'Username, password and log out',
      h('div', { class: 'buttons' }, store.user() && h('button', { onclick: renameForm }, 'Change username'), h('button', { onclick: passwordForm }, 'Change password'), h('button', { onclick: () => {
      const n = store.pendingCount();
      if (n && !confirm(`${plural(n, 'entry').replace('entrys', 'entries')} not synced yet will be lost. Log out anyway?`)) return;
      tab = 'Home'; cameFrom = ''; places = {}; people = null; store.logout().then(boot).then(() => toast('You’re logged out.', null, 'check', 'info'));
    } }, 'Log out')))),
  h('p', { class: 'muted' }, 'This planner only tracks money. It never connects to your bank.')];
}

// mode: 'login', 'setup' (first time), 'join' (ask for an account), 'waiting' (asked) or 'reset' (forgotten password)
/** The logo in three pieces that jump together. Plays when the page opens, every 8 seconds, and when tapped. */
const LOGO = [['stem','M5 0h4a5 5 0 0 1 5 5v44a5 5 0 0 1-5 5h-4a5 5 0 0 1-5-5v-44a5 5 0 0 1 5-5z'],['top','M22 0h9.5a12.5 12.5 0 0 1 0 25h-9.5a4 4 0 0 1-4-4v-17a4 4 0 0 1 4-4z'],['base','M22 29h19.5a12.5 12.5 0 0 1 0 25h-19.5a4 4 0 0 1-4-4v-17a4 4 0 0 1 4-4z']];
let logoPlayed = false;
function logo() {
  const make = (tag, attrs) => { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) el.setAttribute(k, attrs[k]); return el; };
  const svg = make('svg', { viewBox: '0 0 108 108', 'aria-hidden': 'true' }), parts = make('g', { transform: 'translate(24.3 24.3) scale(1.1)' });
  parts.append(...LOGO.map(([name, d]) => make('path', { class: name, d })));
  svg.append(make('rect', { width: 108, height: 108, rx: 25 }), parts);
  const button = h('button', { type: 'button', class: logoPlayed || motion() === 'off' ? 'mark' : 'mark play', 'aria-label': 'Play the logo animation', onclick: () => playLogo(button) }, svg);
  logoPlayed = true;
  return button;
}
function playLogo(mark) { mark.classList.remove('play'); void mark.offsetWidth; mark.classList.add('play'); }
setInterval(() => {
  const mark = root.querySelector('.mark');
  // Not while someone types, and never when animations are turned off in the planner's settings.
  if (mark && !document.hidden && motion() !== 'off' && !document.activeElement?.matches('input, select')) playLogo(mark);
}, 8000);
let askedName = '';
// After too many wrong passwords: the username that has to wait, and until when.
let lock = { name: '', until: 0 };
const clock = s => s < 60 ? String(s) : `${s >= 3600 ? Math.floor(s / 3600) + ':' : ''}${String(Math.floor(s / 60) % 60).padStart(s >= 3600 ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
/** Keeps the button off and counting down while the typed username is locked. */
function countdown(button, text, typedName, error) {
  const tick = () => {
    const left = Math.ceil((lock.until - Date.now()) / 1000), on = left > 0 && typedName() === lock.name;
    button.disabled = on; button.textContent = on ? `Try again in ${clock(left)}` : text;
    if (left > 0 && button.isConnected) setTimeout(tick, (lock.until - Date.now()) % 1000 || 1000);
    else if (left <= 0 && typedName() === lock.name) { error.className = 'good'; error.textContent = 'You can try to log in again now.'; }
  };
  tick();
}
function loginScreen(mode) {
  if (mode === 'waiting') return h('main', { class: 'login' }, logo(), h('h1', {}, 'Request sent'),
    h('p', { role: 'status' }, 'The person who runs this site needs to approve you first. After that, log in as ', h('strong', {}, askedName), ' with the password you chose, here or in the phone app.'),
    h('button', { class: 'main', onclick: () => { screen = 'login'; render(); } }, 'Go to log in'));
  const isNew = mode !== 'login', creates = mode === 'setup' || mode === 'join';
  const [title, action, intro] = {
    setup: ['Set up your budget planner', 'Create my planner', 'Keep this password somewhere safe. You’ll use it here and in the phone app.'],
    join: ['Ask for an account', 'Send request', 'You’ll get your own private planner once the person who runs this site approves you. Other people can’t see your entries. That person also runs the database, so join only if you trust them.'],
    reset: ['Choose a new password', 'Save new password', 'Ask the person who runs this site for a reset link. If you set this planner up yourself, use your setup code. Your entries stay, and other devices will ask you to log in again.'],
    login: ['Budget planner', 'Log in', '']
  }[mode];
  const show = to => () => { screen = to; codeFromLink = ''; render(); };
  const error = h('p', { class: 'warn', role: 'alert' }), button = h('button', { class: 'main' }, action);
  const typedName = () => form.elements.name?.value.trim().toLowerCase();
  const form = h('form', { onsubmit: async e => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    if (isNew && v.password !== v.repeat) { error.textContent = MISMATCH; return; }
    button.disabled = true; error.textContent = '';
    try {
      if (mode === 'join') {
        await store.join(v.about, v.name, v.password, v.currency);
        askedName = v.name.trim().toLowerCase(); screen = 'waiting'; render(); scrollTo(0, 0);
        return toast('Request sent.', null, 'check', 'good');
      }
      if (mode === 'setup') await store.setup(v.code, v.name, v.password, { currency: v.currency, savingsPlan: 0, goalName: '', goalCents: 0 });
      else if (mode === 'reset') await store.reset(v.code, v.password);
      else await store.login(v.name, v.password);
      ready = true; screen = 'login'; codeFromLink = ''; render();
      toast({ setup: 'Your planner is ready.', reset: `Password changed. You’re logged in as ${store.user().name}.`, login: 'Welcome back.' }[mode]);
    } catch (err) {
      error.className = 'warn'; error.textContent = explain(err); button.disabled = false;
      if (mode === 'login' && err.wait) { lock = { name: typedName(), until: Date.now() + err.wait * 1000 }; countdown(button, action, typedName, error); }
    }
  } },
  mode === 'join' && field('Your name, so the owner knows who you are', 'about', { required: true, maxLength: 60, autocomplete: 'name' }),
  isNew && mode !== 'join' && field({ setup: 'Setup code', reset: 'Reset code or setup code' }[mode], 'code', { required: true, autocomplete: 'off', value: codeFromLink }),
  mode !== 'reset' && nameField(mode === 'login' ? store.user()?.name || askedName : ''),
  creates && field('Currency', 'currency', { required: true, value: Intl.DateTimeFormat().resolvedOptions().timeZone === 'Asia/Manila' ? 'PHP' : 'USD' }, currencies()),
  ...(isNew ? newPassword('Choose a password') : [field('Password', 'password', { type: 'password', required: true, autocomplete: 'current-password' })]),
  error, button,
  mode === 'login' && h('button', { type: 'button', class: 'plain', onclick: show('reset') }, 'Forgot your password?'),
  mode === 'login' && h('button', { type: 'button', class: 'plain', onclick: show('join') }, 'Ask for an account'),
  (mode === 'reset' || mode === 'join') && h('button', { type: 'button', class: 'plain', onclick: show('login') }, 'Back to log in'),
  store.loggedIn() && h('button', { type: 'button', class: 'plain danger', onclick: () => {
    const n = store.pendingCount();
    if (confirm(n ? `${n === 1 ? '1 entry hasn’t' : `${n} entries haven’t`} synced and will be lost. Remove everything from this device?` : 'Remove this account’s entries from this device? They stay in the account.')) store.logout().then(boot);
  } }, `Remove ${store.user()?.name ?? 'this account'} from this device`));
  if (mode === 'login' && lock.until > Date.now()) queueMicrotask(() => countdown(button, action, typedName, error));
  form.elements.name?.addEventListener('input', () => { if (mode === 'login' && lock.until > Date.now()) countdown(button, action, typedName, error); });
  return h('main', { class: 'login' }, logo(), h('h1', {}, title), intro && h('p', { class: 'muted' }, intro), form);
}
// Links look like /#join or /#reset=CODE. The part after # is never sent to a server.
let screen = 'login', codeFromLink = '';
function readLink() {
  const [, to, code] = location.hash.match(/^#(join$|reset(?==))=?([0-9A-Za-z-]*)$/) || [];
  if (!to) return;
  history.replaceState(null, '', location.pathname);
  if (store.loggedIn() && !store.status.loggedOut) return toast('You’re already logged in. Log out first to use that link.', null, 'users', 'info');
  screen = to; codeFromLink = code; render();
}
addEventListener('hashchange', readLink);

const TAB_ICONS = { Home: 'house', Bills: 'receipt-text', Money: 'wallet', Savings: 'piggy-bank', Settings: 'settings', People: 'users' };
const TABS = { Home, Bills, Money, Savings, Settings, People };
const tabs = () => Object.keys(TABS).filter(t => t !== 'People' || store.user()?.owner);
const showMonth = m => {
  if (m === month) return;
  enter = m > month ? 'next' : 'prev'; month = m; editing = ''; places = {}; render();
  const { received } = summary(store.records(), m);
  toast(`${m === monthOf(today()) ? 'Back to this month' : 'Now showing'}: ${monthName(m)}.${received > 0 ? ` ${money(received)} received.` : ' No money received.'}`, null, 'calendar', 'info');
};
// All twelve months of a year. Months that haven't started can't be opened.
function monthPicker() {
  const all = store.records(), now = monthOf(today());
  const used = new Set(usedMonths(all));
  const draw = year => {
    const step = (n, name, off) => h('button', { type: 'button', class: 'round', 'aria-label': name, disabled: off, onclick: () => draw(year + n) }, icon(n < 0 ? 'chevron-left' : 'chevron-right'));
    dialog.replaceChildren(h('div', { class: 'picker' },
      h('div', { class: 'row' }, step(-1, 'Previous year', year <= 2000), h('h2', { id: 'dialog-title', 'aria-live': 'polite' }, String(year)), step(1, 'Next year', year >= Number(now.slice(0, 4)))),
      h('div', { class: 'months' }, Array.from({ length: 12 }, (_, i) => {
        const m = `${year}-${String(i + 1).padStart(2, '0')}`;
        return h('button', { disabled: m > now, 'aria-current': m === month ? 'date' : null, 'aria-label': monthName(m) + (used.has(m) ? ', has entries' : ''), onclick: () => { dialog.close(); showMonth(m); } },
          new Date(m + '-01T00:00').toLocaleDateString(undefined, { month: 'short' }), h('span', { class: used.has(m) ? 'mark' : 'mark off' }));
      })),
      h('div', { class: 'buttons' }, h('button', { class: 'main', onclick: () => { dialog.close(); showMonth(now); } }, 'This month'), h('button', { onclick: () => dialog.close() }, 'Close'))));
  };
  draw(Number(month.slice(0, 4)));
  dialog.showModal();
}
// Each screen remembers how far it was scrolled, and the browser's or phone's Back button returns to it.
let places = {}, cameFrom = '';
history.scrollRestoration = 'manual';
function show(place) {
  if (place.tab === 'People') loadPeople();
  if (place.tab !== tab) enter = 'fade';
  tab = place.tab; month = place.month || month; if (month !== editing) editing = ''; cameFrom = place.cameFrom || '';
  render(); scrollTo(0, place.y || 0);
}
/** `shortcut`: opened from a card on another screen, so it starts at the top and offers a way back. */
function go(to, shortcut = false) {
  if (to === tab) return show({ tab });
  places[tab] = scrollY;
  history.replaceState({ tab, month, cameFrom, y: scrollY }, '');
  const next = { tab: to, month, cameFrom: shortcut ? tab : '', y: shortcut ? 0 : places[to] };
  history.pushState(next, '');
  show(next);
}
addEventListener('popstate', e => {
  if (!store.loggedIn() || location.hash) return;
  if (dialog.open) dialog.close();
  places[tab] = scrollY;
  show(e.state || { tab: 'Home' });
});
const shortMonthYear = m => new Date(m + '-01T00:00').toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
/** Says which month this is when it isn't the current one, and whether it can be changed. */
function pastBar() {
  const now = monthOf(today()), edit = on => () => { editing = on ? month : ''; render(); root.querySelector('.past .main')?.focus(); };
  const back = h('button', { onclick: () => showMonth(now) }, `Back to ${shortMonthYear(now)}`);
  return viewOnly()
    ? h('section', { class: 'past', 'aria-label': 'Earlier month' }, h('p', {}, h('strong', {}, `You’re viewing ${monthName(month)}`), h('small', {}, 'View only, so nothing changes by mistake.')),
      h('div', { class: 'buttons' }, h('button', { class: 'main', onclick: edit(true) }, `Edit ${shortMonthYear(month)}`), back))
    : h('section', { class: 'past editing', 'aria-label': 'Earlier month' }, h('p', {}, h('strong', {}, `You’re editing ${monthName(month)}`), h('small', {}, `The current month is ${monthName(now)}.`)),
      h('div', { class: 'buttons' }, h('button', { class: 'main', onclick: edit(false) }, 'Done editing'), back));
}
function render() {
  document.body.classList.toggle('in', store.loggedIn() && !store.status.loggedOut);
  if (!store.loggedIn() || store.status.loggedOut) {
    if (store.loggedIn()) return root.replaceChildren(h('p', { class: 'notice' }, store.status.text), loginScreen(screen));
    if (loadError) return root.replaceChildren(h('main', { class: 'login' }, h('p', { role: 'alert' }, loadError), h('button', { onclick: boot }, 'Try again')));
    if (ready !== null) root.replaceChildren(loginScreen(ready ? screen : 'setup'));
    return;
  }
  // Keep a half-typed amount and its category when the page is redrawn.
  const typed = root.querySelector('.quick')?.elements, keep = typed && [typed.cents.value, typed.category.value, document.activeElement === typed.cents];
  const move = n => () => showMonth(addMonths(month, n));
  const asking = store.waiting();
  if (!tabs().includes(tab)) tab = 'Home';
  root.replaceChildren(...[
    tab === 'People' ? h('header', { class: 'row month' }, h('h1', {}, 'People')) : h('header', { class: 'row month' }, h('h1', {}, h('button', { class: 'pick', 'aria-label': `${monthName(month)}. Choose another month`, onclick: monthPicker }, monthName(month), icon('chevron-right'))), h('div', {}, h('button', { class: 'round', 'aria-label': 'Previous month', onclick: move(-1) }, icon('chevron-left')), h('button', { class: 'round', 'aria-label': 'Next month', disabled: month >= monthOf(today()), onclick: move(1) }, icon('chevron-right')))),
    store.status.text && h('p', { class: 'muted month', role: 'status' }, store.status.text),
    cameFrom && h('button', { class: 'back', onclick: () => history.back() }, icon('chevron-left'), `Back to ${cameFrom}`),
    isPast() && pastBar(),
    h('main', { class: `${tab === 'Home' ? 'two' : 'one'} ${enter}` }, [tab === 'Home' && asking > 0 && h('section', { class: 'notice ask' }, h('div', { class: 'row' }, h('strong', {}, `${asking === 1 ? '1 person wants' : `${asking} people want`} to join`), h('button', { class: 'main', onclick: () => go('People', true) }, 'Review'))), ...TABS[tab](store.records())].filter(Boolean)),
    h('nav', { 'aria-label': 'Sections' }, h('img', { class: 'brand', src: '/icon.svg', alt: 'Budget planner' }), tabs().map(t => h('button', { 'aria-current': t === tab ? 'page' : null, onclick: () => go(t) }, icon(TAB_ICONS[t]), t, t === 'People' && asking > 0 && h('span', { class: 'badge', 'aria-label': `${asking} waiting` }, String(asking)))))].filter(Boolean));
  enter = '';
  const next = root.querySelector('.quick')?.elements;
  if (keep && next) { next.cents.value = keep[0]; next.category.value = keep[1]; if (keep[2]) next.cents.focus(); }
}

async function boot() {
  await store.ready;
  loadError = '';
  render();
  if (store.loggedIn()) return store.sync();
  const known = ready;
  try { ready = (await store.serverStatus()).ready; } catch { loadError = 'The planner could not be reached. Check your connection.'; }
  // Leave a login form alone once it shows: someone may be typing in it.
  if (loadError || ready !== known || !root.querySelector('.login')) render();
}
// Logged out from another tab: this one has yet to ask the server what to show.
store.onChange(() => !store.loggedIn() && ready === null && !loadError ? boot() : render());
addEventListener('online', () => store.sync());
document.addEventListener('visibilitychange', () => { if (!document.hidden) { store.sync(); if (tab === 'People') loadPeople(); } });
boot().then(readLink);
navigator.serviceWorker?.register('/sw.js').catch(e => console.error(e));
