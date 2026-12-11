// Physio tab: a personal library of the exercises the physio prescribed, grouped by issue, current or past.
// It stores what the physio gave; it never suggests exercises. No pain or progress tracking.
//
// Pictures: the user's own photo, and/or an exercise from free-exercise-db (public domain,
// github.com/yuhonas/free-exercise-db). Only a slim index (js/vendor/free-exercise-db.json) is bundled; linking a card
// fetches that exercise's instructions and two pictures from GitHub once and stores them on the card, so cards work
// offline and are part of backups.
//
// Card: { id, name, issue, kind, dose, target, cues, notes, given, active, areas, photo, match, created, updated }
//   areas: keys from areas.js (body areas plus 'running'), used to pick workouts; missing on older cards (then guessed)
//   photo: base64 JPEG (no prefix) or null
//   match: { id, name, instructions: [..], images: [base64 JPEG, ..] } or null
import * as db from './db.js';
import { $, esc, uid, today, parseYmd, toast } from './util.js';
import { openSheet, closeSheets, resizeImage } from './sheets.js';
import { readPhysioSheet } from './claude.js';
import { BODY_AREAS, RUNNING, AREA_LABELS, loadIndex, guessAreas, areasOf } from './areas.js';
import { openWorkoutSetup } from './workout.js';

