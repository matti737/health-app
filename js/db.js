// IndexedDB storage. Everything lives on the phone; nothing is sent anywhere.
//
// Stores:
//   kv          { key, value }  settings, apiKey (apiKey is never exported)
//   food        food log entries      { id, date, meal, name, items[], factor, created }
//   favourites  saved meals           { id, name, items[] }
//   weight      one weigh-in per day  { date, kg }
//   exercise    exercise log entries  { id, date, ... }
//   physio      physio exercise cards { id, ... }

const DB_NAME = 'centralized-health';
const DB_VERSION = 1;
export const DATA_STORES = ['food', 'favourites', 'weight', 'exercise', 'physio'];

let dbp = null;
function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv', { keyPath: 'key' });
      for (const s of ['food', 'exercise']) {
        if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }).createIndex('date', 'date');
      }
      if (!d.objectStoreNames.contains('favourites')) d.createObjectStore('favourites', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('weight')) d.createObjectStore('weight', { keyPath: 'date' });
      if (!d.objectStoreNames.contains('physio')) d.createObjectStore('physio', { keyPath: 'id' });
    };
    req.onsuccess = () => {
      const d = req.result;
      // A newer version of the app (another tab, or the installed app after an update) needs to change the
      // database layout: let go of our connection so its upgrade isn't stuck; we reopen on the next access.
      d.onversionchange = () => { d.close(); dbp = null; };
      resolve(d);
    };
    req.onerror = () => { dbp = null; reject(req.error); };
    // An older copy still holds the database open. The upgrade carries on by itself once it lets go
    // (see onversionchange above), so this is only logged, not treated as an error.
    req.onblocked = () => console.warn('Database upgrade waiting for another open copy of the app to close.');
  });
  return dbp;
}

const done = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
const txDone = tx => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); });

async function store(name, mode = 'readonly') {
  return (await open()).transaction(name, mode).objectStore(name);
}

export async function get(name, key) { return done((await store(name)).get(key)); }
export async function getAll(name) { return done((await store(name)).getAll()); }
export async function byDate(name, date) { return done((await store(name)).index('date').getAll(date)); }
export async function put(name, value) { await done((await store(name, 'readwrite')).put(value)); return value; }
export async function del(name, key) { return done((await store(name, 'readwrite')).delete(key)); }

// ---- key/value helpers ----
export const SETTINGS_DEFAULTS = {
  // Profile for the calculated calorie target (see target.js). Weight comes from the weight store.
  profile: { sex: null, birthDate: null, heightCm: null, activity: null, goal: null, pace: 0.5 },
  eatBack: 1,          // share of exercise kcal added to the budget (0..1)
  model: 'claude-haiku-5-5'
};
export async function getSettings() {
  const r = await get('kv', 'settings');
  const v = r?.value || {};
  return { ...SETTINGS_DEFAULTS, ...v, profile: { ...SETTINGS_DEFAULTS.profile, ...(v.profile || {}) } };
}
export async function latestWeight() {
  const all = await getAll('weight');
  return all.sort((a, b) => a.date.localeCompare(b.date)).at(-1) || null;
}
export async function saveSettings(patch) {
  const s = { ...(await getSettings()), ...patch };
  await put('kv', { key: 'settings', value: s });
  return s;
}
// AI spend per calendar month, as estimated from token counts: { '2026-12': { calls, cost } }. Not in backups.
export async function getAiSpend() { return (await get('kv', 'aiSpend'))?.value || {}; }
export async function addAiSpend(cost) {
  const all = await getAiSpend(), m = new Date().toLocaleDateString('sv-SE').slice(0, 7);
  const cur = all[m] || { calls: 0, cost: 0 };
  all[m] = { calls: cur.calls + 1, cost: cur.cost + (cost || 0) };
  await put('kv', { key: 'aiSpend', value: all });
  return all[m];
}
export async function getApiKey() { return (await get('kv', 'apiKey'))?.value || ''; }
export async function setApiKey(v) { return put('kv', { key: 'apiKey', value: v }); }

// ---- whole-database helpers (backup) ----
export async function dumpAll() {
  const out = { settings: await getSettings() };
  for (const s of DATA_STORES) out[s] = await getAll(s);
  return out;
}

// Replaces settings and all data stores in one transaction. The API key is left untouched.
export async function replaceAll(data) {
  const d = await open();
  const tx = d.transaction(['kv', ...DATA_STORES], 'readwrite');
  tx.objectStore('kv').put({ key: 'settings', value: { ...SETTINGS_DEFAULTS, ...(data.settings || {}) } });
  for (const s of DATA_STORES) {
    const os = tx.objectStore(s);
    os.clear();
    for (const row of data[s] || []) os.put(row);
  }
  return txDone(tx);
}
