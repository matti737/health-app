// Exercise tab: log activities with burned kcal estimated as MET x body weight (kg) x hours. The estimate is always
// editable. A share of the day's burned kcal (the eat-back setting, default 100%) is added to the day's food budget.
//
// MET values are rounded from the Compendium of Physical Activities (Ainsworth et al.). They are averages for adults:
// treat the kcal as a rough estimate, not a measurement.
import * as db from './db.js';
import { $, esc, r0, uid, today, addDays, parseYmd, toast } from './util.js';

// Walking and running use the pace (min per km) instead of three levels: MET is read from the Compendium's
// speed table (km/h -> MET), straight lines between the listed speeds, and clamped at both ends.
const WALK_SPEED = [[3.2, 2.8], [4.0, 3.0], [4.8, 3.5], [5.6, 4.3], [6.4, 5.0], [7.2, 7.0], [8.0, 8.3]];
const RUN_SPEED = [[6.4, 6.0], [8.0, 8.3], [8.4, 9.0], [9.7, 9.8], [10.8, 10.5], [11.3, 11.0], [12.1, 11.5],
  [12.9, 11.8], [13.8, 12.3], [14.5, 12.8], [16.1, 14.5], [17.7, 16.0], [19.3, 19.0]];
export function metAtSpeed(table, kmh) {
  if (kmh <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    const [s0, m0] = table[i - 1], [s1, m1] = table[i];
    if (kmh <= s1) return Math.round((m0 + (m1 - m0) * (kmh - s0) / (s1 - s0)) * 10) / 10;
  }
  return table.at(-1)[1];
}

export const ACTIVITIES = {
  walk:     { label: '🚶 Walking',            met: [2.8, 3.5, 4.3], pace: { table: WALK_SPEED, def: 720, min: 360, max: 1800 } },
  run:      { label: '🏃 Running',            met: [8.3, 9.8, 11.5], pace: { table: RUN_SPEED, def: 360, min: 150, max: 900 } },
  cycle:    { label: '🚴 Cycling',            met: [4.0, 6.8, 8.0], hint: ['easy, < 16 km/h', '16–19 km/h', '20–25 km/h'] },
  bike:     { label: '🚲 Exercise bike',      met: [3.5, 6.8, 8.8], hint: ['very light', 'moderate', 'hard'] },
  swim:     { label: '🏊 Swimming',           met: [5.8, 7.0, 9.8], hint: ['easy laps', 'moderate laps', 'fast laps'] },
  hike:     { label: '🥾 Hiking',             met: [5.3, 6.0, 7.8], hint: ['flat', 'hills', 'steep / with pack'] },
  strength: { label: '🏋️ Strength training', met: [3.5, 5.0, 6.0], hint: ['light', 'moderate', 'heavy'] },
  physio:   { label: '🤸 Physio / home exercises', met: [2.3, 2.8, 3.8], hint: ['stretching', 'light', 'moderate'] },
  yoga:     { label: '🧘 Yoga / Pilates',     met: [2.5, 3.0, 4.0], hint: ['gentle', 'normal', 'power yoga'] },
  row:      { label: '🚣 Rowing machine',     met: [4.8, 7.0, 8.5], hint: ['light', 'moderate', 'hard'] },
  cross:    { label: '⚙️ Cross-trainer',      met: [4.0, 5.0, 6.8], hint: ['light', 'moderate', 'hard'] },
  racket:   { label: '🎾 Tennis / padel',     met: [5.0, 6.0, 8.0], hint: ['easy doubles', 'doubles', 'singles'] },
  football: { label: '⚽ Football',           met: [5.0, 7.0, 10.0], hint: ['kick-about', 'casual game', 'match'] },
  dance:    { label: '💃 Dancing',            met: [3.0, 5.0, 7.3], hint: ['slow', 'fast', 'aerobic'] },
  garden:   { label: '🌱 Gardening',          met: [2.5, 3.8, 5.0], hint: ['light', 'general', 'digging'] },
  house:    { label: '🧹 Housework',          met: [2.5, 3.3, 3.8], hint: ['light', 'general', 'heavy'] },
  other:    { label: '✍️ Other (enter kcal)', met: null }
};
const LEVELS = ['Light', 'Moderate', 'Hard'];
export const EATBACK = [0, 0.25, 0.5, 0.75, 1];

