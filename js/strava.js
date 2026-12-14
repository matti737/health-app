// Strava: reads the user's activities straight from Strava's API into the Exercise log. No server in between.
// The user makes their own (free, personal) Strava API application and enters its Client ID and Client Secret in
// Settings. Those and the tokens are stored only on this phone (kv 'strava'), like the Claude key: never in the code,
// the repo or backups (backups only contain settings and the data stores).
//
// Sign-in: Strava's OAuth page -> back to this app with ?code=... -> exchanged for tokens here. Strava wants the
// Client Secret for that exchange, which is why the user's own application is needed.
// Sync: activities since a little before the last synced one; each Strava activity is added once (remembered by id,
// so an entry the user deleted doesn't come back). Calories: Strava's own number when it has one, otherwise the
// app's usual estimate (MET x weight x time).
import * as db from './db.js';
import { ymd, r0 } from './util.js';
import { ACTIVITIES, metAtSpeed } from './exercise.js';

const KV = 'strava';
const API = 'https://www.strava.com/api/v3';
const TOKEN = 'https://www.strava.com/oauth/token';
const SCOPE = 'activity:read_all';
const FIRST_DAYS = 14;        // the first sync looks this far back
const OVERLAP = 3 * 86400;    // later syncs start this long before the newest synced activity (late uploads)
const KEEP_IDS = 1000;

export const redirectUri = () => location.origin + location.pathname;
export async function getStrava() { return (await db.get('kv', KV))?.value || null; }
async function saveStrava(patch) {
  const v = { ...(await getStrava() || {}), ...patch };
  await db.put('kv', { key: KV, value: v });
  return v;
}
export const isConnected = s => !!(s?.refreshToken && s?.clientId && s?.clientSecret);

// ---------- connecting ----------
export async function connect(clientId, clientSecret) {
  clientId = String(clientId).trim(); clientSecret = String(clientSecret).trim();
  if (!/^\d+$/.test(clientId)) throw new Error('The Client ID is a number, e.g. 123456.');
  if (!/^[0-9a-f]{20,}$/i.test(clientSecret)) throw new Error('The Client Secret is a long code of letters and digits.');
  const state = crypto.getRandomValues(new Uint32Array(2)).join('-');
  await saveStrava({ clientId, clientSecret, state });
  // On a phone the "mobile" page hands over to the Strava app when it's installed.
  const page = /Android|iPhone|iPad/i.test(navigator.userAgent) ? 'oauth/mobile/authorize' : 'oauth/authorize';
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri(), response_type: 'code', approval_prompt: 'auto', scope: SCOPE, state });
  location.href = `https://www.strava.com/${page}?${q}`;
}

// Called at start-up. Returns null when the address isn't a Strava redirect; otherwise a message for the user.
export async function finishConnect() {
  const q = new URLSearchParams(location.search);
  if (!q.has('state') || !(q.has('code') || q.has('error'))) return null;
  history.replaceState(null, '', redirectUri() + '#settings'); // don't leave the code in the address or history
  const s = await getStrava();
  if (!s || q.get('state') !== s.state) return 'That Strava sign-in did not come from this app. Try Connect again.';
  if (q.get('error')) return 'Strava was not connected (access was not given).';
  if (!(q.get('scope') || '').includes('activity:read')) return 'Strava was connected without access to your activities. Connect again and leave "activities" ticked.';
  try {
    const t = await tokenRequest(s, { grant_type: 'authorization_code', code: q.get('code') });
    await saveStrava({ ...tokens(t), state: null, athlete: [t.athlete?.firstname, t.athlete?.lastname].filter(Boolean).join(' '), imported: [], lastStart: null });
    return 'Strava connected ✓';
  } catch (e) { return 'Strava could not be connected: ' + e.message; }
}

async function tokenRequest(s, extra) {
  let res;
  try {
    res = await fetch(TOKEN, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: s.clientId, client_secret: s.clientSecret, ...extra }) });
  } catch { throw new Error('No connection to Strava.'); }
  if (!res.ok) throw new Error(await stravaError(res));
  return res.json();
}
const tokens = t => ({ accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: t.expires_at });

async function stravaError(res) {
  let j = null; try { j = await res.json(); } catch { /* not JSON */ }
  const field = j?.errors?.[0]?.field, code = j?.errors?.[0]?.code;
  if (res.status === 401 || field === 'refresh_token') return 'Strava no longer accepts this connection. Disconnect and connect again.';
  if (field === 'client_id' || field === 'client_secret' || code === 'invalid') return 'Strava did not accept the Client ID or Secret. Check both on strava.com/settings/api.';
  if (res.status === 429) return 'Strava is busy (rate limit). Try again in 15 minutes.';
  return `Strava error ${res.status}${j?.message ? ': ' + j.message : ''}`;
}

// A valid access token, refreshed when it has (almost) expired. Strava tokens last 6 hours.
async function accessToken() {
  let s = await getStrava();
  if (!isConnected(s)) throw new Error('Strava is not connected. Connect it in Settings.');
  if (!s.accessToken || s.expiresAt - 60 < Date.now() / 1000) {
    const t = await tokenRequest(s, { grant_type: 'refresh_token', refresh_token: s.refreshToken });
    s = await saveStrava(tokens(t));
  }
  return s.accessToken;
}
async function get(path, token) {
  let res;
  try { res = await fetch(API + path, { headers: { authorization: 'Bearer ' + token } }); }
  catch { throw new Error('No connection to Strava.'); }
  if (!res.ok) throw new Error(await stravaError(res));
  return res.json();
}

