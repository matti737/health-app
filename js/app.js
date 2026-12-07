import * as db from './db.js';
import { exportBackup, importBackupFile } from './backup.js';
import { $, esc, r0, today, parseYmd, entryTotals, toast } from './util.js';

export const APP_VERSION = '0.2.0';
const TABS = { today: 'Today', food: 'Food', weight: 'Weight', exercise: 'Exercise', settings: 'Settings' };

// ---------- routing ----------
function currentTab() {
  const t = location.hash.slice(1);
  return TABS[t] ? t : 'today';
}
async function show() {
  const tab = currentTab();
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + tab));
  document.querySelectorAll('.tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
  $('#viewTitle').textContent = TABS[tab];
  $('#headerNote').textContent = tab === 'today'
    ? parseYmd(today()).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) : '';
  try { await RENDER[tab]($('#view-' + tab)); }
  catch (e) { console.error(e); $('#view-' + tab).innerHTML = `<div class="card">Something went wrong: ${esc(e.message)}</div>`; }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', show);
// The day may have changed while the app sat in the background.
document.addEventListener('visibilitychange', () => { if (!document.hidden) show(); });

// ---------- views ----------
const soon = (step, text) => `<div class="card soon"><h2>Coming next <span class="badge">step ${step}</span></h2><div class="muted">${text}</div></div>`;

const RENDER = {
  async today(el) {
    const date = today();
    const [settings, food, exercise, weight] = await Promise.all([
      db.getSettings(), db.byDate('food', date), db.byDate('exercise', date), db.getAll('weight')
    ]);
    const eaten = food.map(entryTotals).reduce((a, t) => ({ kcal: a.kcal + t.kcal, p: a.p + t.p, c: a.c + t.c, f: a.f + t.f }), { kcal: 0, p: 0, c: 0, f: 0 });
    const burned = exercise.reduce((a, e) => a + (+e.kcal || 0), 0);
    const earned = burned * settings.eatBack;
    const target = settings.target;
    const lastWeight = weight.sort((a, b) => a.date.localeCompare(b.date)).at(-1);

    let budget;
    if (target) {
      const allowed = target + earned, left = allowed - eaten.kcal;
      budget = `
        <div class="center"><div class="big">${r0(Math.abs(left))}</div>
        <div class="muted">${left >= 0 ? 'kcal left' : 'kcal over'}</div></div>
        <div class="bar ${left < 0 ? 'over' : ''}"><div style="width:${Math.min(100, eaten.kcal / allowed * 100)}%"></div></div>
        <div class="sum">
          <div><b>${r0(target)}</b><span>target</span></div><i>+</i>
          <div><b>${r0(earned)}</b><span>exercise</span></div><i>−</i>
          <div><b>${r0(eaten.kcal)}</b><span>food</span></div><i>=</i>
          <div><b>${r0(left)}</b><span>left</span></div>
        </div>
        <p class="small muted center" style="margin:10px 0 0">Target is an estimate, not medical advice.</p>`;
    } else {
      budget = `
        <div class="center"><div class="big">${r0(eaten.kcal)}</div><div class="muted">kcal eaten today</div></div>
        <p class="muted center">No calorie target yet. It will be calculated from your profile.</p>
        <div class="row"><a class="btn primary" href="#settings">Set up profile</a></div>`;
    }

    el.innerHTML = `
      <div class="card">${budget}</div>
      <div class="card">
        <h2>Food <a class="small" href="#food" style="color:var(--accent);text-transform:none">Open</a></h2>
        <div class="macros">
          <div><b>${r0(eaten.p)} g</b><span class="small muted"><span class="dot" style="background:var(--p)"></span>Protein</span></div>
          <div><b>${r0(eaten.c)} g</b><span class="small muted"><span class="dot" style="background:var(--c)"></span>Carbs</span></div>
          <div><b>${r0(eaten.f)} g</b><span class="small muted"><span class="dot" style="background:var(--f)"></span>Fat</span></div>
        </div>
        <p class="small muted" style="margin:8px 0 0">${food.length ? `${food.length} item${food.length > 1 ? 's' : ''} logged` : 'Nothing logged yet'}</p>
      </div>
      <div class="card">
        <h2>Weight <a class="small" href="#weight" style="color:var(--accent);text-transform:none">Open</a></h2>
        ${lastWeight
          ? `<b>${lastWeight.kg} kg</b> <span class="muted small">${lastWeight.date === date ? 'today' : 'on ' + parseYmd(lastWeight.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>`
          : '<span class="muted">No weight entered yet</span>'}
      </div>
      <div class="card">
        <h2>Exercise <a class="small" href="#exercise" style="color:var(--accent);text-transform:none">Open</a></h2>
        ${exercise.length
          ? exercise.map(e => `<div class="line"><span>${esc(e.name)}</span><b>${r0(e.kcal)} kcal</b></div>`).join('')
          : '<span class="muted">No exercise logged today</span>'}
      </div>`;
  },

  async food(el) {
    el.innerHTML = soon(4, 'Food log from the calorie counter draft: AI estimate from a photo or description, Open Food Facts search, favourites, and today\'s total against your target.');
  },
  async weight(el) {
    el.innerHTML = soon(5, 'Weigh-ins and a trend chart. A new weight recalculates your calorie target.');
  },
  async exercise(el) {
    el.innerHTML = soon(6, 'Log exercise with estimated calories burned (MET × weight × time). You can always edit the estimate, and it is added to today\'s budget.');
  },

  async settings(el) {
    const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : null;
    const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
    el.innerHTML = `
      ${soon(3, 'Profile (sex, age, height, activity, goal, pace) and a calculated calorie target, plus your Anthropic API key.')}
      <div class="card">
        <h2>Backup</h2>
        <p class="small muted" style="margin:0">All data is stored only on this phone. Export a backup regularly. It includes everything except your API key.</p>
        <div class="row"><button class="btn" id="btnExport">⬇️ Export</button><button class="btn" id="btnImport">⬆️ Import</button></div>
        <p class="small muted" style="margin:10px 0 0">Import also accepts backups from the old Hapje calorie counter.</p>
      </div>
      <div class="card">
        <h2>Storage</h2>
        <div class="line"><span>Protected from automatic clean-up</span><b>${persisted === null ? 'unknown' : persisted ? 'yes' : 'no'}</b></div>
        ${est ? `<div class="line"><span>Space used</span><b>${(est.usage / 1024).toFixed(0)} KB</b></div>` : ''}
        ${persisted === false ? '<p class="small muted" style="margin:6px 0 0">Install the app on your home screen so the browser keeps your data.</p>' : ''}
      </div>
      <p class="small muted center">Version ${APP_VERSION}</p>`;
    $('#btnExport').onclick = async () => {
      try { await exportBackup(); toast('Backup downloaded'); } catch (e) { toast('Export failed: ' + e.message, 4000); }
    };
    $('#btnImport').onclick = () => $('#fileImport').click();
  }
};

$('#fileImport').onchange = async ev => {
  const file = ev.target.files[0]; ev.target.value = '';
  if (!file) return;
  try { if (await importBackupFile(file)) { toast('Backup restored'); show(); } }
  catch (e) { toast('Import failed: ' + e.message, 4500); }
};

// ---------- start ----------
show();
// Ask the browser not to clear our data under storage pressure (granted automatically for installed apps).
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(e => console.warn('Service worker not registered:', e));
}