const kcalFor = (met, kg, minutes) => Math.round(met * kg * minutes / 60);
export const fmtPace = sec => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
const fmtNum = (v, d = 1) => v.toLocaleString('en-GB', { maximumFractionDigits: d });
const decimal = s => { s = String(s ?? '').trim().replace(',', '.'); return /^\d+(\.\d+)?$/.test(s) ? +s : null; };
function dateLabel(s) {
  const t = today();
  if (s === t) return 'Today';
  if (s === addDays(t, -1)) return 'Yesterday';
  return parseYmd(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

let dayOffset = 0;
let rerender = () => {};

export async function renderExercise(el) {
  rerender = () => renderExercise(el);
  const date = addDays(today(), dayOffset);
  const [list, all, settings, lw, strava] = await Promise.all([db.byDate('exercise', date), db.getAll('exercise'), db.getSettings(), db.latestWeight(), db.get('kv', 'strava')]);
  const stravaOn = !!strava?.value?.refreshToken;
  list.sort((a, b) => a.created - b.created);
  const burned = list.reduce((a, e) => a + (+e.kcal || 0), 0);
  const kg = lw?.kg ?? null;
  // Last-used activities first, for quick picking.
  const recent = [...new Set(all.sort((a, b) => b.created - a.created).map(e => e.activity).filter(a => ACTIVITIES[a]))];
  const order = [...recent, ...Object.keys(ACTIVITIES).filter(k => !recent.includes(k))];

  el.innerHTML = `
    <div class="datenav">
      <button type="button" class="iconbtn" id="exPrev" aria-label="Previous day">‹</button>
      <span>${dateLabel(date)}</span>
      <button type="button" class="iconbtn" id="exNext" aria-label="Next day" ${dayOffset >= 0 ? 'disabled' : ''}>›</button>
    </div>
    <div class="card">
      <div class="spread"><div><span class="big">${r0(burned)}</span> <span class="muted">kcal burned</span></div>
      <div class="muted small" style="text-align:right">+${r0(burned * settings.eatBack)} kcal<br>to eat</div></div>
      ${list.length ? `<div style="margin-top:10px">${list.map(e => `
        <button type="button" class="entry" data-id="${e.id}"><span>${esc(e.name)}<span class="small muted">${[e.minutes ? e.minutes + ' min' : '', e.pace ? fmtPace(e.pace) + ' /km' : '', e.pace && e.minutes ? fmtNum(e.minutes * 60 / e.pace) + ' km' : '', e.source === 'strava' && !e.kcalEdited ? 'from Strava' : '', e.kcalEdited ? (e.source === 'strava' ? 'from Strava' : 'own kcal') : ''].filter(Boolean).map(s => ' · ' + s).join('')}</span></span><b>${r0(e.kcal)}</b></button>`).join('')}</div>`
        : `<p class="small muted" style="margin:8px 0 0">Nothing logged ${dayOffset ? 'on this day' : 'yet today'}.</p>`}
      ${stravaOn ? '<div class="row"><button type="button" class="btn" id="exStrava">🔄 Sync from Strava</button></div>' : ''}
    </div>

    <div class="card" id="exForm">
      <h2 id="exFormTitle">Add exercise</h2>
      <label class="lbl" for="exAct">Activity</label>
      <select id="exAct">${order.map(k => `<option value="${k}">${ACTIVITIES[k].label}</option>`).join('')}</select>
      <div id="exOtherName" hidden><label class="lbl" for="exName">Name</label><input type="text" id="exName" autocomplete="off" placeholder="e.g. climbing"></div>
      <div id="exLevelBox"><label class="lbl">Intensity</label><div class="seg" id="exLevel"></div></div>
      <div id="exPaceBox" hidden>
        <label class="lbl" for="exPm">Pace (minutes : seconds per km)</label>
        <div class="pace"><input type="text" id="exPm" inputmode="numeric" autocomplete="off" aria-label="minutes per km" maxlength="2">
          <b>:</b><input type="text" id="exPs" inputmode="numeric" autocomplete="off" aria-label="seconds per km" maxlength="2" placeholder="00">
          <span class="muted">/km</span></div>
        <p class="small muted" id="exPaceInfo" style="margin:6px 0 0"></p>
      </div>
      <label class="lbl" for="exMin">Duration (minutes)</label>
      <input type="text" id="exMin" inputmode="numeric" autocomplete="off" placeholder="e.g. 30">
      <div class="seg" id="exMinChips" style="margin-top:8px">${[15, 30, 45, 60, 90].map(m => `<button type="button" class="chip" data-m="${m}">${m} min</button>`).join('')}</div>
      <label class="lbl" for="exKcal">Calories burned (kcal)</label>
      <input type="text" id="exKcal" inputmode="numeric" autocomplete="off">
      <p class="small muted" id="exHow" style="margin:6px 0 0"></p>
      <div class="row"><button type="button" class="btn primary" id="exSave">Save</button></div>
      <div class="row" id="exEditRow" hidden><button type="button" class="btn" id="exCancel">Cancel</button><button type="button" class="btn danger" id="exDel">Delete</button></div>
    </div>

    <div class="card">
      <h2>Eat back</h2>
      <p class="small muted" style="margin:0 0 8px">How much of the burned calories is added to your food budget for the day.</p>
      <div class="seg" id="eatBack">${EATBACK.map(v => `<button type="button" class="chip ${v === settings.eatBack ? 'on' : ''}" data-v="${v}">${v * 100}%</button>`).join('')}</div>
      <p class="small muted" style="margin:8px 0 0">Burned calories are rough estimates (MET × your weight × time). If your weight isn't dropping as expected, try eating back less.</p>
    </div>`;

  if ($('#exStrava')) $('#exStrava').onclick = async () => { if (await window.runStravaSync($('#exStrava'))) rerender(); };
  $('#exPrev').onclick = () => { dayOffset--; rerender(); };
  $('#exNext').onclick = () => { if (dayOffset < 0) { dayOffset++; rerender(); } };
  $('#eatBack').onclick = async ev => {
    const v = ev.target.closest('[data-v]')?.dataset.v; if (v == null) return;
    await db.saveSettings({ eatBack: +v }); toast(`Eat back set to ${v * 100}%`); rerender();
  };

  // ---- the form ----
  let editing = null;      // entry being edited
  let level = 1;           // 0 light, 1 moderate, 2 hard
  let kcalEdited = false;  // the user typed their own kcal: stop recalculating
  const act = () => $('#exAct').value;
  const minutes = () => decimal($('#exMin').value);

  // Pace in seconds per km from the two fields, or null when it isn't a usable pace for this activity.
  const paceSec = () => {
    const p = ACTIVITIES[act()].pace; if (!p) return null;
    const mm = $('#exPm').value.trim(), ss = $('#exPs').value.trim() || '0';
    if (!/^\d{1,2}$/.test(mm) || !/^\d{1,2}$/.test(ss) || +ss > 59) return null;
    const s = +mm * 60 + +ss;
    return s >= p.min && s <= p.max ? s : null;
  };
  const setPace = sec => { $('#exPm').value = sec ? Math.floor(sec / 60) : ''; $('#exPs').value = sec ? String(sec % 60).padStart(2, '0') : ''; };
  const metNow = () => {
    const a = ACTIVITIES[act()];
    if (!a.met) return null;
    if (a.pace) { const s = paceSec(); return s ? metAtSpeed(a.pace.table, 3600 / s) : null; }
    return a.met[level];
  };
  const estimate = () => { const met = metNow(), m = minutes(); return met && kg && m ? kcalFor(met, kg, m) : null; };

  // Redraws the intensity / pace part and the explanation; fills in the estimate unless the user typed their own kcal.
  const recalc = (fillKcal = true) => {
    const a = ACTIVITIES[act()], other = !a.met;
    $('#exOtherName').hidden = !other;
    $('#exLevelBox').hidden = other || !!a.pace;
    $('#exPaceBox').hidden = !a.pace;
    if (other) { $('#exHow').textContent = 'Enter the calories yourself, for example from a sports watch.'; return; }
    const m = minutes(), met = metNow();
    let speedNote = '';
    if (a.pace) {
      const s = paceSec();
      if (s) {
        const kmh = 3600 / s;
        speedNote = ` (at ${fmtNum(kmh)} km/h)`;
        $('#exPaceInfo').textContent = `${fmtNum(kmh)} km/h${m ? ` · ${fmtNum(m * 60 / s, 2)} km in ${m} min` : ''}`;
      } else {
        $('#exPaceInfo').textContent = `Enter a pace between ${fmtPace(a.pace.min)} and ${fmtPace(a.pace.max)} per km.`;
      }
    } else {
      $('#exLevel').innerHTML = LEVELS.map((l, i) => `<button type="button" class="chip ${i === level ? 'on' : ''}" data-l="${i}">${l}<small> · ${a.hint[i]}</small></button>`).join('');
    }
    if (!kg) { $('#exHow').innerHTML = `No weight entered yet, so it can't be estimated. Enter one on the <a href="#weight" style="color:var(--accent)">Weight</a> tab, or type the kcal.`; return; }
    const est = estimate();
    if (fillKcal && !kcalEdited) $('#exKcal').value = est ?? '';
    $('#exHow').textContent = kcalEdited
      ? `Your own number. The estimate would be ${est ?? '–'} kcal.`
      : `Estimate: MET ${met ?? '?'}${speedNote} × ${kg} kg × ${m ? fmtNum(m / 60, 2) : '?'} h. You can change it.`;
  };
  const fill = e => {
    editing = e; kcalEdited = !!e?.kcalEdited;
    $('#exFormTitle').textContent = e ? 'Edit exercise' : 'Add exercise';
    $('#exEditRow').hidden = !e;
    $('#exAct').value = e?.activity && ACTIVITIES[e.activity] ? e.activity : order[0];
    $('#exName').value = e && !ACTIVITIES[e.activity]?.met ? e.name : '';
    level = e?.level ?? 1;
    const p = ACTIVITIES[$('#exAct').value].pace;
    // Older walking/running entries have a level instead of a pace: start from the default pace then.
    setPace(p ? (e?.pace || p.def) : null);
    $('#exMin').value = e?.minutes ?? '';
    $('#exKcal').value = e ? r0(e.kcal) : '';
    recalc(!e); // an opened entry keeps its saved kcal until something is changed
  };
  fill(null);

  $('#exAct').onchange = () => { kcalEdited = false; level = 1; setPace(ACTIVITIES[act()].pace?.def); recalc(); };
  $('#exPm').oninput = $('#exPs').oninput = () => recalc();
  $('#exLevel').onclick = ev => { const l = ev.target.closest('[data-l]')?.dataset.l; if (l != null) { level = +l; recalc(); } };
  $('#exMin').oninput = recalc;
  $('#exMinChips').onclick = ev => { const m = ev.target.closest('[data-m]')?.dataset.m; if (m) { $('#exMin').value = m; recalc(); } };
  $('#exKcal').oninput = () => {
    const v = $('#exKcal').value.trim();
    kcalEdited = v !== '' && decimal(v) !== estimate();
    recalc(false);
  };
  $('#exCancel').onclick = () => fill(null);

  el.querySelector('.card').onclick = async ev => {
    const b = ev.target.closest('.entry'); if (!b) return;
    fill(await db.get('exercise', b.dataset.id));
    $('#exForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  $('#exSave').onclick = async () => {
    const a = ACTIVITIES[act()], m = minutes(), kcal = decimal($('#exKcal').value);
    const name = a.met ? a.label.replace(/^\S+\s/, '') : $('#exName').value.trim();
    if (!name) { toast('Give the activity a name'); return; }
    if (m != null && (m <= 0 || m > 1440)) { toast('Enter the minutes (1–1440)'); return; }
    if (a.met && m == null) { toast('Enter how many minutes'); return; }
    const pace = a.pace ? paceSec() : null;
    if (a.pace && !pace && !kcalEdited) { toast(`Enter a pace between ${fmtPace(a.pace.min)} and ${fmtPace(a.pace.max)} per km`); return; }
    if (kcal == null || kcal > 5000) { toast('Enter the calories burned'); return; }
    await db.put('exercise', {
      id: editing?.id || uid(), date: editing?.date || date, created: editing?.created || Date.now(),
      activity: act(), name, level: a.met && !a.pace ? level : null, pace, met: metNow(),
      minutes: m, kcal: r0(kcal), kcalEdited: !a.met || kcalEdited,
      ...(editing?.source ? { source: editing.source, stravaId: editing.stravaId, stravaName: editing.stravaName } : {})
    });
    toast(editing ? 'Updated' : `Logged: ${r0(kcal)} kcal`);
    rerender();
  };
  $('#exDel').onclick = async () => {
    if (!editing || !confirm(`Delete ${editing.name}?`)) return;
    await db.del('exercise', editing.id); toast('Deleted'); rerender();
  };
}
