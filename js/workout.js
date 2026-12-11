// Random workout from the user's own physio cards (current and past). It only draws from exercises the user saved;
// it never adds or suggests exercises.
// Setup (sheet): pick areas and how many -> Start -> one card at a time, swipe it away (or tap Done) for the next ->
// done screen that can log the time on the Exercise tab.
import * as db from './db.js';
import { $, esc, r0, uid, today, toast } from './util.js';
import { openSheet, closeSheets } from './sheets.js';
import { BODY_AREAS, RUNNING, AREA_LABELS, loadIndex, areasOf } from './areas.js';
import { ACTIVITIES } from './exercise.js';

const jpg = b64 => 'data:image/jpeg;base64,' + b64;
const PREFS = 'workoutPrefs';
const MAX_N = 15;

// ---------- setup ----------
let all = [];          // cards with .areas filled in (stored or guessed)
let sel = [];          // selected area keys; none = everything
let n = 5;
const poolOf = () => sel.length ? all.filter(c => c.areas.some(a => sel.includes(a))) : all;

export async function openWorkoutSetup(cards) {
  let rows = [];
  try { rows = await loadIndex(); } catch { /* guesses from words only */ }
  all = cards.map(c => ({ ...c, areas: areasOf(c, rows) }));
  const p = (await db.get('kv', PREFS))?.value;
  sel = p?.areas ?? [RUNNING]; n = p?.n ?? 5;
  sel = sel.filter(k => all.some(c => c.areas.includes(k)));
  renderSetup();
  openSheet('#sheetWorkout');
}

function renderSetup() {
  const count = k => all.filter(c => c.areas.includes(k)).length;
  const keys = [RUNNING, ...Object.keys(BODY_AREAS)].filter(k => k === RUNNING || count(k));
  $('#woAreas').innerHTML = keys.map(k => {
    const on = sel.includes(k), c = count(k);
    return `<button type="button" class="chip ${k === RUNNING ? 'run' : ''} ${on ? 'on' : ''}" data-area="${k}" aria-pressed="${on}" ${c ? '' : 'disabled'}>${AREA_LABELS[k]} · ${c}</button>`;
  }).join('');
  $('#woRunHint').hidden = count(RUNNING) > 0;
  const pool = poolOf().length;
  const shown = Math.min(n, pool);
  $('#woN').textContent = shown;
  $('#woLess').disabled = shown <= 1;
  $('#woMore').disabled = shown >= Math.min(pool, MAX_N);
  $('#woPool').textContent = sel.length
    ? `${pool} exercise${pool === 1 ? '' : 's'} match${pool === 1 ? 'es' : ''} what you picked.`
    : `Nothing picked, so all ${pool} exercises can come up.`;
  $('#woStart').disabled = !pool;
}
$('#woAreas').onclick = ev => {
  const k = ev.target.closest('[data-area]')?.dataset.area; if (!k) return;
  sel = sel.includes(k) ? sel.filter(x => x !== k) : [...sel, k];
  renderSetup();
};
$('#woLess').onclick = () => { n = Math.max(1, Math.min(n, poolOf().length) - 1); renderSetup(); };
$('#woMore').onclick = () => { n = Math.min(MAX_N, poolOf().length, n + 1); renderSetup(); };
$('#woStart').onclick = async () => {
  const pool = poolOf();
  if (!pool.length) return;
  await db.put('kv', { key: PREFS, value: { areas: sel, n } });
  // Fisher-Yates shuffle, then the first n.
  const list = [...pool];
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  closeSheets();
  start(list.slice(0, Math.min(n, list.length)));
};

// ---------- the workout ----------
let list = [], at = 0, started = 0, clock = null, flip = null, wake = null, finished = false;
const W = () => $('#workout');
const mmss = ms => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

async function keepAwake() {
  try { wake = await navigator.wakeLock?.request('screen'); } catch { wake = null; }
}
document.addEventListener('visibilitychange', () => { if (!W().hidden && !finished && document.visibilityState === 'visible') keepAwake(); });

function start(chosen) {
  list = chosen; at = 0; finished = false; started = Date.now();
  W().hidden = false;
  document.body.classList.add('noscroll');
  $('#woBottom').hidden = false;
  clearInterval(clock);
  clock = setInterval(() => { $('#woTime').textContent = mmss(Date.now() - started); }, 1000);
  $('#woTime').textContent = '0:00';
  keepAwake();
  show();
}
function stop() {
  clearInterval(clock); clearInterval(flip);
  wake?.release?.().catch(() => {}); wake = null;
  W().hidden = true;
  document.body.classList.remove('noscroll');
}