const FEDB = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/1932bd844ae839ec2d9bcdc95be43f49636ee0d4/exercises/';
const KINDS = { mobility: 'Mobility', strength: 'Strength', other: 'Other' };
const jpg = b64 => 'data:image/jpeg;base64,' + b64;
const thumbOf = c => c.photo || c.match?.images?.[0] || null;
const fmtDate = s => s ? parseYmd(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

let dbRows = []; // the database index, for guessing areas of cards saved before areas existed
loadIndex().then(r => dbRows = r).catch(() => {});

let showPast = false;
let rerender = () => {};
let cards = [];

// ---------- issues ----------
// The issue is free text, so "Back and shoulders", "back & shoulders " and "Back and Shoulders" must count as one.
const issueKey = s => String(s || 'General').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || 'general';
const issueKeys = () => new Set(cards.map(c => issueKey(c.issue)));
// Display name of an issue: the spelling on its most recently changed exercise.
function issueName(key) {
  const c = cards.filter(x => issueKey(x.issue) === key).sort((a, b) => (b.updated || b.created) - (a.updated || a.created))[0];
  return c?.issue?.trim() || 'General';
}
// A typed issue that matches an existing one (other than `except`) takes that issue's spelling.
function canonIssue(typed, except) {
  const t = String(typed || '').trim().replace(/\s+/g, ' ') || 'General', k = issueKey(t);
  return k !== except && issueKeys().has(k) ? issueName(k) : t;
}
// Existing issues as you type: the browser's own suggestion list doesn't show on Android, so this draws its own.
// On focus it lists all issues (matching ones first), so an AI-read issue can be swapped for an existing one.
function attachIssueSuggest(input) {
  if (input.dataset.suggest) return;
  input.dataset.suggest = '1';
  const box = document.createElement('div');
  box.className = 'suggest'; box.hidden = true; box.setAttribute('role', 'listbox');
  input.after(box);
  // Just focused: every issue except the one already in the field. While typing: issues containing what's typed.
  const show = () => {
    const q = input.value.trim() ? issueKey(input.value) : '', typing = !!input.dataset.typed;
    const opts = [...issueKeys()]
      .filter(k => k !== q && (!typing || k.includes(q)))
      .map(issueName).sort((a, b) => a.localeCompare(b)).slice(0, 8);
    box.innerHTML = opts.map(n => `<button type="button" role="option" data-v="${esc(n)}">${esc(n)}</button>`).join('');
    box.hidden = !opts.length;
  };
  // `typed` is reset only when the form opens or an issue is picked, never by focus alone: focus also fires when
  // the window regains focus, and redrawing the list then can move the option under a finger mid-tap.
  input.addEventListener('focus', () => { if (box.hidden) show(); });
  input.addEventListener('input', () => { input.dataset.typed = '1'; show(); });
  input.addEventListener('blur', () => setTimeout(() => box.hidden = true, 150));
  // pointerdown fires before the input loses focus, so the tap always lands.
  box.addEventListener('pointerdown', ev => {
    const b = ev.target.closest('[data-v]'); if (!b) return;
    ev.preventDefault();
    input.value = b.dataset.v; box.hidden = true; delete input.dataset.typed;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

// ---------- the list ----------
export async function renderPhysio(el) {
  rerender = () => renderPhysio(el);
  cards = await db.getAll('physio');
  const cur = cards.filter(c => c.active !== false), past = cards.filter(c => c.active === false);
  const shown = showPast ? past : cur;

  // One group per issue (spelling variants count as the same issue), most recently given first;
  // exercises within an issue in the order they were added.
  const groups = new Map(); // key -> { name, list }
  for (const c of [...shown].sort((a, b) => (b.given || '').localeCompare(a.given || '') || a.created - b.created)) {
    const k = issueKey(c.issue);
    if (!groups.has(k)) groups.set(k, { name: issueName(k), list: [] });
    groups.get(k).list.push(c);
  }
  for (const g of groups.values()) g.list.sort((a, b) => a.created - b.created);

  el.innerHTML = `
    <div class="seg" id="pFilter" style="margin-bottom:12px">
      <button type="button" class="chip ${showPast ? '' : 'on'}" data-past="0" aria-pressed="${!showPast}">Current · ${cur.length}</button>
      <button type="button" class="chip ${showPast ? 'on' : ''}" data-past="1" aria-pressed="${showPast}">Past · ${past.length}</button>
    </div>
    ${showPast ? '' : `<div class="pactions">
      ${cards.length ? '<button type="button" class="btn primary" id="pWorkout">🏃 Do a workout</button>' : ''}
      <button type="button" class="btn ${cards.length ? '' : 'primary'}" id="pImport">📄 Read a physio sheet</button></div>`}
    <div id="pGroups">${groups.size ? [...groups].map(([key, { name, list }]) => `
      <div class="card">
        <h3 class="pissue"><button type="button" class="pname" data-rename="${esc(key)}" aria-label="Rename issue ${esc(name)}">${esc(name)} <span aria-hidden="true">✏️</span></button>
          <button type="button" class="link small" data-move="${esc(key)}">${showPast ? 'Back to current' : 'Move to past'}</button></h3>
        ${list.map(c => `
          <button type="button" class="prow" data-id="${c.id}">
            ${thumbOf(c) ? `<img src="${jpg(thumbOf(c))}" alt="">` : '<span class="nothumb" aria-hidden="true">🤸</span>'}
            <span class="ptext"><b>${esc(c.name)}</b><small>${esc([c.dose, KINDS[c.kind]].filter(Boolean).join(' · '))}</small></span>
          </button>`).join('')}
      </div>`).join('') : `
      <div class="card center muted" style="padding:28px 10px">${showPast
        ? 'No past exercises.'
        : past.length ? 'No current exercises.<br>Tap <b>+</b> to add new ones from your physio.'
        : 'No physio exercises yet.<br>Tap <b>+</b> to add the ones your physio gave you.'}</div>`}
    </div>
    <p class="small muted center">Exercises as prescribed by your physio. Database pictures and general instructions from
      <a href="https://github.com/yuhonas/free-exercise-db" target="_blank" rel="noopener" style="color:var(--accent)">free-exercise-db</a> (public domain).</p>
    <button type="button" class="fab" id="pfab" aria-label="Add physio exercise">+</button>`;

  $('#pFilter').onclick = ev => {
    const b = ev.target.closest('[data-past]'); if (!b) return;
    showPast = b.dataset.past === '1'; rerender();
  };
  $('#pGroups').onclick = async ev => {
    const mv = ev.target.closest('[data-move]');
    if (mv) {
      const key = mv.dataset.move, issue = issueName(key), list = shown.filter(c => issueKey(c.issue) === key);
      if (!showPast && !confirm(`Move all ${list.length} exercise${list.length === 1 ? '' : 's'} for "${issue}" to past?`)) return;
      for (const c of list) await db.put('physio', { ...c, active: showPast, updated: Date.now() });
      toast(showPast ? `"${issue}" is current again` : `"${issue}" moved to past`);
      rerender(); return;
    }
    // Renaming changes the issue on all its exercises, current and past. Renaming to an existing issue merges them.
    const rn = ev.target.closest('[data-rename]');
    if (rn) {
      const key = rn.dataset.rename, old = issueName(key);
      const typed = prompt(`Rename "${old}" to… (use the name of another issue to merge them)`, old);
      if (typed == null || !typed.trim() || typed.trim() === old) return;
      const name = canonIssue(typed, key);
      const list = cards.filter(c => issueKey(c.issue) === key);
      for (const c of list) await db.put('physio', { ...c, issue: name, updated: Date.now() });
      toast(issueKey(name) !== key && issueKeys().has(issueKey(name)) ? `Merged into "${name}"` : `Renamed to "${name}"`);
      rerender(); return;
    }
    const row = ev.target.closest('.prow');
    if (row) openDetail(cards.find(c => c.id === row.dataset.id));
  };
  $('#pfab').onclick = () => openEdit(null);
  if ($('#pImport')) $('#pImport').onclick = openImport;
  if ($('#pWorkout')) $('#pWorkout').onclick = () => openWorkoutSetup(cards);
}

// Area chips: body areas, then the running mark. `on` is the list of selected keys.
const areaChips = on => Object.entries(AREA_LABELS).map(([k, v]) =>
  `<button type="button" class="chip ${k === RUNNING ? 'run' : ''} ${on.includes(k) ? 'on' : ''}" data-area="${k}" aria-pressed="${on.includes(k)}">${v}</button>`).join('');
const toggle = (list, k) => list.includes(k) ? list.filter(x => x !== k) : [...list, k];

// ---------- reading view ----------
let current = null;
function openDetail(c) {
  current = c;
  $('#pdTitle').textContent = c.name;
  const pics = [c.photo, ...(c.match?.images || [])].filter(Boolean);
  const cues = (c.cues || '').split('\n').map(s => s.trim()).filter(Boolean);
  $('#pdBody').innerHTML = `
    ${pics.length ? `<div class="ppics ${pics.length === 1 ? 'one' : ''}">${pics.map(p => `<img src="${jpg(p)}" alt="">`).join('')}</div>` : ''}
    <p class="small muted" style="margin:0 0 8px">${esc([c.issue, KINDS[c.kind], c.given && 'given ' + fmtDate(c.given), c.active === false && 'past'].filter(Boolean).join(' · '))}</p>
    ${c.dose ? `<div class="pdose">${esc(c.dose)}</div>` : ''}
    ${areasOf(c, dbRows).length ? `<p class="small muted" style="margin:6px 0 0">${areasOf(c, dbRows).map(a => esc(AREA_LABELS[a])).join(' · ')}</p>` : ''}
    ${c.target ? `<label class="lbl">Targets</label><p style="margin:0">${esc(c.target)}</p>` : ''}
    ${cues.length ? `<label class="lbl">How to do it</label><ul class="pcues">${cues.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
    ${c.notes ? `<label class="lbl">Notes</label><p style="margin:0;white-space:pre-wrap">${esc(c.notes)}</p>` : ''}
    ${c.match?.instructions?.length ? `
      <details class="pdb"><summary>General instructions for “${esc(c.match.name)}”</summary>
        <ol>${c.match.instructions.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
        <p class="small muted">From free-exercise-db (public domain). These are general gym instructions; your physio's tips come first.</p>
      </details>` : ''}`;
  openSheet('#sheetPhysio');
}
$('#pdEdit').onclick = () => openEdit(current);

// ---------- editor ----------
let edit = null; // working copy of the card being edited
function openEdit(c) {
  edit = c ? structuredClone(c) : { id: null, kind: 'mobility', given: today(), active: true, photo: null, match: null };
  $('#peTitle').textContent = c ? 'Edit exercise' : 'New exercise';
  $('#peName').value = edit.name || '';
  $('#peIssue').value = edit.issue || '';
  attachIssueSuggest($('#peIssue'));
  delete $('#peIssue').dataset.typed;
  $('#peDose').value = edit.dose || '';
  $('#peTarget').value = edit.target || '';
  $('#peCues').value = edit.cues || '';
  $('#peNotes').value = edit.notes || '';
  $('#peGiven').value = edit.given || '';
  $('#peGiven').max = today();
  $('#pePast').checked = edit.active === false;
  $('#peDelete').parentElement.hidden = !c;
  // Areas stay a live guess (following the name and picture) until the card has saved areas or the user taps one.
  areasTouched = Array.isArray(edit.areas);
  edit.areas = areasOf(edit, dbRows);
  renderKind(); renderAreas(); renderPhoto(); renderMatch();
  openSheet('#sheetPhysioEdit');
  if (!c) $('#peName').focus({ preventScroll: true });
}
function renderKind() {
  $('#peKind').innerHTML = Object.entries(KINDS).map(([k, v]) =>
    `<button type="button" class="chip ${edit.kind === k ? 'on' : ''}" data-kind="${k}" aria-pressed="${edit.kind === k}">${v}</button>`).join('');
}
$('#peKind').onclick = ev => { const k = ev.target.closest('[data-kind]')?.dataset.kind; if (k) { edit.kind = k; renderKind(); } };

let areasTouched = false;
function renderAreas() { $('#peAreas').innerHTML = areaChips(edit.areas); }
function reguessAreas() {
  if (areasTouched) return;
  edit.areas = guessAreas({ ...edit, name: $('#peName').value, target: $('#peTarget').value, issue: $('#peIssue').value }, dbRows);
  renderAreas();
}
$('#peAreas').onclick = ev => {
  const k = ev.target.closest('[data-area]')?.dataset.area; if (!k) return;
  areasTouched = true; edit.areas = toggle(edit.areas, k); renderAreas();
};
['#peName', '#peTarget', '#peIssue'].forEach(s => $(s).addEventListener('change', reguessAreas));

// Own photo: camera or gallery (Android offers both), shrunk to ~100 KB.
function renderPhoto() {
  $('#pePhoto').innerHTML = edit.photo
    ? `<div class="pown"><img src="${jpg(edit.photo)}" alt="Your photo"><button type="button" class="btn" id="pePhotoDel">Remove photo</button></div>`
    : `<button type="button" class="btn" id="pePhotoAdd" style="width:100%">📷 Add a photo</button>`;
}
$('#pePhoto').onclick = ev => {
  if (ev.target.closest('#pePhotoAdd')) $('#pePhotoFile').click();
  if (ev.target.closest('#pePhotoDel')) { edit.photo = null; renderPhoto(); }
};
$('#pePhotoFile').onchange = async ev => {
  const f = ev.target.files[0]; ev.target.value = '';
  if (!f) return;
  try { edit.photo = await resizeImage(f, 900, 0.75); renderPhoto(); }
  catch { toast('Could not read that photo'); }
};

// ---- picture from free-exercise-db ----
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const STOP = new Set(['the', 'and', 'with', 'on', 'of', 'a', 'to', 'in', 'for', 'your', 'oefening']);

// Best-effort word match on name (and a little on muscles). Rehab exercises often have no good match: that's fine.
function searchIndex(rows, q, n = 12) { return scoreIndex(rows, q).slice(0, n).map(x => x.r); }
// Scored hits, best first. `s` is the raw word score; `rank` also weighs equipment and name length.
function scoreIndex(rows, qText) {
  const q = norm(qText);
  const words = q.split(' ').filter(w => w.length > 1 && !STOP.has(w));
  if (!words.length) return [];
  return rows.map(r => {
    const name = ' ' + norm(r[1]) + ' ', muscles = norm(r[3]);
    let s = 0;
    for (const w of words) {
      if (name.includes(' ' + w + ' ')) s += 3;
      else if (name.includes(' ' + w)) s += 2;
      else if (name.includes(w)) s += 1;
      else if (muscles.includes(w)) s += 0.5;
    }
    // Rank home/body-weight versions above gym-equipment ones (unless asked for), and closer names above longer ones.
    const eq = norm(r[4]);
    let rank = s;
    if (s > 0 && eq && !['body only', 'other', 'none'].includes(eq) && !q.includes(eq.split(' ')[0])) rank -= 1.5;
    if (s > 0) rank -= 0.25 * Math.max(0, norm(r[1]).split(' ').length - words.length);
    return { r, s, rank };
  }).filter(x => x.s > 0).sort((a, b) => b.rank - a.rank || a.r[1].length - b.r[1].length);
}
function renderMatch() {
  if (edit.match) {
    $('#peMatch').innerHTML = `
      <div class="plinked">
        <div class="ppics">${edit.match.images.map(p => `<img src="${jpg(p)}" alt="">`).join('')}</div>
        <div class="spread"><b>${esc(edit.match.name)}</b><button type="button" class="link" id="peUnlink">Unlink</button></div>
      </div>`;
    return;
  }
  $('#peMatch').innerHTML = `
    <div class="keyrow"><input type="search" id="peFind" placeholder="Search, e.g. clam, bridge, calf stretch" autocomplete="off" enterkeyhint="search"></div>
    <p class="small muted" style="margin:6px 0 0">Optional. The database is gym-focused, so many physio exercises won't be in it.</p>
    <div id="peResults"></div>`;
  $('#peFind').value = $('#peName').value.trim();
  findTouched = false;
  if ($('#peFind').value) findMatches();
}
// The picture search follows the exercise name until the user types in the search field themselves.
let findTimer, findTouched = false;
const findSoon = () => { clearTimeout(findTimer); findTimer = setTimeout(findMatches, 250); };
$('#peName').addEventListener('input', () => {
  if (edit?.match || findTouched || !$('#peFind')) return;
  $('#peFind').value = $('#peName').value.trim(); findSoon();
});
$('#peMatch').addEventListener('input', ev => { if (ev.target.id === 'peFind') { findTouched = true; findSoon(); } });
$('#peMatch').addEventListener('keydown', ev => { if (ev.target.id === 'peFind' && ev.key === 'Enter') { ev.preventDefault(); findMatches(); } });
async function findMatches() {
  const out = $('#peResults'); if (!out) return;
  const q = $('#peFind').value;
  let rows;
  try { rows = await loadIndex(); } catch { out.innerHTML = '<p class="small muted">The exercise list could not load.</p>'; return; }
  const hits = searchIndex(rows, q);
  out.innerHTML = hits.length ? hits.map(r => `
    <button type="button" class="prow" data-fid="${esc(r[0])}" data-fname="${esc(r[1])}">
      <img src="${FEDB}${encodeURIComponent(r[0])}/0.jpg" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
      <span class="ptext"><b>${esc(r[1])}</b><small>${esc([r[2], r[3]].filter(Boolean).join(' · '))}</small></span>
    </button>`).join('')
    : (norm(q) ? '<p class="small muted">No match. Try another word, or add your own photo instead.</p>' : '');
}
$('#peMatch').addEventListener('click', async ev => {
  if (ev.target.closest('#peUnlink')) { edit.match = null; renderMatch(); reguessAreas(); return; }
  const b = ev.target.closest('[data-fid]'); if (!b) return;
  b.disabled = true;
  b.querySelector('small').innerHTML = '<span class="spinner"></span>Getting pictures…';
  try { edit.match = await fetchMatch(b.dataset.fid); renderMatch(); reguessAreas(); }
  catch { toast(navigator.onLine === false ? 'You are offline. Linking a picture needs internet.' : 'Could not get that exercise. Try again.'); findMatches(); }
});
// Fetches one exercise's details and pictures once, to keep on the card.
async function fetchMatch(id) {
  const base = FEDB + encodeURIComponent(id);
  const res = await fetch(base + '.json'); if (!res.ok) throw new Error(res.status);
  const ex = await res.json();
  const images = [];
  for (const path of (ex.images || []).slice(0, 2)) {
    const r = await fetch(FEDB + path.split('/').map(encodeURIComponent).join('/'));
    if (!r.ok) throw new Error(r.status);
    images.push(await resizeImage(await r.blob(), 600, 0.8));
  }
  return { id, name: ex.name || id, instructions: Array.isArray(ex.instructions) ? ex.instructions : [], images };
}

// ---- save / delete ----
$('#peSave').onclick = async () => {
  const name = $('#peName').value.trim();
  if (!name) { toast('Give the exercise a name'); $('#peName').focus(); return; }
  const given = $('#peGiven').value;
  if (given && given > today()) { toast('The date can\'t be in the future'); return; }
  const card = {
    ...edit, id: edit.id || uid(), name,
    issue: canonIssue($('#peIssue').value),
    dose: $('#peDose').value.trim(), target: $('#peTarget').value.trim(),
    cues: $('#peCues').value.trim(), notes: $('#peNotes').value.trim(),
    given, active: !$('#pePast').checked, areas: edit.areas,
    created: edit.created || Date.now(), updated: Date.now()
  };
  await db.put('physio', card);
  closeSheets();
  toast(edit.id ? 'Saved' : 'Added ✓');
  if (card.active === showPast) showPast = !card.active; // show the list the card ended up in
  rerender();
};
$('#peDelete').onclick = async () => {
  if (!confirm(`Delete "${edit.name}"? You can't undo this.`)) return;
  await db.del('physio', edit.id);
  closeSheets(); toast('Deleted'); rerender();
};

// ---------- read a physio sheet (step 8) ----------
// Photos of the sheet -> Claude transcribes the exercises -> the user checks every field -> cards are saved.
// Nothing is saved without the review. Database pictures are only suggestions; the user picks one (a wrong picture is worse than none).
let pages = [];   // base64 JPEGs, one per page
let found = null; // { issue, date, unreadable, exercises: [{ ..., hits: [[id, name, ...]], pick: id|null }], usage }
const MAX_PAGES = 4;

function openImport() {
  pages = []; found = null;
  $('#piReview').innerHTML = '';
  renderPages();
  openSheet('#sheetPhysioImport');
}
function renderPages() {
  $('#piPages').innerHTML = pages.map((p, i) => `
      <div class="pipage"><img src="${jpg(p)}" alt="Page ${i + 1}"><button type="button" data-delpage="${i}" aria-label="Remove page ${i + 1}">✕</button></div>`).join('') +
    (pages.length < MAX_PAGES ? `<button type="button" class="tile pipage-add" id="piAdd"><span aria-hidden="true">📷</span>${pages.length ? 'Add a page' : 'Photo of the sheet'}</button>` : '');
  $('#piRead').hidden = !pages.length;
  $('#piInfo').hidden = !pages.length;
}
$('#piPages').onclick = ev => {
  if (ev.target.closest('#piAdd')) { $('#piFile').click(); return; }
  const d = ev.target.closest('[data-delpage]');
  if (d) { pages.splice(+d.dataset.delpage, 1); renderPages(); }
};
$('#piFile').onchange = async ev => {
  const files = [...ev.target.files].slice(0, MAX_PAGES - pages.length); ev.target.value = '';
  for (const f of files) {
    // Text needs more detail than a food photo: 1568 px is the most Claude uses without shrinking it again.
    try { pages.push(await resizeImage(f, 1568, 0.85)); } catch { toast('Could not read that photo'); }
  }
  renderPages();
};

$('#piRead').onclick = async () => {
  if (!pages.length) return;
  const key = await db.getApiKey();
  if (!key) { toast('Add your Claude API key in Settings first.', 4000); return; }
  const btn = $('#piRead'); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>Reading the sheet…';
  $('#piReview').innerHTML = '';
  try {
    const r = await readPhysioSheet(key, pages);
    await db.addAiSpend(r.usage.cost);
    if (!r.exercises.length) throw new Error(r.unreadable || 'No exercises found on this sheet. Try a sharper photo with the whole page in view.');
    let rows = [];
    try { rows = await loadIndex(); } catch { /* no picture suggestions, the rest still works */ }
    for (const e of r.exercises) {
      const scored = rows.length ? scoreIndex(rows, e.englishName || e.name) : [];
      e.hits = scored.slice(0, 3).map(x => x.r);
      e.pick = null;
      e.keep = true;
      e.areas = e.areas.length ? e.areas : guessAreas(e, rows);
    }
    found = r;
    renderReview();
    $('#piReview').scrollIntoView({ block: 'start', behavior: 'smooth' });
  } catch (e) { toast(e.message, 5000); }
  finally { btn.disabled = false; btn.textContent = found ? '✨ Read again' : '✨ Read sheet'; }
};

const usd = c => c == null ? '?' : '$' + c.toFixed(c < 0.01 ? 4 : 3);
function renderReview() {
  const f = found;
  $('#piReview').innerHTML = `
    <h3 class="pihead">Check before saving</h3>
    <p class="small muted" style="margin:0 0 6px">Found ${f.exercises.length} exercise${f.exercises.length === 1 ? '' : 's'}.
      This cost about ${usd(f.usage.cost)} (${f.usage.seconds.toFixed(0)} s).</p>
    ${f.unreadable ? `<p class="small pwarn">⚠️ ${esc(f.unreadable)}</p>` : ''}
    <label class="lbl" for="piIssue">For which issue (all exercises below)</label>
    <input type="text" id="piIssue" autocomplete="off" value="${esc(f.issue)}" placeholder="e.g. Left knee">
    <label class="lbl" for="piGiven">Given on</label>
    <input type="date" id="piGiven" value="${esc(f.date && f.date <= today() ? f.date : today())}" max="${today()}">
    ${f.exercises.map((e, i) => `
      <div class="pirev ${e.keep ? '' : 'off'}" data-i="${i}">
        <label class="check" style="margin:0 0 6px"><input type="checkbox" data-keep ${e.keep ? 'checked' : ''}> <b>Exercise ${i + 1}</b></label>
        <div class="pifields">
          <label class="lbl">Name</label><input type="text" data-f="name" value="${esc(e.name)}" autocomplete="off">
          <label class="lbl">Type</label>
          <div class="seg">${Object.entries(KINDS).map(([k, v]) => `<button type="button" class="chip ${e.kind === k ? 'on' : ''}" data-kind="${k}" aria-pressed="${e.kind === k}">${v}</button>`).join('')}</div>
          <label class="lbl">Areas (for workouts)</label>
          <div class="seg">${areaChips(e.areas)}</div>
          <label class="lbl">Sets, reps, hold, how often</label><input type="text" data-f="dose" value="${esc(e.dose)}" autocomplete="off">
          <label class="lbl">What it targets</label><input type="text" data-f="target" value="${esc(e.target)}" autocomplete="off">
          <label class="lbl">How to do it (one tip per line)</label><textarea data-f="cues" rows="${Math.min(6, Math.max(2, e.cues.split('\n').length))}">${esc(e.cues)}</textarea>
          ${e.notes ? `<label class="lbl">Notes</label><textarea data-f="notes" rows="2">${esc(e.notes)}</textarea>` : ''}
          <label class="lbl">Picture from the exercise database${e.englishName ? ` <span class="muted">· “${esc(e.englishName)}”</span>` : ''}</label>
          <div class="pihits">
            <button type="button" class="pihit none ${e.pick ? '' : 'on'}" data-pick="" aria-pressed="${!e.pick}">None</button>
            ${e.hits.map(h => `<button type="button" class="pihit ${e.pick === h[0] ? 'on' : ''}" data-pick="${esc(h[0])}" aria-pressed="${e.pick === h[0]}" title="${esc(h[1])}">
              <img src="${FEDB}${encodeURIComponent(h[0])}/0.jpg" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><small>${esc(h[1])}</small></button>`).join('')}
          </div>
        </div>
      </div>`).join('')}
    <div class="row"><button type="button" class="btn primary" id="piSave">Save ${f.exercises.length} exercise${f.exercises.length === 1 ? '' : 's'}</button></div>
    <p class="small muted center">You can add your own photo to each exercise afterwards.</p>`;
  attachIssueSuggest($('#piIssue'));
}
// Keeps the review's typed values in `found` so re-rendering (e.g. a type chip) doesn't lose edits.
function syncReview() {
  if (!found) return;
  document.querySelectorAll('#piReview .pirev').forEach(el => {
    const e = found.exercises[el.dataset.i];
    el.querySelectorAll('[data-f]').forEach(inp => e[inp.dataset.f] = inp.value.trim());
  });
  found.issue = $('#piIssue')?.value.trim() ?? found.issue;
  const g = $('#piGiven')?.value; if (g) found.date = g;
}
const keptCount = () => found.exercises.filter(e => e.keep).length;
$('#piReview').addEventListener('click', ev => {
  const box = ev.target.closest('.pirev');
  if (ev.target.closest('#piSave')) { saveImport(); return; }
  if (!box) return;
  const e = found.exercises[box.dataset.i];
  const kind = ev.target.closest('[data-kind]')?.dataset.kind;
  const pick = ev.target.closest('[data-pick]');
  const area = ev.target.closest('[data-area]');
  if (area) {
    const k = area.dataset.area, on = !e.areas.includes(k);
    e.areas = toggle(e.areas, k);
    area.classList.toggle('on', on); area.setAttribute('aria-pressed', on);
    return;
  }
  if (kind || pick) {
    syncReview();
    if (kind) e.kind = kind; else e.pick = pick.dataset.pick || null;
    const y = window.scrollY, st = $('#sheetPhysioImport').scrollTop;
    renderReview();
    $('#sheetPhysioImport').scrollTop = st; window.scrollTo(0, y);
  }
});
$('#piReview').addEventListener('change', ev => {
  if (!ev.target.matches('[data-keep]')) return;
  const box = ev.target.closest('.pirev');
  found.exercises[box.dataset.i].keep = ev.target.checked;
  box.classList.toggle('off', !ev.target.checked);
  const n = keptCount();
  $('#piSave').textContent = n ? `Save ${n} exercise${n === 1 ? '' : 's'}` : 'Nothing selected';
  $('#piSave').disabled = !n;
});

async function saveImport() {
  syncReview();
  const keep = found.exercises.filter(e => e.keep);
  if (!keep.length) return;
  if (keep.some(e => !e.name)) { toast('Every exercise needs a name'); return; }
  const btn = $('#piSave'); btn.disabled = true;
  const issue = canonIssue(found.issue), given = found.date && found.date <= today() ? found.date : today();
  let noPic = 0, i = 0;
  const now = Date.now();
  for (const e of keep) {
    i++;
    btn.innerHTML = `<span class="spinner"></span>Saving ${i} of ${keep.length}…`;
    let match = null;
    if (e.pick) {
      try { match = await fetchMatch(e.pick); } catch { noPic++; }
    }
    await db.put('physio', {
      id: uid(), name: e.name, issue, kind: e.kind, dose: e.dose, target: e.target, cues: e.cues, notes: e.notes || '',
      given, active: true, areas: e.areas, photo: null, match, created: now + i, updated: now + i, source: 'sheet'
    });
  }
  closeSheets();
  toast(`Saved ${keep.length} exercise${keep.length === 1 ? '' : 's'} ✓` + (noPic ? ` (${noPic} without picture: no internet?)` : ''), 3500);
  showPast = false;
  rerender();
}
