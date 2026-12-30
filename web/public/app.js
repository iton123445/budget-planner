import * as store from './store.js';
import { summary, billsFor, leftoverPrompt, parseCents, live, today, monthOf, addMonths, lastDay, daysBetween } from './calc.js';

const root = document.getElementById('app'), dialog = document.getElementById('dialog');
const CATEGORIES = ['Food', 'Transport', 'Shopping', 'Health', 'Fun', 'Family', 'Other'];
let tab = 'Home', month = monthOf(today()), ready = null, loadError = '';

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

const settings = () => ({ currency: 'USD', savingsPlan: 0, goalName: '', goalCents: 0, ...live(store.records(), 'settings')[0]?.data });
const money = cents => new Intl.NumberFormat(undefined, { style: 'currency', currency: settings().currency, currencyDisplay: 'narrowSymbol' }).format(cents / 100);
const plainAmount = cents => cents ? (cents / 100).toFixed(2) : '';
const monthName = m => new Date(m + '-01T00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const dayName = d => new Date(d + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function dueText(d) {
  if (d.paidOn) return `Paid ${dayName(d.paidOn)}`;
  const n = daysBetween(today(), d.due);
  return n < 0 ? `Overdue by ${plural(-n, 'day')}` : n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : n <= 14 ? `Due in ${n} days` : `Due ${dayName(d.due)}`;
}
const dateFor = () => month === monthOf(today()) ? today() : `${month}-01`;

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
  const form = h('form', { onsubmit: e => {
    e.preventDefault();
    const problem = onSave(Object.fromEntries(new FormData(form)));
    if (problem) error.textContent = problem; else dialog.close();
  } }, h('h2', { id: 'dialog-title' }, title), fields, error,
  h('div', { class: 'buttons' }, h('button', { class: 'main' }, saveText),
    h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'),
    onDelete && h('button', { type: 'button', class: 'plain danger', onclick: () => { onDelete(); dialog.close(); } }, 'Delete')));
  dialog.replaceChildren(form);
  dialog.showModal();
}
const BAD_AMOUNT = 'Enter an amount above zero, like 1,500 or 99.50.';

function incomeForm(r) {
  const d = r?.data || { name: '', cents: 0, date: dateFor(), received: true };
  openForm(r ? 'Edit income' : 'Add income', [
    field('Name', 'name', { value: d.name, required: true, maxLength: 80, placeholder: 'Salary' }), amount('Amount', 'cents', d.cents),
    field('Date', 'date', { type: 'date', value: d.date, required: true }),
    field('I’ve received this money', 'received', { type: 'checkbox', checked: d.received })
  ], v => {
    const cents = parseCents(v.cents); if (!cents) return BAD_AMOUNT;
    store.put('income', { name: v.name.trim() || 'Income', cents, date: v.date, received: !!v.received }, r?.id);
  }, r && (() => store.remove(r)));
}
function billForm(r) {
  const d = r?.data || { name: '', cents: 0, due: dateFor(), monthly: true };
  openForm(r ? 'Edit bill' : 'Add bill', [
    field('Name', 'name', { value: d.name, required: true, maxLength: 80, placeholder: 'Internet' }), amount('Amount', 'cents', d.cents),
    field(r ? 'First due date' : 'Due date', 'due', { type: 'date', value: d.due, required: true }),
    field('Repeats every month', 'monthly', { type: 'checkbox', checked: d.monthly }),
    r && h('p', { class: 'muted' }, 'Deleting a bill stops it from now on. Payments you already made stay.')
  ], v => {
    const cents = parseCents(v.cents); if (!cents) return BAD_AMOUNT;
    store.put('bill', { name: v.name.trim() || 'Bill', cents, due: v.due, monthly: !!v.monthly }, r?.id);
  }, r && (() => store.remove(r)));
}
function expenseForm(r) {
  const d = r.data;
  openForm('Edit spending', [
    amount('Amount', 'cents', d.cents), field('Category', 'category', { value: d.category }, CATEGORIES),
    field('Note (optional)', 'note', { value: d.note, maxLength: 200 }), field('Date', 'date', { type: 'date', value: d.date, required: true })
  ], v => {
    const cents = parseCents(v.cents); if (!cents) return BAD_AMOUNT;
    store.put('expense', { cents, category: v.category, note: v.note.trim(), date: v.date }, r.id);
  }, () => store.remove(r));
}
function savingForm(sign) {
  const total = summary(store.records(), month).savingsTotal;
  openForm(sign > 0 ? 'Move to savings' : 'Take from savings', [amount('Amount', 'cents', 0),
    field('Date', 'date', { type: 'date', value: dateFor(), required: true })], v => {
    const cents = parseCents(v.cents); if (!cents) return BAD_AMOUNT;
    if (sign < 0 && cents > total) return `You have ${money(total)} in savings.`;
    store.put('saving', { cents: cents * sign, date: v.date, leftover: false });
  }, null, sign > 0 ? 'Move to savings' : 'Take out');
}
function planForm() {
  const s = settings();
  openForm('Savings plan', [amount('Save each month', 'plan', s.savingsPlan, false),
    field('Saving for', 'goalName', { value: s.goalName, maxLength: 80, placeholder: 'Emergency fund' }), amount('Goal amount', 'goal', s.goalCents, false)], v => {
    const read = t => t.trim() === '' || /^0+(\.0+)?$/.test(t.trim()) ? 0 : parseCents(t);
    const savingsPlan = read(v.plan), goalCents = read(v.goal);
    if (savingsPlan === null || goalCents === null) return BAD_AMOUNT;
    store.put('settings', { ...s, savingsPlan, goalCents, goalName: v.goalName.trim() }, 'settings');
  });
}
function togglePaid(d) {
  if (d.paidOn) {
    const p = store.records().find(r => r.id === d.paymentId);
    if (p) store.remove(p);
  } else {
    store.put('payment', { billId: d.billId, name: d.name, cents: d.cents, month: d.month, paidOn: today() }, `${d.billId}:${d.month}`);
  }
}

