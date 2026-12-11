// Physio tab: a personal library of the exercises the physio prescribed, grouped by issue, current or past.
// It stores what the physio gave; it never suggests exercises. No pain or progress tracking.
//
// Pictures: the user's own photo, and/or an exercise from free-exercise-db (public domain,
// github.com/yuhonas/free-exercise-db). Only a slim index (js/vendor/free-exercise-db.json) is bundled; linking a card
// fetches that exercise's instructions and two pictures from GitHub once and stores them on the card, so cards work
// offline and are part of backups.
//
// Card: { id, name, issue, kind, dose, target, cues, notes, given, active, photo, match, created, updated }
//   photo: base64 JPEG (no prefix) or null
//   match: { id, name, instructions: [..], images: [base64 JPEG, ..] } or null
import * as db from './db.js';
import { $, esc, uid, today, parseYmd, toast } from './util.js';
import { openSheet, closeSheets, resizeImage } from './sheets.js';

const FEDB = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/1932bd844ae839ec2d9bcdc95be43f49636ee0d4/exercises/';
const KINDS = { mobility: 'Mobility', strength: 'Strength', other: 'Other' };
const jpg = b64 => 'data:image/jpeg;base64,' + b64;
const thumbOf = c => c.photo || c.match?.images?.[0] || null;
const fmtDate = s => s ? parseYmd(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

let showPast = false;
let rerender = () => {};
let cards = [];

// ---------- the list ----------
export async function renderPhysio(el) {
  rerender = () => renderPhysio(el);
  cards = await db.getAll('physio');
  const cur = cards.filter(c => c.active !== false), past = cards.filter(c => c.active === false);
  const shown = showPast ? past : cur;

  // Issues, most recently given first; exercises within an issue in the order they were added.
  const groups = new Map();
  for (const c of [...shown].sort((a, b) => (b.given || '').localeCompare(a.given || '') || a.created - b.created)) {
    const k = c.issue || 'General';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  for (const list of groups.values()) list.sort((a, b) => a.created - b.created);

  el.innerHTML = `
    <div class="seg" id="pFilter" style="margin-bottom:12px">
      <button type="button" class="chip ${showPast ? '' : 'on'}" data-past="0" aria-pressed="${!showPast}">Current · ${cur.length}</button>
      <button type="button" class="chip ${showPast ? 'on' : ''}" data-past="1" aria-pressed="${showPast}">Past · ${past.length}</button>
    </div>
    <div id="pGroups">${groups.size ? [...groups].map(([issue, list]) => `
      <div class="card">
        <h3 class="pissue"><span>${esc(issue)}</span>
          <button type="button" class="link small" data-move="${esc(issue)}">${showPast ? 'Back to current' : 'Move to past'}</button></h3>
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
      const issue = mv.dataset.move, list = shown.filter(c => (c.issue || 'General') === issue);
      if (!showPast && !confirm(`Move all ${list.length} exercise${list.length === 1 ? '' : 's'} for "${issue}" to past?`)) return;
      for (const c of list) await db.put('physio', { ...c, active: showPast, updated: Date.now() });
      toast(showPast ? `"${issue}" is current again` : `"${issue}" moved to past`);
      rerender(); return;
    }
    const row = ev.target.closest('.prow');
    if (row) openDetail(cards.find(c => c.id === row.dataset.id));
  };
  $('#pfab').onclick = () => openEdit(null);
}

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
  $('#peIssues').innerHTML = [...new Set(cards.map(x => x.issue).filter(Boolean))].map(i => `<option value="${esc(i)}">`).join('');
  $('#peDose').value = edit.dose || '';
  $('#peTarget').value = edit.target || '';
  $('#peCues').value = edit.cues || '';
  $('#peNotes').value = edit.notes || '';
  $('#peGiven').value = edit.given || '';
  $('#peGiven').max = today();
  $('#pePast').checked = edit.active === false;
  $('#peDelete').parentElement.hidden = !c;
  renderKind(); renderPhoto(); renderMatch();
  openSheet('#sheetPhysioEdit');
  if (!c) $('#peName').focus({ preventScroll: true });
}
function renderKind() {
  $('#peKind').innerHTML = Object.entries(KINDS).map(([k, v]) =>
    `<button type="button" class="chip ${edit.kind === k ? 'on' : ''}" data-kind="${k}" aria-pressed="${edit.kind === k}">${v}</button>`).join('');
}
$('#peKind').onclick = ev => { const k = ev.target.closest('[data-kind]')?.dataset.kind; if (k) { edit.kind = k; renderKind(); } };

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
let indexLoad = null;
const loadIndex = () => indexLoad ??= fetch('./js/vendor/free-exercise-db.json').then(r => r.json())
  .catch(e => { indexLoad = null; throw e; });
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const STOP = new Set(['the', 'and', 'with', 'on', 'of', 'a', 'to', 'in', 'for', 'your', 'oefening']);

// Best-effort word match on name (and a little on muscles). Rehab exercises often have no good match: that's fine.
function searchIndex(rows, q) {
  const words = norm(q).split(' ').filter(w => w.length > 1 && !STOP.has(w));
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
    return { r, s };
  }).filter(x => x.s > 0).sort((a, b) => b.s - a.s || a.r[1].length - b.r[1].length).slice(0, 12).map(x => x.r);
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
  if (ev.target.closest('#peUnlink')) { edit.match = null; renderMatch(); return; }
  const b = ev.target.closest('[data-fid]'); if (!b) return;
  b.disabled = true;
  b.querySelector('small').innerHTML = '<span class="spinner"></span>Getting pictures…';
  try { edit.match = await fetchMatch(b.dataset.fid); renderMatch(); }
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
    issue: $('#peIssue').value.trim() || 'General',
    dose: $('#peDose').value.trim(), target: $('#peTarget').value.trim(),
    cues: $('#peCues').value.trim(), notes: $('#peNotes').value.trim(),
    given, active: !$('#pePast').checked,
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
