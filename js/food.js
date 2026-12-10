// Food tab: the calorie counter draft (docs/draft-review.md) reworked to use the shared database, with Open Food Facts
// product search and manual entry next to the AI estimate. Items are stored at a 1x portion; an entry's `factor` is
// the portion actually eaten.
import * as db from './db.js';
import { $, esc, r0, uid, today, addDays, parseYmd, sumItems, entryTotals, toast } from './util.js';
import { calcTarget } from './target.js';
import { estimateMeal } from './claude.js';
import { searchProducts, productByCode, itemFrom } from './off.js';

const MEALS = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' };
const FACTORS = [0.5, 0.75, 1, 1.25, 1.5, 2];

// Days back from today. Kept as an offset so the tab follows the calendar when the app is reopened the next day.
let dayOffset = 0;
const viewDate = () => addDays(today(), dayOffset);
let rerender = () => {};   // set by renderFood: redraws the Food view after a save

function mealForNow() {
  const h = new Date().getHours() + new Date().getMinutes() / 60;
  if (h < 10.5) return 'breakfast';
  if (h < 14.5) return 'lunch';
  if (h >= 17 && h < 21.5) return 'dinner';
  return 'snack';
}
function dateLabel(s) {
  const t = today();
  if (s === t) return 'Today';
  if (s === addDays(t, -1)) return 'Yesterday';
  return parseYmd(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}
const addTotals = (a, t) => ({ kcal: a.kcal + t.kcal, p: a.p + t.p, c: a.c + t.c, f: a.f + t.f });
const ZERO = { kcal: 0, p: 0, c: 0, f: 0 };
const decimal = s => { s = String(s ?? '').trim().replace(',', '.'); return /^\d+(\.\d+)?$/.test(s) ? +s : null; };
// An item's amount is in `grams`, which holds ml when unit is 'ml' (drinks). Older items have no unit: grams.
const unitOf = i => i.unit === 'ml' ? 'ml' : 'g';
const cleanItem = i => ({ name: i.name, grams: r0(i.grams), ...(i.unit === 'ml' ? { unit: 'ml' } : {}), kcal: r0(i.kcal), p: +(+i.p || 0).toFixed(1), c: +(+i.c || 0).toFixed(1), f: +(+i.f || 0).toFixed(1) });

// ---------- the view ----------
export async function renderFood(el) {
  rerender = () => renderFood(el);
  const date = viewDate();
  const [settings, food, exercise, lw] = await Promise.all([
    db.getSettings(), db.byDate('food', date), db.byDate('exercise', date), db.latestWeight()
  ]);
  const calc = calcTarget(settings.profile, lw?.kg);
  const tot = food.map(entryTotals).reduce(addTotals, ZERO);
  const earned = exercise.reduce((a, e) => a + (+e.kcal || 0), 0) * settings.eatBack;

  let head;
  if (calc.ok) {
    const allowed = calc.kcal + earned, left = allowed - tot.kcal;
    head = `
      <div class="spread"><div><span class="big">${r0(tot.kcal)}</span> <span class="muted">/ ${r0(allowed)} kcal</span></div>
      <div class="muted">${left >= 0 ? r0(left) + ' left' : r0(-left) + ' over'}</div></div>
      <div class="bar ${left < 0 ? 'over' : ''}"><div style="width:${Math.min(100, tot.kcal / allowed * 100)}%"></div></div>
      ${earned ? `<p class="small muted" style="margin:-4px 0 10px">Target ${r0(calc.kcal)} + exercise ${r0(earned)}</p>` : ''}`;
  } else {
    head = `<div><span class="big">${r0(tot.kcal)}</span> <span class="muted">kcal</span></div>
      <p class="small muted">No target yet. <a href="#settings" style="color:var(--accent)">Fill in your profile</a> to see what's left.</p>`;
  }

  el.innerHTML = `
    <div class="datenav">
      <button type="button" class="iconbtn" id="prevDay" aria-label="Previous day">‹</button>
      <span>${dateLabel(date)}</span>
      <button type="button" class="iconbtn" id="nextDay" aria-label="Next day" ${dayOffset >= 0 ? 'disabled' : ''}>›</button>
    </div>
    <div class="card">
      ${head}
      <div class="macros">
        <div><b>${r0(tot.p)} g</b><span class="small muted"><span class="dot" style="background:var(--p)"></span>Protein</span></div>
        <div><b>${r0(tot.c)} g</b><span class="small muted"><span class="dot" style="background:var(--c)"></span>Carbs</span></div>
        <div><b>${r0(tot.f)} g</b><span class="small muted"><span class="dot" style="background:var(--f)"></span>Fat</span></div>
      </div>
    </div>
    <div id="meals">${food.length ? Object.keys(MEALS).map(m => {
      const es = food.filter(e => e.meal === m).sort((a, b) => a.created - b.created);
      if (!es.length) return '';
      const mk = es.reduce((a, e) => a + entryTotals(e).kcal, 0);
      return `<div class="card meal"><h3><span>${MEALS[m]}</span><span>${r0(mk)} kcal</span></h3>` +
        es.map(e => `<button type="button" class="entry" data-id="${e.id}"><span>${esc(e.name)}${e.factor && e.factor !== 1 ? ` <span class="muted small">×${e.factor}</span>` : ''}</span><b>${r0(entryTotals(e).kcal)}</b></button>`).join('') +
        `</div>`;
    }).join('') : `<div class="card center muted" style="padding:28px 10px">Nothing logged ${dayOffset ? 'on this day' : 'yet today'}.<br>Tap <b>+</b> to add food.</div>`}</div>
    <button type="button" class="fab" id="fab" aria-label="Add food">+</button>`;

  $('#prevDay').onclick = () => { dayOffset--; rerender(); };
  $('#nextDay').onclick = () => { if (dayOffset < 0) { dayOffset++; rerender(); } };
  $('#fab').onclick = () => openAdd(null);
  $('#meals').onclick = async ev => {
    const b = ev.target.closest('.entry'); if (!b) return;
    const e = await db.get('food', b.dataset.id); if (!e) return;
    draft = { editingId: e.id, date: e.date, created: e.created, name: e.name, items: structuredClone(e.items), factor: e.factor || 1, meal: e.meal, image: null, text: '' };
    openResult();
  };
}

// ---------- sheets ----------
function openSheet(id) {
  stopScan();
  document.querySelectorAll('.sheet.open').forEach(s => s.classList.remove('open'));
  $('#overlay').classList.add('open');
  $(id).classList.add('open');
  $(id).scrollTop = 0;
}
export function closeSheets() {
  stopScan();
  document.querySelectorAll('.sheet.open').forEach(s => s.classList.remove('open'));
  $('#overlay').classList.remove('open');
}
$('#overlay').onclick = closeSheets;
document.querySelectorAll('[data-close]').forEach(b => b.onclick = closeSheets);
window.addEventListener('hashchange', closeSheets);

// ---------- add sheet ----------
let image = null;      // base64 JPEG of the chosen photo, without prefix
let draft = null;      // the entry being checked in the result sheet
let appending = false; // add sheet opened from "+ Add another item": results go into the current draft
let products = [];     // last Open Food Facts results

async function openAdd(into) {
  appending = !!into;
  image = null; products = [];
  $('#preview').style.display = 'none';
  $('#fq').value = '';
  $('#offResults').innerHTML = '';
  $('#manualBox').hidden = true;
  recentOpen = false;
  $('#addTitle').textContent = appending ? 'Add an item' : 'Add food';
  await renderQuick();
  openSheet('#sheetAdd');
}

// Favourites and recent meals, filtered by what's typed. One tap logs them without searching or AI.
// Recent is folded away until tapped, but opens by itself while typing if something matches.
let allFood = [], favs = [], recentOpen = false;
async function renderQuick() {
  [allFood, favs] = await Promise.all([db.getAll('food'), db.getAll('favourites')]);
  const q = $('#fq').value.trim().toLowerCase();
  const fs = favs.filter(f => !q || f.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  const seen = new Set(favs.map(f => f.name.toLowerCase()));
  const recent = [];
  for (const e of allFood.sort((a, b) => b.created - a.created)) {
    const k = e.name.toLowerCase();
    if (seen.has(k)) continue; seen.add(k);
    if (!q || k.includes(q)) recent.push(e);
    if (recent.length >= 10) break;
  }
  let h = '';
  if (fs.length) h += `<label class="lbl">⭐ Favourites</label><div class="chips">${fs.map(f => `<button type="button" class="chip" data-fav="${f.id}">${esc(f.name)} · ${r0(sumItems(f.items).kcal)}</button>`).join('')}</div>`;
  if (recent.length) {
    const open = recentOpen || !!q;
    h += `<button type="button" class="link" id="recentToggle" aria-expanded="${open}">🕘 Recent ${open ? '▾' : '›'}</button>`;
    if (open) h += `<div class="chips recent" style="margin-top:8px">${recent.map(e => `<button type="button" class="chip" data-recent="${e.id}">${esc(e.name)} · ${r0(entryTotals(e).kcal)}</button>`).join('')}</div>`;
  }
  $('#quick').innerHTML = h;
}
$('#fq').addEventListener('input', renderQuick);
// Enter (the keyboard's search key) searches Open Food Facts.
$('#fqForm').addEventListener('submit', ev => { ev.preventDefault(); $('#fq').blur(); searchOff(); });

$('#quick').onclick = ev => {
  if (ev.target.closest('#recentToggle')) { recentOpen = !recentOpen; renderQuick(); return; }
  const b = ev.target.closest('.chip'); if (!b) return;
  let name, items, factor = 1, favId;
  if (b.dataset.fav) { const f = favs.find(x => x.id === b.dataset.fav); ({ name, items } = f); favId = f.id; }
  else { const e = allFood.find(x => x.id === b.dataset.recent); ({ name, items } = e); factor = e.factor || 1; }
  if (appending) { addItems(items.map(i => scale(i, factor))); return; }
  draft = { name, items: structuredClone(items), factor, meal: mealForNow(), image: null, text: '', favId };
  openResult();
};

// Puts items into the draft being checked. The draft's portion factor is applied to its current items first,
// so a product added in grams counts exactly as entered.
function addItems(items) {
  if (draft.factor !== 1) { draft.items = draft.items.map(i => scale(i, draft.factor)); draft.factor = 1; }
  draft.items.push(...items);
  openResult(true);
}
function scale(i, k) {
  return { ...i, grams: r0(i.grams * k), kcal: r0(i.kcal * k), p: +(i.p * k).toFixed(1), c: +(i.c * k).toFixed(1), f: +(i.f * k).toFixed(1) };
}

// ---- Open Food Facts ----
let searching = false;
async function searchOff() {
  const q = $('#fq').value.trim();
  if (q.length < 2) { toast('Type a product name first'); return; }
  if (searching) return;
  searching = true;
  $('#manualBox').hidden = true;
  $('#offResults').innerHTML = '<p class="small muted"><span class="spinner"></span>Searching products…</p>';
  $('#offResults').scrollIntoView({ block: 'start', behavior: 'smooth' });
  try {
    products = await searchProducts(q);
    renderProducts();
  } catch (e) { $('#offResults').innerHTML = `<p class="small muted">${esc(e.message)}</p>` + MANUAL_LINK; }
  finally { searching = false; }
}
// Manual entry is offered under search and barcode results, for when the product isn't there.
const MANUAL_LINK = '<button type="button" class="link" data-manual>✍️ Not listed? Enter it manually</button>';
function openManual() {
  const box = $('#manualBox'); box.hidden = false;
  $('#mName').value = $('#fq').value.trim(); ['#mKcal', '#mP', '#mC', '#mF'].forEach(s => $(s).value = '');
  box.scrollIntoView({ block: 'center', behavior: 'smooth' });
  $('#mKcal').focus({ preventScroll: true });
}

// ---- barcode scan ----
// Uses Chrome's own BarcodeDetector when it reads shop barcodes. Otherwise it loads the bundled reader in js/vendor
// (barcode-detector + zxing-wasm, MIT) on first use; the service worker caches it, so it works offline too.
// Camera frames stay on the phone; only the barcode number is sent to Open Food Facts.
const SHOP_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
let scanStream = null, scanTimer = null, looking = false, detecting = false, fallbackLoad = null;
function loadFallback() {
  fallbackLoad ??= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = './js/vendor/barcode-detector.js';
    s.onload = () => {
      const api = window.BarcodeDetectionAPI;
      api.setZXingModuleOverrides({ locateFile: (path, prefix) => path.endsWith('.wasm') ? new URL('./js/vendor/zxing_reader.wasm', location.href).href : prefix + path });
      res(api.BarcodeDetector);
    };
    s.onerror = () => { fallbackLoad = null; rej(new Error('The barcode reader could not load. Check the internet connection and try again.')); };
    document.head.append(s);
  });
  return fallbackLoad;
}
async function makeDetector() {
  if ('BarcodeDetector' in window) {
    try {
      const f = (await window.BarcodeDetector.getSupportedFormats()).filter(x => SHOP_FORMATS.includes(x));
      if (f.length) return new window.BarcodeDetector({ formats: f });
    } catch { /* fall through to the bundled reader */ }
  }
  $('#scanStatus').textContent = 'Loading the barcode reader…';
  const Detector = await loadFallback();
  return new Detector({ formats: SHOP_FORMATS });
}
function stopScan() {
  clearInterval(scanTimer); scanTimer = null;
  scanStream?.getTracks().forEach(t => t.stop()); scanStream = null;
  const v = document.getElementById('scanVideo'); if (v) v.srcObject = null;
}
$('#btnScan').onclick = async () => {
  $('#scanCode').value = '';
  openSheet('#sheetScan');
  const status = $('#scanStatus');
  if (!navigator.mediaDevices?.getUserMedia) {
    $('#scanView').hidden = true;
    status.textContent = "This browser can't use the camera here. Type the number instead.";
    return;
  }
  $('#scanView').hidden = false;
  status.textContent = 'Starting the camera…';
  let detector;
  try { detector = await makeDetector(); }
  catch (e) { $('#scanView').hidden = true; status.textContent = e.message + ' Or type the number.'; return; }
  if (!$('#sheetScan').classList.contains('open')) return; // closed while the reader was loading
  status.textContent = 'Starting the camera…';
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
    if (!$('#sheetScan').classList.contains('open')) { stopScan(); return; } // closed while the camera was starting
    const v = $('#scanVideo'); v.srcObject = scanStream; await v.play();
    status.textContent = 'Point the camera at the barcode.';
    scanTimer = setInterval(async () => {
      if (looking || detecting || v.readyState < 2) return;
      detecting = true; // the bundled reader can take longer than one tick on a slow phone
      try {
        const codes = await detector.detect(v);
        const c = codes.find(x => /^\d{8,14}$/.test(x.rawValue));
        if (c && scanTimer) { stopScan(); navigator.vibrate?.(60); lookup(c.rawValue); }
      } catch { /* a frame that can't be read: try the next one */ }
      finally { detecting = false; }
    }, 250);
  } catch (e) {
    stopScan();
    $('#scanView').hidden = true;
    status.textContent = e?.name === 'NotAllowedError'
      ? 'Camera access was blocked. Allow it for this app in Chrome, or type the number.'
      : 'The camera could not start. Type the number instead.';
  }
};
$('#btnLookup').onclick = () => {
  const code = $('#scanCode').value.replace(/\s/g, '');
  if (!/^\d{8,14}$/.test(code)) { toast('A barcode number has 8 to 14 digits'); return; }
  stopScan(); lookup(code);
};
$('#scanCode').addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); $('#btnLookup').click(); } });
async function lookup(code) {
  looking = true;
  $('#scanStatus').innerHTML = `<span class="spinner"></span>Looking up ${esc(code)}…`;
  try {
    const p = await productByCode(code);
    openSheet('#sheetAdd');
    if (!p) {
      products = [];
      $('#offResults').innerHTML = `<p class="small muted">Barcode ${esc(code)} is not in Open Food Facts, or has no calories there. Type the name and press Enter to search, or use ✨ AI estimate.</p>` + MANUAL_LINK;
      return;
    }
    // Back in the add sheet with this one product and its amount picker open.
    products = [p];
    renderProducts();
    $('#offResults .prodhead').click();
    $('#offResults').scrollIntoView({ block: 'start' });
  } catch (e) { $('#scanStatus').textContent = e.message; }
  finally { looking = false; }
}
function renderProducts() {
  $('#offResults').innerHTML = products.length
    ? `<label class="lbl">Products <span class="muted">· kcal per 100 g or 100 ml · from Open Food Facts</span></label>` +
      products.map((p, i) => `
        <div class="prod" data-i="${i}">
          <button type="button" class="prodhead"><span>${esc(p.name)}<small>${esc([p.brand, p.quantity].filter(Boolean).join(' · '))}</small></span><b>${r0(p.per100.kcal)}<small>/100 ${p.unit}</small></b></button>
        </div>`).join('') + MANUAL_LINK
    : '<p class="small muted">No products found. Try other words or use ✨ AI estimate.</p>' + MANUAL_LINK;
}
$('#offResults').onclick = ev => {
  if (ev.target.closest('[data-manual]')) { openManual(); return; }
  const prod = ev.target.closest('.prod'); if (!prod) return;
  const p = products[prod.dataset.i];
  if (ev.target.closest('.prodhead')) {
    // Open the amount picker under this product (and close any other).
    const open = prod.querySelector('.amount');
    document.querySelectorAll('#offResults .amount').forEach(a => a.remove());
    if (open) return;
    const g = p.servingG || 100, u = p.unit;
    prod.insertAdjacentHTML('beforeend', `
      <div class="amount">
        <div class="seg">${[...new Set([p.servingG, 100].filter(Boolean))].map(x => `<button type="button" class="chip" data-g="${x}">${x === p.servingG ? `1 serving (${x} ${u})` : `100 ${u}`}</button>`).join('')}</div>
        <div class="keyrow"><input type="text" inputmode="decimal" class="grams" value="${g}" aria-label="amount in ${u}"><span class="unit">${u}</span>
        <button type="button" class="btn primary addprod" style="flex:0 0 auto">Add · <span class="kc">${r0(p.per100.kcal * g / 100)}</span> kcal</button></div>
      </div>`);
    prod.querySelector('.grams').addEventListener('input', e => {
      const v = decimal(e.target.value); prod.querySelector('.kc').textContent = v == null ? '–' : r0(p.per100.kcal * v / 100);
    });
    return;
  }
  const chip = ev.target.closest('[data-g]');
  if (chip) { const inp = prod.querySelector('.grams'); inp.value = chip.dataset.g; inp.dispatchEvent(new Event('input')); return; }
  if (ev.target.closest('.addprod')) {
    const g = decimal(prod.querySelector('.grams').value);
    if (!g || g > 5000) { toast(`Enter the amount in ${p.unit}`); return; }
    const item = itemFrom(p, g);
    if (appending) addItems([item]);
    else { draft = { name: item.name, items: [item], factor: 1, meal: mealForNow(), image: null, text: '' }; openResult(); }
  }
};

