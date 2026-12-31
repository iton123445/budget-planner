import { toRestore } from './backup.js';

// Entries live in IndexedDB, one row each, so saving stays quick and years of them fit.
const empty = () => ({ token: null, user: null, cursor: 0, records: {}, pending: [] });
let state = empty(), db = null, list = null, running = null, unsaved = false;
const listeners = new Set(), tabs = new BroadcastChannel('budget-planner');
export const status = { text: '', loggedOut: false };
const NOT_SAVED = 'This browser couldn’t save your last entry. Free up some space, and stay online so it reaches your account.';

const done = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
async function load() {
  if (!db) return;
  const tx = db.transaction(['records', 'pending', 'meta']);
  const [records, pending, meta] = await Promise.all([done(tx.objectStore('records').getAll()), done(tx.objectStore('pending').getAllKeys()), done(tx.objectStore('meta').get('login'))]);
  state = { ...empty(), ...meta, records: Object.fromEntries(records.map(r => [r.id, r])), pending };
  list = null;
}
/** Resolves once saved entries are loaded. */
export const ready = (async () => {
  try {
    const request = indexedDB.open('budget-planner', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('records', { keyPath: 'id' }); request.result.createObjectStore('pending'); request.result.createObjectStore('meta'); };
    db = await done(request);
    await load();
  } catch (e) { console.error(e); status.text = 'This browser can’t keep entries on this device. They’re still saved to your account while you’re online.'; }
})();

/** Saves the given rows and the login in one step. */
async function save(ids = [], sent = [], newLogin = false) {
  list = null;
  if (!db) return;
  try {
    const tx = db.transaction(['records', 'pending', 'meta'], 'readwrite');
    const saved = await done(tx.objectStore('meta').get('login'));
    if (!newLogin && (saved?.token ?? null) !== state.token) {
      // Another tab logged out or in meanwhile. Follow it instead of bringing the old login back.
      if (saved?.token && saved.user?.id === state.user?.id) state.token = saved.token;
      else { await follow(); return; }
    }
    for (const id of ids) tx.objectStore('records').put(state.records[id]);
    for (const id of ids) if (state.pending.includes(id)) tx.objectStore('pending').put(1, id);
    for (const id of sent) tx.objectStore('pending').delete(id);
    tx.objectStore('meta').put({ token: state.token, user: state.user, cursor: state.cursor }, 'login');
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
    unsaved = false;
    tabs.postMessage('changed');
  } catch (e) { console.error(e); unsaved = true; status.text = NOT_SAVED; changed(); }
}
function changed() { listeners.forEach(f => f()); }
async function follow() {
  const token = state.token;
  await load();
  if (state.token !== token) { status.text = ''; status.loggedOut = false; }
  changed();
}
tabs.onmessage = follow;
export const onChange = f => listeners.add(f);
export const records = () => list ||= Object.values(state.records);
/** { id, name, owner } of whoever is logged in; null until the first sync. */
export const user = () => state.user;
/** How many people wait for the owner's approval. */
let asking = 0;
export const waiting = () => state.user?.owner ? asking : 0;
export const loggedIn = () => !!state.token;
export const pendingCount = () => state.pending.length;

function putAll(entries) {
  const waiting = new Set(state.pending);
  for (const { type, data, id, deleted } of entries) {
    state.records[id] = { id, type, updatedAt: Math.max(Date.now(), (state.records[id]?.updatedAt || 0) + 1), deleted, data };
    waiting.add(id);
  }
  state.pending = [...waiting];
  save(entries.map(e => e.id)); changed(); sync();
}
export const put = (type, data, id = crypto.randomUUID(), deleted = false) => putAll([{ type, data, id, deleted }]);
export const remove = r => put(r.type, r.data, r.id, true);
export function restore(saved) {
  const back = toRestore(records(), saved);
  if (back.length) putAll(back);
  return back.length;
}

/** Erases every entry here and in the account. Empty deleted ones stay behind so other devices delete theirs too. False when the account is still to follow. */
export async function clear(settings) {
  await sync();
  putAll([...records().filter(r => r.type !== 'settings' && !(r.deleted && !Object.keys(r.data).length)).map(r => ({ type: r.type, id: r.id, data: {}, deleted: true })),
    { type: 'settings', id: 'settings', data: settings, deleted: false }]);
  await sync();
  return !state.pending.length;
}

async function post(path, body) {
  const res = await fetch('/api/' + path, { method: 'POST', headers: { authorization: `Bearer ${state.token || ''}` }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || 'Something went wrong. Try again.'), { status: res.status });
  return out;
}

