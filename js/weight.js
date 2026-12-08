// Weight tab: weigh-ins (one per day, stored by date), a trend chart and the history list.
// Saving the latest weigh-in recalculates the calorie target (target.js reads the latest weight) and says by how much.
import * as db from './db.js';
import { $, esc, today, addDays, parseYmd, toast } from './util.js';
import { calcTarget } from './target.js';

const RANGES = { '1m': ['1M', 31], '3m': ['3M', 92], '1y': ['1Y', 366], all: ['All', Infinity] };
let range = '3m';
let rerender = () => {};

const kgFmt = v => v.toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const dShort = s => parseYmd(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const dLong = s => parseYmd(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const signed = v => (v > 0 ? '+' : v < 0 ? '−' : '±') + kgFmt(Math.abs(v));
const decimal = s => { s = String(s ?? '').trim().replace(',', '.'); return /^\d+(\.\d+)?$/.test(s) ? +s : null; };
const days = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 864e5);

// Trend = average of the weigh-ins in the 7 days up to and including each one. It smooths out day-to-day water swings.
function withTrend(sorted) {
  return sorted.map((w, i) => {
    let sum = 0, n = 0;
    for (let j = i; j >= 0 && days(sorted[j].date, w.date) < 7; j--) { sum += sorted[j].kg; n++; }
    return { ...w, trend: sum / n };
  });
}

export async function renderWeight(el) {
  rerender = () => renderWeight(el);
  const [all, settings] = await Promise.all([db.getAll('weight'), db.getSettings()]);
  const sorted = withTrend(all.sort((a, b) => a.date.localeCompare(b.date)));
  const latest = sorted.at(-1);
  const calc = calcTarget(settings.profile, latest?.kg);
  const from = range === 'all' ? '0000' : addDays(today(), -RANGES[range][1]);
  const shown = sorted.filter(w => w.date >= from);

  let hero = '<p class="muted" style="margin:0">No weigh-ins yet. Enter your first one below.</p>';
  if (latest) {
    const first = shown[0];
    const change = shown.length > 1 ? latest.trend - first.trend : null;
    hero = `
      <div class="spread"><div><span class="big">${kgFmt(latest.kg)}</span> <span class="muted">kg</span></div>
      <div class="muted small" style="text-align:right">${latest.date === today() ? 'today' : dShort(latest.date)}${change != null ? `<br><b style="color:var(--text)">${signed(change)} kg</b> trend since ${dShort(first.date)}` : ''}</div></div>`;
  }

  el.innerHTML = `
    <div class="card">${hero}
      ${sorted.length ? `
      <div class="seg" id="ranges" style="margin:12px 0 6px">${Object.entries(RANGES).map(([k, [l]]) => `<button type="button" class="chip ${k === range ? 'on' : ''}" data-r="${k}">${l}</button>`).join('')}</div>
      <div class="legend small muted"><span><i class="key dot-key"></i>Weigh-ins</span><span><i class="key line-key"></i>Trend (7-day average)</span></div>
      <div class="chart" id="chart"></div>` : ''}
    </div>
    <div class="card">
      <h2>Enter weight</h2>
      <div class="two">
        <div><label class="lbl" for="wKg">Weight (kg)</label><input type="text" id="wKg" inputmode="decimal" autocomplete="off" placeholder="e.g. 82,5"></div>
        <div><label class="lbl" for="wDate">Date</label><input type="date" id="wDate" value="${today()}" max="${today()}"></div>
      </div>
      <div class="row"><button type="button" class="btn primary" id="btnSaveWeight">Save</button></div>
      <p class="small muted" style="margin:10px 0 0">${calc.ok
        ? `Calorie target: <b style="color:var(--text)">${calc.kcal.toLocaleString('en-GB')} kcal</b> (estimate), from your latest weight. A new weigh-in recalculates it.`
        : `Your calorie target is calculated from your latest weight once your <a href="#settings" style="color:var(--accent)">profile</a> is filled in.`}</p>
    </div>
    ${sorted.length ? `<div class="card"><h2>History</h2><div id="wList">${[...sorted].reverse().map((w, i, arr) => {
      const prev = arr[i + 1];
      return `<button type="button" class="entry" data-date="${w.date}"><span>${dLong(w.date)}</span><span><span class="small muted">${prev ? signed(w.kg - prev.kg) : ''}</span> <b>${kgFmt(w.kg)} kg</b></span></button>`;
    }).join('')}</div><p class="small muted" style="margin:8px 0 0">Tap a weigh-in to change or delete it.</p></div>` : ''}`;

  if (sorted.length) {
    $('#ranges').onclick = ev => { const r = ev.target.closest('[data-r]')?.dataset.r; if (r) { range = r; rerender(); } };
    drawChart($('#chart'), shown);
    $('#wList').onclick = ev => {
      const b = ev.target.closest('[data-date]'); if (!b) return;
      const w = sorted.find(x => x.date === b.dataset.date);
      $('#wKg').value = kgFmt(w.kg); $('#wDate').value = w.date;
      showDelete(w.date);
      $('#wKg').scrollIntoView({ block: 'center', behavior: 'smooth' }); $('#wKg').focus();
    };
  }

  $('#wDate').onchange = () => showDelete(sorted.some(w => w.date === $('#wDate').value) ? $('#wDate').value : null);
  $('#btnSaveWeight').onclick = async () => {
    const kg = decimal($('#wKg').value), date = $('#wDate').value;
    if (kg == null || kg < 30 || kg > 300) { toast('Enter a weight between 30 and 300 kg'); return; }
    if (!date || date > today()) { toast('Pick a date up to today'); return; }
    const before = calcTarget(settings.profile, latest?.kg);
    await db.put('weight', { date, kg: Math.round(kg * 10) / 10 });
    const after = calcTarget(settings.profile, (await db.latestWeight()).kg);
    let msg = 'Weight saved';
    if (after.ok && before.ok && after.kcal !== before.kcal) msg += `. Target now ${after.kcal.toLocaleString('en-GB')} kcal (was ${before.kcal.toLocaleString('en-GB')})`;
    else if (after.ok && !before.ok) msg += `. Target: ${after.kcal.toLocaleString('en-GB')} kcal`;
    toast(msg, 4000);
    rerender();
  };
}

function showDelete(date) {
  $('#btnDelWeight')?.remove();
  if (!date) return;
  $('#btnSaveWeight').insertAdjacentHTML('afterend', `<button type="button" class="btn danger" id="btnDelWeight" style="flex:0 0 auto">Delete</button>`);
  $('#btnDelWeight').onclick = async () => {
    if (!confirm(`Delete the weigh-in of ${dLong(date)}?`)) return;
    await db.del('weight', date); toast('Deleted'); rerender();
  };
}

// ---------- chart (inline SVG, one y axis in kg) ----------
function niceStep(span) {
  for (const s of [0.5, 1, 2, 5, 10, 20]) if (span / s <= 5) return s;
  return 50;
}
function drawChart(box, pts) {
  if (!pts.length) { box.innerHTML = '<p class="small muted center" style="padding:30px 0">No weigh-ins in this period.</p>'; return; }
  const W = Math.max(280, box.clientWidth), H = 190, L = 34, R = 10, T = 10, B = 24;
  const t0 = parseYmd(pts[0].date).getTime(), t1 = parseYmd(pts.at(-1).date).getTime();
  const vals = pts.flatMap(p => [p.kg, p.trend]);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi - lo < 2) { const m = (hi + lo) / 2; lo = m - 1; hi = m + 1; }
  const step = niceStep(hi - lo);
  lo = Math.floor((lo - step * 0.25) / step) * step; hi = Math.ceil((hi + step * 0.25) / step) * step;
  const x = d => t1 === t0 ? (L + W - R) / 2 : L + (parseYmd(d).getTime() - t0) / (t1 - t0) * (W - L - R);
  const y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const ticks = []; for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(+v.toFixed(1));
  const trendPath = pts.length > 1 ? 'M' + pts.map(p => `${x(p.date).toFixed(1)},${y(p.trend).toFixed(1)}`).join('L') : '';

  box.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" tabindex="0"
      aria-label="Weight from ${dLong(pts[0].date)} to ${dLong(pts.at(-1).date)}: ${pts.length} weigh-ins between ${kgFmt(Math.min(...pts.map(p => p.kg)))} and ${kgFmt(Math.max(...pts.map(p => p.kg)))} kg. Use the arrow keys to read values.">
      ${ticks.map(v => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="tick" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v % 1 ? kgFmt(v) : v}</text>`).join('')}
      <text class="tick" x="${L}" y="${H - 6}">${dShort(pts[0].date)}</text>
      ${pts.length > 1 ? `<text class="tick" x="${W - R}" y="${H - 6}" text-anchor="end">${dShort(pts.at(-1).date)}</text>` : ''}
      <line class="xhair" id="xhair" y1="${T}" y2="${H - B}" visibility="hidden"/>
      ${trendPath ? `<path class="trend" d="${trendPath}"/>` : ''}
      ${pts.map(p => `<circle class="pt" cx="${x(p.date).toFixed(1)}" cy="${y(p.kg).toFixed(1)}" r="4"/>`).join('')}
      <circle class="pt-on" id="ptOn" r="6" visibility="hidden"/>
      <rect id="hit" x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent"/>
    </svg>
    <div class="tip" id="tip" hidden></div>`;

  const svg = box.querySelector('svg'), tip = box.querySelector('#tip');
  let cur = -1;
  const select = i => {
    cur = Math.max(0, Math.min(pts.length - 1, i));
    const p = pts[cur], px = x(p.date);
    const xh = box.querySelector('#xhair'); xh.setAttribute('x1', px); xh.setAttribute('x2', px); xh.setAttribute('visibility', 'visible');
    const on = box.querySelector('#ptOn'); on.setAttribute('cx', px); on.setAttribute('cy', y(p.kg)); on.setAttribute('visibility', 'visible');
    tip.replaceChildren();
    const row = (val, lbl, cls) => { const d = document.createElement('div'); d.className = 'tiprow'; const k = document.createElement('i'); k.className = 'key ' + cls; const b = document.createElement('b'); b.textContent = val; const s = document.createElement('span'); s.textContent = lbl; d.append(k, b, s); return d; };
    const head = document.createElement('div'); head.className = 'small muted'; head.textContent = dLong(p.date);
    tip.append(head, row(kgFmt(p.kg) + ' kg', 'weigh-in', 'dot-key'), row(kgFmt(p.trend) + ' kg', 'trend', 'line-key'));
    tip.hidden = false;
    const scale = svg.getBoundingClientRect().width / W;
    const left = Math.min(Math.max(px * scale - tip.offsetWidth / 2, 0), box.clientWidth - tip.offsetWidth);
    tip.style.left = left + 'px';
  };
  const nearest = clientX => {
    const r = svg.getBoundingClientRect(), vx = (clientX - r.left) / r.width * W;
    let best = 0; pts.forEach((p, i) => { if (Math.abs(x(p.date) - vx) < Math.abs(x(pts[best].date) - vx)) best = i; });
    return best;
  };
  const hide = () => { tip.hidden = true; box.querySelector('#xhair').setAttribute('visibility', 'hidden'); box.querySelector('#ptOn').setAttribute('visibility', 'hidden'); };
  svg.addEventListener('pointermove', e => select(nearest(e.clientX)));
  svg.addEventListener('pointerdown', e => select(nearest(e.clientX)));
  svg.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hide(); });
  svg.addEventListener('blur', hide);
  svg.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); select(cur < 0 ? pts.length - 1 : cur + (e.key === 'ArrowRight' ? 1 : -1)); }
    if (e.key === 'Escape') hide();
  });
}