/* ---------- screens ---------- */
function item(title, sub, right, onEdit, warn) {
  return h('li', { class: 'row' },
    h('div', { class: 'what' }, onEdit ? h('button', { onclick: onEdit, 'aria-label': `Edit ${title}` }, title) : h('strong', {}, title),
      sub && h('small', { class: warn ? 'warn' : '' }, sub)),
    h('div', { class: 'end' }, right));
}
const amountText = t => h('span', { class: 'num' }, t);
function card(title, items, empty, action) {
  return h('section', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, title), action),
    items.length ? h('ul', { class: 'list' }, items) : h('p', { class: 'muted' }, empty));
}
function billItem(d) {
  const bill = store.records().find(r => r.id === d.billId && !r.deleted);
  return item(d.name, dueText(d), [amountText(money(d.cents)),
    h('button', { onclick: () => togglePaid(d), 'aria-label': `${d.paidOn ? 'Undo payment for' : 'Mark as paid:'} ${d.name}` }, d.paidOn ? 'Undo' : 'Paid')],
  bill && (() => billForm(bill)), !d.paidOn && d.due < today());
}

function Home(all) {
  const s = summary(all, month), current = month === monthOf(today());
  const prompt = current && leftoverPrompt(all, today());
  const coming = billsFor(all, month).filter(d => !d.paidOn);
  const lines = [['Carried over', s.carried], ['Income received', s.received], ['Bills', 0 - s.bills], ['Savings', 0 - s.saved - s.reserve], ['Spent', 0 - s.spent]]
    .filter(([name, v]) => v || name !== 'Carried over');
  const choose = choice => {
    if (choice === 'save') store.put('saving', { cents: prompt.cents, date: lastDay(prompt.month), leftover: true });
    store.put('rollover', { choice }, `rollover:${prompt.month}`);
  };
  const quick = h('form', { class: 'quick', onsubmit: e => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(quick)), cents = parseCents(v.cents), box = quick.elements.cents;
    if (!cents) { box.setCustomValidity(BAD_AMOUNT); box.reportValidity(); return; }
    quick.reset();
    store.put('expense', { cents, category: v.category, note: '', date: dateFor() });
  } }, amount('Amount', 'cents', 0), field('Category', 'category', { value: 'Food' }, CATEGORIES), h('button', { class: 'main' }, 'Add'));
  quick.elements.cents.addEventListener('input', e => e.target.setCustomValidity(''));

  return [
    prompt && h('section', { class: 'notice' },
      h('p', {}, h('strong', {}, `You have ${money(prompt.cents)} left from ${monthName(prompt.month)}.`), ' What should happen to it?'),
      h('div', { class: 'buttons' }, h('button', { class: 'main', onclick: () => choose('save') }, 'Move to savings'),
        h('button', { onclick: () => choose('carry') }, 'Carry it over'))),
    h('section', { class: 'card free' }, h('h2', {}, s.free < 0 ? 'Short by' : 'Free to spend'),
      h('p', { class: `big num ${s.free < 0 ? 'warn' : ''}` }, money(Math.abs(s.free))),
      s.free < 0 && h('p', { class: 'muted' }, 'Your bills, savings and spending add up to more than you’ve received.'),
      h('table', { class: 'ledger' }, h('tbody', {}, lines.map(([name, v]) => h('tr', {}, h('td', {}, name), h('td', { class: 'num' }, money(v)))))),
      s.expected > 0 && h('p', { class: 'muted' }, `${money(s.expected)} more is expected this month. It isn’t counted yet.`)),
    h('section', { class: 'card' }, h('h2', {}, 'Log spending'), quick),
    card('Bills to pay', coming.map(billItem), 'Nothing left to pay this month.', h('button', { class: 'plain', onclick: () => billForm() }, 'Add bill'))
  ];
}
function Bills(all) {
  const list = billsFor(all, month), s = summary(all, month);
  return [card('Bills', list.map(billItem), 'No bills this month. Add rent, internet or anything with a due date.', h('button', { class: 'main', onclick: () => billForm() }, 'Add bill')),
    list.length > 0 && h('p', { class: 'muted' }, `${money(s.unpaid)} still to pay out of ${money(s.bills)}.`)];
}
function Money(all) {
  const of = type => live(all, type).filter(r => monthOf(r.data.date) === month).sort((a, b) => b.data.date.localeCompare(a.data.date));
  const spent = of('expense');
  const totals = CATEGORIES.map(c => [c, spent.reduce((t, r) => t + (r.data.category === c ? r.data.cents : 0), 0)]).filter(c => c[1]).sort((a, b) => b[1] - a[1]);
  return [
    card('Income', of('income').map(r => item(r.data.name, `${r.data.received ? 'Received' : 'Expected'} ${dayName(r.data.date)}`,
      [amountText(money(r.data.cents)), !r.data.received && h('button', { onclick: () => store.put('income', { ...r.data, received: true }, r.id) }, 'Received')], () => incomeForm(r))),
    'No income this month yet.', h('button', { class: 'main', onclick: () => incomeForm() }, 'Add income')),
    totals.length > 0 && card('Spending by category', totals.map(([c, v]) => item(c, '', amountText(money(v))))),
    card('Spending', spent.map(r => item(r.data.note || r.data.category, `${r.data.note ? r.data.category + ', ' : ''}${dayName(r.data.date)}`, amountText(money(r.data.cents)), () => expenseForm(r))),
      'No spending this month. Log it from Home.')
  ];
}
function Savings(all) {
  const s = settings(), total = summary(all, month).savingsTotal;
  const list = live(all, 'saving').sort((a, b) => b.data.date.localeCompare(a.data.date));
  return [
    h('section', { class: 'card stack' }, h('div', { class: 'row' }, h('h2', {}, 'Saved so far'), h('button', { class: 'plain', onclick: planForm }, 'Edit plan')),
      h('p', { class: 'big num' }, money(total)),
      s.goalCents > 0 && h('progress', { max: s.goalCents, value: Math.max(0, Math.min(total, s.goalCents)), 'aria-label': 'Savings goal' }),
      h('p', { class: 'muted' }, s.goalCents > 0 ? `${Math.max(0, Math.floor(total / s.goalCents * 100))}% of ${money(s.goalCents)}${s.goalName ? ` for ${s.goalName}` : ''}.` : 'Set a goal to see your progress.',
        s.savingsPlan > 0 ? ` You plan to save ${money(s.savingsPlan)} each month.` : ''),
      h('div', { class: 'buttons' }, h('button', { class: 'main', onclick: () => savingForm(1) }, 'Move to savings'), h('button', { onclick: () => savingForm(-1), disabled: total <= 0 }, 'Take from savings'))),
    card('History', list.map(r => item(r.data.cents < 0 ? 'Taken out' : r.data.leftover ? 'Month’s leftover' : 'Saved', `${dayName(r.data.date)}`,
      [amountText(money(r.data.cents)), h('button', { class: 'plain danger', 'aria-label': `Delete entry of ${money(r.data.cents)}`, onclick: () => { if (confirm('Delete this savings entry?')) store.remove(r); } }, 'Delete')])), 'Nothing saved yet.')
  ];
}
const currencyNames = new Intl.DisplayNames(undefined, { type: 'currency' });
const currencies = () => Intl.supportedValuesOf('currency');
function Settings() {
  const s = settings();
  return [h('section', { class: 'card stack' }, h('h2', {}, 'Settings'),
    field('Currency', 'currency', { value: s.currency, onchange: e => store.put('settings', { ...s, currency: e.target.value }, 'settings') }, currencies()),
    h('p', { class: 'muted' }, 'This planner only tracks money. It never connects to your bank.'),
    h('div', {}, h('button', { onclick: () => {
      const n = store.pendingCount();
      if (n && !confirm(`${plural(n, 'entry').replace('entrys', 'entries')} not synced yet will be lost. Log out anyway?`)) return;
      tab = 'Home'; store.logout().then(boot);
    } }, 'Log out')))];
}