export function sync() {
  if (!state.token) return Promise.resolve();
  running ||= run().finally(() => { running = null; if (state.token && state.pending.length && !status.text) sync(); });
  return running;
}
async function run() {
  const before = status.text, token = state.token;
  let news = false;
  try {
    do {
      const sent = state.pending.slice(0, 500).map(id => state.records[id]);
      const out = await post('sync', { since: state.cursor, changes: sent });
      // Someone logged out or switched account meanwhile: this answer isn't for them.
      if (state.token !== token) return;
      if (JSON.stringify(out.user) !== JSON.stringify(state.user)) { state.user = out.user; news = true; }
      if ((out.waiting ?? 0) !== asking) { asking = out.waiting ?? 0; news = true; }
      // An entry edited again while it was being sent stays pending.
      const ok = new Set(sent.filter(r => state.records[r.id] === r || state.records[r.id]?.updatedAt === r.updatedAt).map(r => r.id));
      state.pending = state.pending.filter(id => !ok.has(id));
      for (const r of out.changes) {
        if (state.pending.includes(r.id)) continue;
        const old = state.records[r.id];
        news ||= !old || old.deleted !== r.deleted || JSON.stringify(old.data) !== JSON.stringify(r.data);
        state.records[r.id] = r;
      }
      state.cursor = out.cursor;
      await save(out.changes.filter(r => state.records[r.id] === r).map(r => r.id), [...ok]);
    } while (state.pending.length);
    status.text = ''; status.loggedOut = false;
  } catch (e) {
    if (state.token !== token) return;
    status.loggedOut = e.status === 401;
    status.text = e.status === 401 ? 'Please log in again to sync. Your entries are safe on this device.'
      : e.status ? e.message : unsaved ? NOT_SAVED : 'You’re offline. Entries are saved here and will sync later.';
  }
  // Redrawing only for real news keeps animations and focus intact.
  if (news || status.text !== before) changed();
}

async function stretch(password, salt) {
  const bytes = new Uint8Array(salt.match(/../g).map(h => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes, iterations: 600000 }, key, 256);
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export async function serverStatus() {
  const res = await fetch('/api/status');
  if (!res.ok) throw new Error('The planner could not be reached. Try again.');
  return res.json();
}
const saltFor = async name => (await post('salt', { name })).salt;
export async function login(name, password) {
  await start(await post('login', { name, key: await stretch(password, await saltFor(name)) }));
}
const newSalt = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
export async function changePassword(old, next) {
  const salt = state.user ? await saltFor(state.user.name) : (await serverStatus()).salt, fresh = newSalt();
  const [key, newKey] = await Promise.all([stretch(old, salt), stretch(next, fresh)]);
  await post('password', { key, newKey, salt: fresh });
}
export async function reset(code, password) {
  const salt = newSalt();
  await start(await post('reset', { code: code.trim(), salt, key: await stretch(password, salt) }));
}
export async function setup(code, name, password, settings) {
  if (state.pending.length) throw new Error(LEFT_BEHIND);
  const salt = newSalt();
  await start(await post('setup', { code: code.trim(), name, salt, key: await stretch(password, salt) }));
  put('settings', settings, 'settings');
}
/** Asks for an account. It can't be used until the owner approves it. */
export async function join(about, name, password, currency) {
  const salt = newSalt();
  await post('join', { about, name, currency, salt, key: await stretch(password, salt) });
}
export async function rename(name) {
  state.user = (await post('rename', { name })).user;
  await save(); changed();
}
// Only the owner can use these.
export const people = () => post('people', {});
export const setAccess = (id, status) => post('access', { id, status });
export const resetLink = id => post('reset-link', { id });
export const declineAll = () => post('decline-all', {});
export const removePerson = id => post('remove', { id });

const LEFT_BEHIND = 'This device has entries from another account that haven’t synced. Log in to that account first, or remove them below.';
async function start({ token, user }) {
  // Before accounts existed, everything here belonged to the owner.
  const sameUser = state.user ? state.user.id === user.id : user.owner;
  if (!sameUser && records().length) {
    if (state.pending.length) throw new Error(LEFT_BEHIND);
    await wipe();
  }
  state.token = token; state.user = user; status.text = ''; status.loggedOut = false;
  await save([], [], true); await running; await sync(); changed();
  // Asks the browser not to clear the entries when space runs low.
  navigator.storage?.persist?.().catch(() => {});
}
export async function logout() {
  await post('logout', {}).catch(() => {});
  await wipe();
  changed();
}
async function wipe() {
  state = empty(); list = null; status.text = ''; status.loggedOut = false;
  if (db) {
    const tx = db.transaction(['records', 'pending', 'meta'], 'readwrite');
    for (const name of tx.objectStoreNames) tx.objectStore(name).clear();
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
    tabs.postMessage('changed');
  }
}
