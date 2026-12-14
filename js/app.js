import * as db from './db.js';
import { exportBackup, importBackupFile } from './backup.js';
import { $, esc, r0, today, parseYmd, entryTotals, toast } from './util.js';
import { calcTarget, ageFrom, ACTIVITY, GOALS, PACES } from './target.js';
import { MODELS, testKey } from './claude.js';
import { renderFood } from './food.js';
import { renderWeight } from './weight.js';
import { renderExercise } from './exercise.js';
import { renderPhysio } from './physio.js';
import { getStrava, isConnected, connect, finishConnect, disconnect, sync as stravaSync, autoSync, redirectUri } from './strava.js';

export const APP_VERSION = '0.11.0';
const TABS = { today: 'Today', food: 'Food', weight: 'Weight', exercise: 'Exercise', physio: 'Physio', settings: 'Settings' };

// ---------- routing ----------
function currentTab() {
  const t = location.hash.slice(1);
  return TABS[t] ? t : 'today';
}
let shownDate = null;
async function show() {
  const tab = currentTab();
  shownDate = today();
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
// Coming back to the app: redraw only if the day changed while it sat in the background,
// so half-typed input (profile, API key) survives a quick switch to another app.
document.addEventListener('visibilitychange', () => { if (!document.hidden && today() !== shownDate) show(); });

// ---------- calorie target ----------
async function currentTarget() {
  const [settings, lw] = await Promise.all([db.getSettings(), db.latestWeight()]);
  return calcTarget(settings.profile, lw?.kg);
}
function renderTarget(el, t, unsaved = false) {
  if (!t.ok) {
    el.innerHTML = `<h2>Calorie target</h2><p class="muted" style="margin:0">To calculate your target, fill in: <b>${t.missing.join(', ')}</b>.</p>`;
    return;
  }
  el.innerHTML = `
    <h2>Calorie target ${unsaved ? '<span class="badge">not saved yet</span>' : ''}</h2>
    <div class="center"><div class="big">${t.kcal.toLocaleString('en-GB')}</div><div class="muted">kcal per day (estimate)</div></div>
    <table class="steps">${t.steps.map(s => `
      <tr class="${s.total ? 'tot' : ''}"><td>${esc(s.label)}<small>${esc(s.how)}</small></td>
      <td>${s.signed ? (s.value < 0 ? '−' : '+') : ''}${Math.abs(Math.round(s.value)).toLocaleString('en-GB')}</td></tr>`).join('')}
    </table>
    ${t.notes.map(n => `<p class="small muted" style="margin:8px 0 0">${esc(n)}</p>`).join('')}
    <p class="small muted" style="margin:8px 0 0">Recalculated every time you enter a new weight. This is an estimate, not medical advice.</p>`;
}

// ---------- views ----------

const RENDER = {
  async today(el) {
    const date = today();
    const [settings, food, exercise, lastWeight, calc] = await Promise.all([
      db.getSettings(), db.byDate('food', date), db.byDate('exercise', date), db.latestWeight(), currentTarget()
    ]);
    const eaten = food.map(entryTotals).reduce((a, t) => ({ kcal: a.kcal + t.kcal, p: a.p + t.p, c: a.c + t.c, f: a.f + t.f }), { kcal: 0, p: 0, c: 0, f: 0 });
    const burned = exercise.reduce((a, e) => a + (+e.kcal || 0), 0);
    const earned = burned * settings.eatBack;
    const target = calc.ok ? calc.kcal : null;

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
        <p class="small muted center" style="margin:10px 0 0">Target is an estimate, not medical advice. <a href="#settings" style="color:var(--accent)">How it's calculated</a></p>`;
    } else {
      budget = `
        <div class="center"><div class="big">${r0(eaten.kcal)}</div><div class="muted">kcal eaten today</div></div>
        <p class="muted center">No calorie target yet. Fill in your profile (${esc(calc.missing.join(', '))}) and it will be calculated for you.</p>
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

  food: renderFood,
  weight: renderWeight,
  exercise: renderExercise,
  physio: renderPhysio,

  async settings(el) {
    const [settings, lw, apiKey, spendAll, strava] = await Promise.all([db.getSettings(), db.latestWeight(), db.getApiKey(), db.getAiSpend(), getStrava()]);
    const spend = spendAll[today().slice(0, 7)] || { calls: 0, cost: 0 };
    const p = settings.profile;
    const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : null;
    const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
    const seg = (name, opts, cur) => `<div class="seg" data-name="${name}">${Object.entries(opts).map(([v, l]) =>
      `<button type="button" class="chip ${String(cur) === String(v) ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}</div>`;
    el.innerHTML = `
      <div class="card" id="profileCard">
        <h2>Profile</h2>
        <label class="lbl">Sex (the formula differs for men and women)</label>
        ${seg('sex', { male: 'Male', female: 'Female' }, p.sex)}
        <div class="two">
          <div><label class="lbl" for="pBirth">Birth date</label><input type="date" id="pBirth" value="${esc(p.birthDate || '')}" max="${today()}"></div>
          <div><label class="lbl" for="pHeight">Height (cm)</label><input type="text" id="pHeight" inputmode="decimal" autocomplete="off" placeholder="e.g. 178" value="${p.heightCm ?? ''}"></div>
        </div>
        <label class="lbl" for="pWeight">Weight (kg)${lw ? ` <span class="muted">· last entered ${lw.date === today() ? 'today' : parseYmd(lw.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>` : ''}</label>
        <input type="text" id="pWeight" inputmode="decimal" autocomplete="off" placeholder="e.g. 82,5" value="${lw?.kg ?? ''}">
        <label class="lbl">Activity on a normal day, without workouts</label>
        <div class="opts" data-name="activity">${Object.entries(ACTIVITY).map(([k, a]) =>
          `<button type="button" class="opt ${p.activity === k ? 'on' : ''}" data-v="${k}"><b>${a.label}</b><span>${a.hint}</span></button>`).join('')}</div>
        <label class="lbl">Goal</label>
        ${seg('goal', GOALS, p.goal)}
        <div id="paceBox">
          <label class="lbl">Pace</label>
          ${seg('pace', Object.fromEntries(PACES.map(x => [x, x + ' kg / week'])), p.pace)}
        </div>
        <div class="row"><button class="btn primary" id="btnSaveProfile">Save profile</button></div>
      </div>
      <div class="card" id="targetCard"></div>
      <div class="card">
        <h2>Claude API key</h2>
        <p class="small muted" style="margin:0 0 6px">Used to read food photos and physio sheets. Stored only on this phone, never in backups or online. Set a low monthly spend limit in the Anthropic Console.</p>
        <div class="keyrow"><input type="password" id="setKey" placeholder="sk-ant-..." autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(apiKey)}"><button type="button" class="btn" id="btnShowKey" style="flex:0 0 auto">Show</button></div>
        <label class="lbl" for="setModel">Model</label>
        <select id="setModel">${Object.entries(MODELS).map(([id, l]) => `<option value="${id}" ${settings.model === id ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <div class="row"><button class="btn primary" id="btnSaveKey">Save</button><button class="btn" id="btnTestKey">Test key</button></div>
        ${apiKey ? '<div class="row"><button class="btn danger" id="btnRemoveKey">Remove key from this phone</button></div>' : ''}
        <p class="small muted" id="keyStatus" style="margin:10px 0 0">${apiKey ? 'A key is saved.' : 'No key saved yet.'}</p>
        <div class="line" style="margin-top:6px"><span>AI use this month</span><b>${spend.calls} estimate${spend.calls === 1 ? '' : 's'} · about $${spend.cost.toFixed(spend.cost < 0.1 ? 4 : 2)}</b></div>
      </div>
      <div class="card" id="stravaCard">
        <h2>Strava</h2>
        ${isConnected(strava) ? `
          <p style="margin:0 0 4px">✓ Connected${strava.athlete ? ' as <b>' + esc(strava.athlete) + '</b>' : ''}.</p>
          <p class="small muted" style="margin:0">New activities are added to the Exercise tab when you open the app (at most every half hour) or tap Sync.
            Calories come from Strava when it has them, otherwise they're estimated. Last sync: ${strava.lastSync ? new Date(strava.lastSync).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'not yet'}.</p>
          <div class="row"><button class="btn primary" id="btnStravaSync">🔄 Sync now</button><button class="btn danger" id="btnStravaOff">Disconnect</button></div>`
        : `
          <p class="small muted" style="margin:0 0 6px">Adds your Strava activities to the Exercise tab. One-time setup, a few minutes:</p>
          <ol class="small steps">
            <li>Open <a href="https://www.strava.com/settings/api" target="_blank" rel="noopener" style="color:var(--accent)">strava.com/settings/api</a> and create an app. Name: anything (e.g. “My health app”). Category: Other. Website: <code>${esc(redirectUri())}</code></li>
            <li>Authorization Callback Domain: <code>${esc(location.hostname)}</code></li>
            <li>Copy the <b>Client ID</b> and <b>Client Secret</b> below and tap Connect.</li>
          </ol>
          <label class="lbl" for="stravaId">Client ID</label>
          <input type="text" id="stravaId" inputmode="numeric" autocomplete="off" value="${esc(strava?.clientId || '')}">
          <label class="lbl" for="stravaSecret">Client Secret</label>
          <input type="password" id="stravaSecret" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(strava?.clientSecret || '')}">
          <div class="row"><button class="btn primary" id="btnStravaOn">Connect Strava</button></div>
          <p class="small muted" style="margin:8px 0 0">Both codes and the connection are stored only on this phone, never in backups.</p>`}
      </div>
      <div class="card">
        <h2>Backup</h2>
        <p class="small muted" style="margin:0">All data is stored only on this phone. Export a backup regularly. It includes everything except your API key and Strava connection.</p>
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

    // ---- Strava ----
    if ($('#btnStravaOn')) $('#btnStravaOn').onclick = async () => {
      try { await connect($('#stravaId').value, $('#stravaSecret').value); } // leaves for Strava's page
      catch (e) { toast(e.message, 4500); }
    };
    if ($('#btnStravaSync')) $('#btnStravaSync').onclick = () => runStravaSync($('#btnStravaSync')).then(show);
    if ($('#btnStravaOff')) $('#btnStravaOff').onclick = async () => {
      if (!confirm('Disconnect Strava? Activities already added stay in your Exercise log.')) return;
      await disconnect(); toast('Strava disconnected'); show();
    };

    // ---- profile: choices, live target preview, save ----
    const form = $('#profileCard');
    const pick = name => form.querySelector(`[data-name="${name}"] .on`)?.dataset.v ?? null;
    // Accepts "82,5" and "82.5"; anything that isn't a plain number counts as empty.
    const num = id => { const s = $(id).value.trim().replace(',', '.'); return /^\d+(\.\d+)?$/.test(s) ? +s : null; };
    const readProfile = () => ({
      sex: pick('sex'), birthDate: $('#pBirth').value || null, heightCm: num('#pHeight'),
      activity: pick('activity'), goal: pick('goal'), pace: +(pick('pace') ?? p.pace)
    });
    const update = () => {
      const prof = readProfile();
      $('#paceBox').style.display = prof.goal && prof.goal !== 'maintain' ? '' : 'none';
      renderTarget($('#targetCard'), calcTarget(prof, num('#pWeight')), JSON.stringify(prof) !== JSON.stringify({ ...p, pace: +p.pace }) || num('#pWeight') !== (lw?.kg ?? null));
    };
    form.addEventListener('click', ev => {
      const b = ev.target.closest('[data-v]'); if (!b) return;
      b.parentElement.querySelectorAll('.on').forEach(x => x.classList.remove('on'));
      b.classList.add('on'); update();
    });
    form.addEventListener('input', update);
    update();

    $('#btnSaveProfile').onclick = async () => {
      const prof = readProfile(), kg = num('#pWeight');
      const bad = [];
      const typed = id => $(id).value.trim() !== '';
      if ((typed('#pHeight') && prof.heightCm == null) || (prof.heightCm != null && (prof.heightCm < 100 || prof.heightCm > 250))) bad.push('height 100–250 cm');
      if ((typed('#pWeight') && kg == null) || (kg != null && (kg < 30 || kg > 300))) bad.push('weight 30–300 kg');
      const age = ageFrom(prof.birthDate);
      if (prof.birthDate && !(age >= 10 && age <= 110)) bad.push('a real birth date');
      if (bad.length) { toast('Please enter ' + bad.join(', ')); return; }
      await db.saveSettings({ profile: prof });
      if (kg != null && kg !== lw?.kg) await db.put('weight', { date: today(), kg: Math.round(kg * 10) / 10 });
      toast('Profile saved');
      show();
    };

    // ---- API key ----
    $('#btnShowKey').onclick = () => {
      const k = $('#setKey'), hidden = k.type === 'password';
      k.type = hidden ? 'text' : 'password'; $('#btnShowKey').textContent = hidden ? 'Hide' : 'Show';
    };
    $('#btnSaveKey').onclick = async () => {
      const key = $('#setKey').value.trim();
      if (key && !key.startsWith('sk-ant-')) { toast('That doesn\'t look like an Anthropic key (it starts with sk-ant-)', 4000); return; }
      await db.setApiKey(key);
      await db.saveSettings({ model: $('#setModel').value });
      toast(key ? 'Key saved on this phone' : 'Settings saved');
      show();
    };
    $('#btnTestKey').onclick = async () => {
      const btn = $('#btnTestKey'); btn.disabled = true; btn.textContent = 'Testing…';
      try {
        const name = await testKey($('#setKey').value.trim(), $('#setModel').value);
        $('#keyStatus').textContent = `✓ Key works with ${name}.` + (($('#setKey').value.trim() !== apiKey) ? ' Tap Save to keep it.' : '');
      } catch (e) { $('#keyStatus').textContent = '✗ ' + e.message; }
      finally { btn.disabled = false; btn.textContent = 'Test key'; }
    };
    const rm = $('#btnRemoveKey');
    if (rm) rm.onclick = async () => {
      if (!confirm('Remove the API key from this phone?')) return;
      await db.setApiKey(''); toast('Key removed'); show();
    };
  }
};

$('#fileImport').onchange = async ev => {
  const file = ev.target.files[0]; ev.target.value = '';
  if (!file) return;
  try { if (await importBackupFile(file)) { toast('Backup restored'); show(); } }
  catch (e) { toast('Import failed: ' + e.message, 4500); }
};

// ---------- Strava ----------
const syncMsg = added => added.length
  ? `Strava: added ${added.length} activit${added.length === 1 ? 'y' : 'ies'} (${r0(added.reduce((a, e) => a + e.kcal, 0))} kcal)`
  : 'Strava: nothing new';
// Shared by the Settings and Exercise buttons. Returns true when something was added.
export async function runStravaSync(btn) {
  const label = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>Syncing…'; }
  try { const { added } = await stravaSync(); toast(syncMsg(added), 3500); return added.length > 0; }
  catch (e) { toast(e.message, 5000); return false; }
  finally { if (btn) { btn.disabled = false; btn.innerHTML = label; } }
}
window.runStravaSync = runStravaSync; // the Exercise tab's button (no import, to keep exercise.js free of app.js)

// ---------- start ----------
// Back from Strava's sign-in page? Finish connecting first, then a quiet sync of new activities.
finishConnect().then(async msg => {
  if (msg) toast(msg, 4500);
  show();
  const r = await autoSync();
  if (r?.added.length) { toast(syncMsg(r.added), 3500); if (['today', 'exercise'].includes(currentTab())) show(); }
});
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) return;
  const r = await autoSync();
  if (r?.added.length) { toast(syncMsg(r.added), 3500); if (['today', 'exercise'].includes(currentTab())) show(); }
});
// Ask the browser not to clear our data under storage pressure (granted automatically for installed apps).
navigator.storage?.persist?.().catch(() => {});
// Offline support. Skipped on the local test server (add ?sw to the address to test it there), so edits show up
// straight away during development.
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
if ('serviceWorker' in navigator && (!isLocal || new URLSearchParams(location.search).has('sw'))) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('./sw.js').then(reg => {
    // Look for a new version whenever the app comes back to the foreground.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(e => console.warn('Service worker not registered:', e));
  // A new version took over while this one was open: offer a reload instead of doing it mid-typing.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) $('#updateBar').hidden = false;
  });
}
$('#btnReload').onclick = () => location.reload();