export async function disconnect() {
  const s = await getStrava();
  if (s?.accessToken) {
    // Also withdraws the app's access on Strava's side; if that fails, the local data is removed anyway.
    try { await fetch('https://www.strava.com/oauth/deauthorize', { method: 'POST', headers: { authorization: 'Bearer ' + await accessToken() } }); } catch { /* offline */ }
  }
  await db.del('kv', KV);
}

// ---------- syncing ----------
// Strava sport type -> the app's activity. Anything else comes in as "Other" with Strava's name.
const TYPES = {
  Run: 'run', TrailRun: 'run', VirtualRun: 'run',
  Walk: 'walk', Hike: 'hike',
  Ride: 'cycle', MountainBikeRide: 'cycle', GravelRide: 'cycle', EBikeRide: 'cycle', EMountainBikeRide: 'cycle', Velomobile: 'cycle',
  VirtualRide: 'bike',
  Swim: 'swim',
  WeightTraining: 'strength', Crossfit: 'strength', HighIntensityIntervalTraining: 'strength',
  Yoga: 'yoga', Pilates: 'yoga',
  Rowing: 'row', VirtualRow: 'row',
  Elliptical: 'cross', StairStepper: 'cross',
  Tennis: 'racket', Padel: 'racket', Badminton: 'racket', Squash: 'racket', Pickleball: 'racket', TableTennis: 'racket', Racquetball: 'racket',
  Soccer: 'football'
};

// Turns one Strava activity (detailed, so it has calories) into an Exercise log entry.
export function toEntry(a, kg) {
  const key = TYPES[a.sport_type] || TYPES[a.type] || 'other';
  const def = ACTIVITIES[key];
  const minutes = Math.max(1, Math.round((a.moving_time || a.elapsed_time || 0) / 60));
  let pace = null, met = null, level = null;
  if (def.pace && a.distance > 0 && a.moving_time > 0) {
    const sec = Math.round(a.moving_time / (a.distance / 1000));
    if (sec >= def.pace.min && sec <= def.pace.max) { pace = sec; met = metAtSpeed(def.pace.table, 3600 / sec); }
  }
  if (met == null && def.met) { level = 1; met = def.met[1]; }
  const stravaKcal = a.calories > 0 ? a.calories : null;
  const kcal = stravaKcal ?? (met && kg ? met * kg * minutes / 60 : 0);
  return {
    id: 'strava-' + a.id, date: (a.start_date_local || '').slice(0, 10) || ymd(new Date(a.start_date)), created: Date.parse(a.start_date) || Date.now(),
    activity: key, name: key === 'other' ? (a.name || a.sport_type || 'Strava activity') : def.label.replace(/^\S+\s/, ''),
    level: pace ? null : level, pace, met, minutes, kcal: r0(kcal), kcalEdited: stravaKcal != null,
    source: 'strava', stravaId: a.id, stravaName: a.name || ''
  };
}

// Returns { added: [entries] }. Throws with a readable message.
export async function sync() {
  const token = await accessToken();
  const s = await getStrava();
  const after = s.lastStart ? s.lastStart - OVERLAP : Math.floor(Date.now() / 1000) - FIRST_DAYS * 86400;
  const list = [];
  for (let page = 1; page <= 5; page++) {
    const batch = await get(`/athlete/activities?after=${after}&per_page=50&page=${page}`, token);
    list.push(...batch);
    if (batch.length < 50) break;
  }
  const seen = new Set(s.imported || []);
  const fresh = list.filter(a => !seen.has(a.id) && !a.manual_hidden).sort((a, b) => Date.parse(a.start_date) - Date.parse(b.start_date));
  const kg = (await db.latestWeight())?.kg ?? null;
  const added = [];
  let newest = s.lastStart || 0;
  for (const sum of fresh) {
    // The list leaves out calories; the single-activity call has them. Fall back to the summary if that fails.
    let a = sum;
    try { a = await get(`/activities/${sum.id}`, token); } catch (e) { if (/rate limit/.test(e.message)) break; }
    const entry = toEntry(a, kg);
    if (!await db.get('exercise', entry.id)) { await db.put('exercise', entry); added.push(entry); }
    seen.add(sum.id);
    newest = Math.max(newest, Math.floor(Date.parse(sum.start_date) / 1000) || 0);
  }
  // Only activities actually handled move the start point on, so a sync cut short by the rate limit resumes later.
  await saveStrava({ imported: [...seen].slice(-KEEP_IDS), lastStart: newest || null, lastSync: Date.now() });
  return { added };
}

// Quiet sync when the app opens: at most every 30 minutes, errors only logged.
export async function autoSync() {
  const s = await getStrava();
  if (!isConnected(s) || (s.lastSync && Date.now() - s.lastSync < 30 * 60000) || navigator.onLine === false) return null;
  try { return await sync(); } catch (e) { console.warn('Strava sync:', e.message); return null; }
}