function cardHtml(c, i) {
  // Own photo if there is one; otherwise the database's start and end positions, shown in turn.
  const pics = c.photo ? [c.photo] : (c.match?.images || []);
  const cues = (c.cues || '').split('\n').map(s => s.trim()).filter(Boolean);
  return `
    <article class="wocard" data-i="${i}">
      ${pics.length ? `<div class="wopic">${pics.map((p, k) => `<img src="${jpg(p)}" alt="" class="${k ? '' : 'on'}" draggable="false">`).join('')}</div>`
        : '<div class="wopic none" aria-hidden="true">🤸</div>'}
      <div class="wobody">
        <h2>${esc(c.name)}</h2>
        ${c.dose ? `<div class="pdose">${esc(c.dose)}</div>` : ''}
        ${cues.length ? `<ul class="pcues">${cues.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
        ${c.notes ? `<p class="small muted" style="white-space:pre-wrap">${esc(c.notes)}</p>` : ''}
      </div>
    </article>`;
}

function show() {
  clearInterval(flip);
  $('#woProg').textContent = `${at + 1} of ${list.length}`;
  $('#woPrev').disabled = at === 0;
  $('#woDone').textContent = at === list.length - 1 ? 'Finish ✓' : 'Done ✓';
  // The next card sits underneath, so swiping the top one away reveals it.
  $('#woStack').innerHTML = (list[at + 1] ? cardHtml(list[at + 1], at + 1).replace('class="wocard"', 'class="wocard under"') : '') + cardHtml(list[at], at);
  const top = $('#woStack .wocard:last-child');
  const imgs = top.querySelectorAll('.wopic img');
  if (imgs.length > 1) {
    let k = 0;
    flip = setInterval(() => { imgs[k].classList.remove('on'); k = (k + 1) % imgs.length; imgs[k].classList.add('on'); }, 1400);
  }
  swipeable(top);
}

function next() {
  if (at < list.length - 1) { at++; show(); } else done();
}
function flyOut(card, dir) {
  card.style.transition = 'transform .25s ease-in, opacity .25s ease-in';
  card.style.transform = `translateX(${dir * 120}vw) rotate(${dir * 18}deg)`;
  card.style.opacity = '0';
  const under = $('#woStack .wocard.under'); if (under) under.classList.add('rise');
  setTimeout(next, 230);
}

// Horizontal drag moves the card; far or fast enough throws it off screen. Vertical drags scroll the card (touch-action: pan-y).
function swipeable(card) {
  let x0 = null, y0 = 0, t0 = 0, dx = 0, dragging = false;
  card.addEventListener('pointerdown', ev => {
    if (ev.button > 0) return;
    x0 = ev.clientX; y0 = ev.clientY; t0 = performance.now(); dx = 0; dragging = false;
  });
  card.addEventListener('pointermove', ev => {
    if (x0 == null) return;
    dx = ev.clientX - x0;
    if (!dragging) {
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(ev.clientY - y0)) return;
      dragging = true; card.setPointerCapture(ev.pointerId); card.style.transition = 'none';
    }
    card.style.transform = `translateX(${dx}px) rotate(${dx / 22}deg)`;
  });
  const end = () => {
    if (x0 == null) return;
    x0 = null;
    if (!dragging) return;
    const fast = Math.abs(dx) / (performance.now() - t0) > 0.6;
    if (Math.abs(dx) > card.offsetWidth * 0.3 || (fast && Math.abs(dx) > 40)) flyOut(card, Math.sign(dx));
    else { card.style.transition = 'transform .2s ease-out'; card.style.transform = ''; }
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', () => { if (x0 == null) return; dx = 0; end(); });
}

$('#woDone').onclick = () => { const c = $('#woStack .wocard:last-child'); if (c) flyOut(c, 1); };
$('#woPrev').onclick = () => { if (at > 0) { at--; show(); } };
$('#woQuit').onclick = () => {
  if (!finished && at > 0 && !confirm('Stop this workout?')) return;
  stop();
};
window.addEventListener('hashchange', () => { if (!W().hidden) stop(); });

// ---------- done ----------
async function done() {
  finished = true;
  clearInterval(clock); clearInterval(flip);
  wake?.release?.().catch(() => {}); wake = null;
  const ms = Date.now() - started, minutes = Math.max(1, Math.round(ms / 60000));
  $('#woTime').textContent = mmss(ms);
  const kg = (await db.latestWeight())?.kg ?? null;
  const met = ACTIVITIES.physio.met[1];
  $('#woProg').textContent = 'Done';
  $('#woBottom').hidden = true;
  $('#woStack').innerHTML = `
    <div class="wodone">
      <div class="wobig" aria-hidden="true">🎉</div>
      <h2>Workout done</h2>
      <p class="muted">${list.length} exercise${list.length === 1 ? '' : 's'} in ${mmss(ms)}</p>
      <label class="lbl" for="woMin">Minutes to log</label>
      <input type="number" id="woMin" inputmode="numeric" min="1" max="600" value="${minutes}">
      <p class="small muted" id="woKcal"></p>
      <div class="row"><button type="button" class="btn primary" id="woLog">Add to Exercise log</button></div>
      <div class="row"><button type="button" class="btn" id="woClose">Close without logging</button></div>
    </div>`;
  const mins = () => { const v = +$('#woMin').value; return v >= 1 && v <= 600 ? Math.round(v) : null; };
  const kcal = m => kg ? Math.round(met * kg * m / 60) : 0;
  const upd = () => {
    const m = mins();
    $('#woKcal').textContent = !m ? 'Enter 1–600 minutes.' : kg ? `About ${kcal(m)} kcal (physio / home exercises, light; an estimate).` : 'Log your weight to get a calorie estimate.';
    $('#woLog').disabled = !m;
  };
  $('#woMin').oninput = upd; upd();
  $('#woClose').onclick = stop;
  $('#woLog').onclick = async () => {
    const m = mins(); if (!m) return;
    await db.put('exercise', {
      id: uid(), date: today(), created: Date.now(), activity: 'physio', name: 'Physio workout',
      level: 1, pace: null, met, minutes: m, kcal: r0(kcal(m)), kcalEdited: false
    });
    stop();
    toast(kg ? `Logged: ${kcal(m)} kcal` : 'Logged');
  };
}