function loginScreen(isSetup) {
  const error = h('p', { class: 'warn', role: 'alert' }), button = h('button', { class: 'main' }, isSetup ? 'Create my planner' : 'Log in');
  const form = h('form', { onsubmit: async e => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    if (isSetup && v.password !== v.repeat) { error.textContent = 'The two passwords don’t match.'; return; }
    button.disabled = true; error.textContent = '';
    try {
      if (isSetup) await store.setup(v.code, v.password, { currency: v.currency, savingsPlan: 0, goalName: '', goalCents: 0 });
      else await store.login(v.password);
      ready = true; render();
    } catch (err) { error.textContent = err instanceof TypeError ? 'You seem to be offline. Try again when you’re connected.' : err.message; button.disabled = false; }
  } },
  isSetup && field('Setup code', 'code', { required: true, autocomplete: 'off' }),
  isSetup && field('Currency', 'currency', { required: true, value: 'USD' }, currencies()),
  field(isSetup ? 'Choose a password (12 characters or more)' : 'Password', 'password', { type: 'password', required: true, minLength: isSetup ? 12 : 1, autocomplete: isSetup ? 'new-password' : 'current-password' }),
  isSetup && field('Repeat the password', 'repeat', { type: 'password', required: true, autocomplete: 'new-password' }), error, button);
  return h('main', { class: 'login' }, h('h1', {}, isSetup ? 'Set up your budget planner' : 'Budget planner'),
    isSetup && h('p', { class: 'muted' }, 'Keep this password somewhere safe. You’ll use it here and in the phone app.'), form);
}

