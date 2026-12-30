const KEY = 'budget-planner';
const empty = () => ({ token: null, cursor: 0, records: {}, pending: [] });
let state = load();
let running = null;
const listeners = new Set();
export const status = { text: '', loggedOut: false };

function load() {
  try { return { ...empty(), ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return empty(); }
}
function save() { localStorage.setItem(KEY, JSON.stringify(state)); }
function changed() { listeners.forEach(f => f()); }
export const onChange = f => listeners.add(f);
export const records = () => Object.values(state.records);
export const loggedIn = () => !!state.token;
export const pendingCount = () => state.pending.length;

// Another tab changed the data.
addEventListener('storage', e => { if (e.key === KEY) { state = load(); changed(); } });

export function put(type, data, id = crypto.randomUUID(), deleted = false) {
  const old = state.records[id];
  state.records[id] = { id, type, updatedAt: Math.max(Date.now(), (old?.updatedAt || 0) + 1), deleted, data };
  if (!state.pending.includes(id)) state.pending.push(id);
  save(); changed(); sync();
}
export const remove = r => put(r.type, r.data, r.id, true);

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
  const before = status.text;
  let news = false;
  try {
    do {
      const sent = state.pending.slice(0, 500).map(id => state.records[id]);
      const out = await post('sync', { since: state.cursor, changes: sent });
      // An entry edited again while it was being sent stays pending.
      const done = new Set(sent.filter(r => state.records[r.id] === r || state.records[r.id]?.updatedAt === r.updatedAt).map(r => r.id));
      state.pending = state.pending.filter(id => !done.has(id));
      for (const r of out.changes) {
        if (state.pending.includes(r.id)) continue;
        const old = state.records[r.id];
        news ||= !old || old.deleted !== r.deleted || JSON.stringify(old.data) !== JSON.stringify(r.data);
        state.records[r.id] = r;
      }
      state.cursor = out.cursor;
      save();
    } while (state.pending.length);
    status.text = ''; status.loggedOut = false;
  } catch (e) {
    status.loggedOut = e.status === 401;
    status.text = e.status === 401 ? 'Please log in again to sync. Your entries are safe on this device.'
      : e.status ? e.message : 'You’re offline. Entries are saved here and will sync later.';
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
export async function login(password) {
  const { salt } = await serverStatus();
  await start((await post('login', { key: await stretch(password, salt) })).token);
}
export async function setup(code, password, settings) {
  const salt = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
  const { token } = await post('setup', { code: code.trim(), salt, key: await stretch(password, salt) });
  await start(token);
  put('settings', settings, 'settings');
}
async function start(token) {
  state.token = token; status.text = ''; status.loggedOut = false;
  save(); await sync(); changed();
}
export async function logout() {
  await post('logout', {}).catch(() => {});
  state = empty(); status.text = ''; status.loggedOut = false;
  localStorage.removeItem(KEY); changed();
}