// ---- manual entry (opened from the link under search results) ----
$('#btnManualAdd').onclick = () => {
  const name = $('#mName').value.trim(), kcal = decimal($('#mKcal').value);
  if (!name) { toast('Give it a name'); return; }
  if (kcal == null || kcal > 10000) { toast('Enter the kcal'); return; }
  const m = s => decimal($(s).value) ?? 0;
  const item = { name, grams: 0, kcal: r0(kcal), p: m('#mP'), c: m('#mC'), f: m('#mF') };
  if (appending) addItems([item]);
  else { draft = { name, items: [item], factor: 1, meal: mealForNow(), image: null, text: '' }; openResult(); }
};

// ---- photo + AI estimate ----
// Without a `capture` attribute Android offers both the camera and the gallery. The estimate starts right away;
// anything typed in the field goes along as the description.
$('#btnPhoto').onclick = () => $('#filePhoto').click();
$('#filePhoto').onchange = async ev => {
  const file = ev.target.files[0]; ev.target.value = '';
  if (!file) return;
  try {
    image = await resizeImage(file, 1024, 0.8);
    $('#previewImg').src = 'data:image/jpeg;base64,' + image;
    $('#preview').style.display = 'block';
  } catch { toast('Could not read that photo'); return; }
  estimate();
};
$('#clearImg').onclick = () => { image = null; $('#preview').style.display = 'none'; };
function resizeImage(file, max, q) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', q).split(',')[1]);
    };
    img.onerror = e => { URL.revokeObjectURL(url); rej(e); };
    img.src = url;
  });
}
async function ai(args) {
  const [key, settings] = await Promise.all([db.getApiKey(), db.getSettings()]);
  if (!key) throw new Error('Add your Claude API key in Settings to use the AI estimate.');
  const r = await estimateMeal(key, settings.model, args);
  await db.addAiSpend(r.usage.cost);
  return r;
}
const usd = c => c == null ? '?' : c < 0.01 ? '$' + c.toFixed(4) : '$' + c.toFixed(2);
let estimating = false;
async function estimate() {
  const text = $('#fq').value.trim();
  if (!image && !text) { toast('Type what you ate, or take a photo'); $('#fq').focus(); return; }
  if (estimating) return;
  estimating = true;
  const btn = $('#btnEstimate');
  btn.disabled = $('#btnPhoto').disabled = true;
  btn.innerHTML = '<span class="spinner"></span>Estimating…';
  try {
    const r = await ai({ image, text });
    if (!r.items.length) throw new Error('No food recognised. Try a clearer photo or a description.');
    if (appending) addItems(r.items);
    else { draft = { ...r, factor: 1, meal: mealForNow(), image, text }; openResult(); }
  } catch (e) { toast(e.message, 4500); }
  finally { estimating = false; btn.disabled = $('#btnPhoto').disabled = false; btn.textContent = '✨ AI estimate'; }
}
$('#btnEstimate').onclick = estimate;
$('#btnRefine').onclick = async () => {
  const corr = $('#refineText').value.trim();
  if (!corr) { toast('Type what should change'); return; }
  const btn = $('#btnRefine'); btn.disabled = true; btn.textContent = '…';
  try {
    const r = await ai({ image: draft.image, text: draft.text, previous: { meal_name: draft.name, items: draft.items }, correction: corr });
    Object.assign(draft, r);
    $('#refineText').value = '';
    renderResult();
  } catch (e) { toast(e.message, 4500); }
  finally { btn.disabled = false; btn.textContent = 'Redo'; }
};