const TABS = { Home, Bills, Money, Savings, Settings };
function render() {
  if (!store.loggedIn() || store.status.loggedOut) {
    if (store.loggedIn()) return root.replaceChildren(h('p', { class: 'notice' }, store.status.text), loginScreen(false));
    if (loadError) return root.replaceChildren(h('main', { class: 'login' }, h('p', { role: 'alert' }, loadError), h('button', { onclick: boot }, 'Try again')));
    if (ready !== null) root.replaceChildren(loginScreen(!ready));
    return;
  }
  // Keep a half-typed amount when a sync redraws the page.
  const typed = root.querySelector('.quick')?.elements, keep = typed && document.activeElement === typed.cents ? [typed.cents.value, typed.category.value] : null;
  const move = n => () => { month = addMonths(month, n); render(); };
  root.replaceChildren(
    h('header', { class: 'row month' }, h('button', { 'aria-label': 'Previous month', onclick: move(-1) }, '‹'), h('h1', {}, monthName(month)), h('button', { 'aria-label': 'Next month', onclick: move(1) }, '›')),
    h('main', { class: 'stack' }, store.status.text && h('p', { class: 'muted', role: 'status' }, store.status.text), TABS[tab](store.records()).filter(Boolean)),
    h('nav', { 'aria-label': 'Sections' }, Object.keys(TABS).map(t => h('button', { 'aria-current': t === tab ? 'page' : null, onclick: () => { tab = t; render(); scrollTo(0, 0); } }, t))));
  const next = root.querySelector('.quick')?.elements;
  if (keep?.[0] && next) { next.cents.value = keep[0]; next.category.value = keep[1]; next.cents.focus(); }
}

async function boot() {
  loadError = '';
  render();
  if (store.loggedIn()) return store.sync();
  try { ready = (await store.serverStatus()).ready; } catch { loadError = 'The planner could not be reached. Check your connection.'; }
  render();
}
store.onChange(render);
addEventListener('online', () => store.sync());
document.addEventListener('visibilitychange', () => { if (!document.hidden) store.sync(); });
boot();
