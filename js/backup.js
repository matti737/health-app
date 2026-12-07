// Backup file: everything except the API key.
import * as db from './db.js';
import { ymd } from './util.js';

export const BACKUP_APP = 'centralized-health';
export const BACKUP_VERSION = 1;

export async function exportBackup() {
  const data = await db.dumpAll();
  const out = { app: BACKUP_APP, version: BACKUP_VERSION, exported: new Date().toISOString(), ...data };
  delete out.settings.apiKey; // belt and braces: the key lives in its own record and is never part of settings
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }));
  a.download = `health-backup-${ymd(new Date())}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Turns a parsed backup file into { settings, food, favourites, weight, exercise, physio } and a summary.
// Also reads backups from the old "Hapje" calorie counter draft.
export function parseBackup(d) {
  if (!d || typeof d !== 'object') throw new Error('Not a backup file');
  let data;
  if (d.app === BACKUP_APP) {
    if (d.version > BACKUP_VERSION) throw new Error('Backup is from a newer version of the app');
    data = { settings: d.settings || {} };
    for (const s of db.DATA_STORES) data[s] = d[s] || [];
  } else if (d.app === 'hapje' || Array.isArray(d.entries)) {
    data = {
      // The old typed-in goal is dropped: the target is now calculated from the profile.
      settings: d.settings?.model ? { model: d.settings.model } : {},
      food: d.entries || [], favourites: d.favourites || [], weight: [], exercise: [], physio: []
    };
  } else throw new Error('Not a backup file');

  delete data.settings.apiKey;
  for (const s of db.DATA_STORES) {
    if (!Array.isArray(data[s])) throw new Error(`"${s}" is not a list`);
    const key = s === 'weight' ? 'date' : 'id';
    const bad = data[s].findIndex(r => !r || typeof r !== 'object' || r[key] == null || r[key] === '');
    if (bad >= 0) throw new Error(`${s} row ${bad + 1} has no ${key}`);
  }
  for (const e of data.food) {
    if (!Array.isArray(e.items) || typeof e.date !== 'string') throw new Error(`Food entry "${e.name || e.id}" is malformed`);
  }
  const summary = db.DATA_STORES.filter(s => data[s].length).map(s => `${data[s].length} ${s}`).join(', ') || 'no data';
  return { data, summary };
}

export async function importBackupFile(file) {
  let parsed;
  try { parsed = JSON.parse(await file.text()); } catch { throw new Error('File is not valid JSON'); }
  const { data, summary } = parseBackup(parsed);
  if (!confirm(`Replace ALL data on this phone with the backup (${summary})?`)) return false;
  await db.replaceAll(data);
  return true;
}