// ---------- result sheet ----------
async function openResult(keepForm = false) {
  if (!keepForm) {
    $('#resMeal').value = draft.meal;
    $('#refineText').value = '';
    const favList = await db.getAll('favourites');
    const isFav = draft.favId ? favList.some(f => f.id === draft.favId) : favList.some(f => f.name.toLowerCase() === draft.name.toLowerCase());
    $('#resFav').checked = isFav;
    $('#resFavLabel').textContent = isFav ? 'In favourites (untick to remove)' : 'Save as favourite';
  }
  $('#resTitle').textContent = draft.editingId ? 'Edit entry' : 'Check & save';
  $('#btnDelete').parentElement.hidden = !draft.editingId;
  $('#refineBox').hidden = !(draft.image || draft.text);
  renderResult();
  openSheet('#sheetResult');
}
function renderResult() {
  $('#resName').value = draft.name;
  $('#resMeta').innerHTML = (draft.confidence ? `<span class="badge">AI estimate · confidence ${esc(draft.confidence)}</span>` : '') +
    (draft.note ? `<p class="small muted" style="margin:6px 0 0">${esc(draft.note)}</p>` : '') +
    (draft.usage ? `<p class="small muted" style="margin:4px 0 0">This estimate cost about ${usd(draft.usage.cost)} (${draft.usage.in.toLocaleString('en-GB')} + ${draft.usage.out.toLocaleString('en-GB')} tokens, ${draft.usage.seconds.toFixed(1)} s)</p>` : '');
  $('#resItems').innerHTML = draft.items.map((i, idx) => `
    <div class="item">
      <div class="nm">${esc(i.name)}<small>P ${r0(i.p)} · C ${r0(i.c)} · F ${r0(i.f)}</small></div>
      <label class="amt"><input type="text" inputmode="decimal" value="${i.grams ? r0(i.grams) : ''}" placeholder="–" data-idx="${idx}" data-k="grams" aria-label="amount in ${unitOf(i)}"><span>${unitOf(i)}</span></label>
      <input type="text" inputmode="decimal" value="${r0(i.kcal)}" data-idx="${idx}" data-k="kcal" aria-label="kcal">
      <button type="button" class="x" data-del="${idx}" aria-label="Remove ${esc(i.name)}">✕</button>
    </div>`).join('') || '<p class="muted small">No items. Add one below.</p>';
  $('#factorChips').innerHTML = FACTORS.map(f => `<button type="button" class="chip ${f === draft.factor ? 'on' : ''}" data-f="${f}">${f === 1 ? '1×' : f + '×'}</button>`).join('');
  const s = sumItems(draft.items), k = draft.factor;
  $('#resTotal').textContent = r0(s.kcal * k) + ' kcal';
  $('#resMacros').textContent = `Protein ${r0(s.p * k)} g · Carbs ${r0(s.c * k)} g · Fat ${r0(s.f * k)} g`;
}
$('#resName').addEventListener('input', e => draft.name = e.target.value);
// Changing grams or kcal scales the rest of the item by the same ratio (macros follow kcal).
$('#resItems').addEventListener('change', ev => {
  const idx = ev.target.dataset.idx; if (idx === undefined) return;
  const it = draft.items[idx], key = ev.target.dataset.k, nv = decimal(ev.target.value);
  if (nv == null) { renderResult(); return; }
  const old = it[key];
  if (old > 0) Object.assign(it, scale(it, nv / old));
  it[key] = r0(nv);
  renderResult();
});
$('#resItems').addEventListener('click', ev => {
  const d = ev.target.closest('[data-del]')?.dataset.del; if (d === undefined) return;
  draft.items.splice(+d, 1); renderResult();
});
$('#factorChips').onclick = ev => {
  const f = ev.target.closest('[data-f]')?.dataset.f; if (!f) return;
  draft.factor = +f; renderResult();
};
$('#btnAddItem').onclick = () => { draft.name = $('#resName').value; draft.meal = $('#resMeal').value; openAdd(draft); };

$('#btnSave').onclick = async () => {
  const name = $('#resName').value.trim() || 'Meal';
  if (!draft.items.length) { toast('Add at least one item'); return; }
  const items = draft.items.map(cleanItem);
  await db.put('food', {
    id: draft.editingId || uid(), date: draft.date || viewDate(), meal: $('#resMeal').value,
    name, items, factor: draft.factor, created: draft.created || Date.now()
  });
  // Favourites are stored at a 1x portion.
  const favList = await db.getAll('favourites');
  const existing = favList.find(f => f.id === draft.favId) || favList.find(f => f.name.toLowerCase() === name.toLowerCase());
  if ($('#resFav').checked) await db.put('favourites', { id: existing?.id || uid(), name, items });
  else if (existing) await db.del('favourites', existing.id);
  closeSheets();
  toast(draft.editingId ? 'Updated' : 'Logged ✓');
  rerender();
};
$('#btnDelete').onclick = async () => {
  if (!confirm('Delete this entry?')) return;
  await db.del('food', draft.editingId);
  closeSheets(); toast('Deleted'); rerender();
};
