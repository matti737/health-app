# Centralized Health App

One app on an Android phone for calories, weight and exercise, plus a personal library of the physio exercises the user has been given (what each one targets, mobility or strength, form cues). It starts from an existing, untested calorie counter HTML draft, which becomes the Food tab.

## Version 1 scope

Does:
- Installable home-screen web app (PWA): own icon, full screen, offline, data on the phone with backup export/import.
- Today screen: target + exercise − food = calories left, weight entry, exercise done today.
- Settings: profile (sex, age, height, activity level, goal, pace) and a calculated calorie target (Mifflin-St Jeor, max 500 kcal deficit, safe floor, shows how it got the number); Anthropic API key stored only on the phone.
- Food tab from the draft, with Open Food Facts search, favourites and daily total vs target.
- Weight tab: entry and trend chart; a new weight recalculates the target.
- Exercise log: burned calories estimated from MET x weight x duration, editable, added to the day's budget (eat-back setting, default 100%).
- Physio library: cards grouped by issue (current / past) with target, type, sets/reps and form cues; images matched from free-exercise-db where possible.
- Photo-of-physio-sheet import via the Claude API, with a review screen before saving.
- Units: kg, cm, kcal.

Doesn't:
- Google Health Connect sync, barcode scanning, meal plans.
- Routines with timers, pain or progress tracking.
- Medical advice or suggesting exercises; it only stores what the physio gave.

## Approach

- Plain HTML/JS PWA: web manifest, service worker, IndexedDB, backup file.
- Food data from Open Food Facts (good Belgian/Dutch coverage).
- free-exercise-db (public domain JSON + images) bundled for matching physio cards.
- Claude API called from the browser with the user's own key (direct browser access header) and a small vision-capable model; low spend limit set in the Anthropic Console.

## Live app

https://matti737.github.io/health-app/ (public repo https://github.com/matti737/health-app). On the phone: open it in
Chrome, then menu → "Add to Home screen" / "Install app".

Every push to `main` runs `.github/workflows/pages.yml`, which publishes **only the app files** (`index.html`,
`manifest.webmanifest`, `sw.js`, `css/`, `js/`, `icons/`) and stamps `sw.js` with the commit id. New app files must
be added to the `cp` line there and to `SHELL` in `sw.js`. An open app notices the new version when it comes back to the
foreground and shows a "Reload" bar. The repo itself is public: never commit keys, backups or personal data.

## Files

- `index.html`, `css/`, `js/` (app, db, backup, util, target, claude, sheets, food, off, weight, exercise, physio, areas, workout, strava), `sw.js`, `manifest.webmanifest`,
  `icons/`: the app. `js/vendor/`: third-party parts (barcode reader, MIT; free-exercise-db index, public domain; see Decided).
- `draft/calorie-counter-draft.html`: the original calorie counter draft, kept as the source for step 4.
- `tools/serve.ps1`: local test server (`http://localhost:8091`), no Python/Node needed. Offline support is off there so
  edits show at once; open `http://localhost:8091/?sw` to test it. `tools/make-icons.ps1` redraws the icons.

## Build list

- [x] 1. Put the downloaded calorie counter HTML in this folder; test it and note what works (see docs/draft-review.md)
- [x] 2. PWA shell: tabs Today, Food, Weight, Exercise, Settings; IndexedDB storage; backup export/import; installable (install on the phone waits on hosting, see below)
- [x] 3. Settings: profile + calculated calorie target (explanation and guard rails), API key field
- [x] 4. Food: rework the draft into the Food tab with Open Food Facts search, favourites, daily total vs target
- [x] 5. Weight: entry + trend chart; new weight updates the target
- [x] 6. Exercise log: MET table, duration/intensity, editable kcal, eat-back setting, Today maths
- [x] 7. Physio library: cards grouped by issue, bundled free-exercise-db for matching images
- [x] 8. Photo-of-sheet import via the Claude API, review screen before saving
- [x] Physio: suggest existing issues while typing (own list, Android ignores <datalist>), one group per issue regardless of spelling, rename/merge an issue from its header (from the Idea Wall, 11 Dec)
- [x] Physio: random workout from your own cards (areas per card incl. "Good for running", pick areas + count, swipe through one card at a time, log the time on the Exercise tab)
- [x] Exercise: Strava sync (your own Strava API app, Sync button + quiet sync on opening, Strava's calories when it has them)
- [ ] 9. Install on the phone, use it for a week, fix what annoys you

## Decided

- Food tab (step 4): Open Food Facts search, AI estimate from a photo or description, and manual entry sit side by
  side; favourites and recent meals log with one tap. Product search uses `search.openfoodfacts.org`, because the old
  `/cgi/search.pl` now needs an Open Food Facts login. The AI estimate uses structured output (no forced tool call).
- Physio tab (step 7): exercises as prescribed, grouped by issue, with a Current / Past switch (per card, or a whole
  issue at once). A card holds name, type (mobility / strength / other), dose, what it targets, the physio's tips,
  notes, the date given, an optional own photo (shrunk to ~100 KB or less) and an optional linked exercise from
  [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (public domain, Unlicense). Only a slim index of
  its 880 exercises is bundled (`js/vendor/free-exercise-db.json`, 74 KB, made from commit 1932bd8); linking fetches
  that exercise's two pictures and general instructions from GitHub once and stores them on the card (~85 KB), so
  cards work offline and are in backups. Matching is a word search and many rehab exercises won't match; the own
  photo covers those.
- Physio workout: "Do a workout" on the Physio tab picks N random exercises from your own cards, current and past, whose
  areas match what you pick (Legs, Hips & glutes, Core, Back, Shoulders & arms, Neck, and your own "🏃 Good for running"
  mark). Areas are filled in from the linked database exercise's muscles, the sheet reading and the card's words, and are
  editable; cards saved before this keep a live guess until saved. One card at a time, swipe away or tap Done; the
  screen stays on. At the end the time can be logged as "Physio workout" on the Exercise tab (MET 2.8). It never adds
  exercises the user didn't save.
- Physio sheet import (step 8): "Read a physio sheet" takes up to 4 page photos (1568 px), sends them to Claude
  Sonnet 5.5 with structured output, and shows every exercise as an editable form before anything is saved. Sonnet
  is used here whatever the Settings model, because sheets are often handwritten and read only once per visit
  (about $0.02–0.05 a sheet). The prompt only transcribes: no added, merged or suggested exercises, the sheet's own
  language is kept, and unreadable parts are flagged. Claude also gives an English name per exercise, used to
  suggest up to 3 free-exercise-db pictures; none is pre-selected, because a wrong picture is worse than none.
- Strava (11-14 Dec): the app reads activities straight from Strava's API (it allows browser calls; no server). Strava's
  token exchange needs a Client Secret, so the user makes their own free Strava API application and enters its Client ID
  and Secret in Settings; they and the tokens live only on the phone (kv `strava`), never in the repo or backups. Scope
  `activity:read_all`. Sync: tap Sync (Exercise tab or Settings) or a quiet sync when the app opens, at most every 30
  min; first sync goes back 14 days, later ones from 3 days before the newest synced activity. Each activity is added
  once (ids remembered, so deleted entries don't come back). Sport types map to the app's activities (unknown ones as
  Other); calories from Strava when it has them, otherwise MET x weight x moving time (pace from distance for runs and
  walks). Claude's Strava connector can't be used for this: it runs in Claude, not on the phone.
- Add food screen (simplified 2026-12-10): one text field (Enter searches products), a big ✨ AI estimate button,
  and big Photo and Scan barcode tiles. Photo offers camera or gallery and starts the estimate right away, sending
  any typed text along. Manual entry sits under search and barcode results ("Not listed?"). Favourites show as
  chips; Recent is folded behind a tap but opens while typing if something matches.
- Drinks are counted in ml, food in g. Items keep the amount in `grams` and get `unit: 'ml'` only for liquids, so
  entries from before this change read as grams.
- Barcode scan uses Chrome's built-in `BarcodeDetector` when it reads shop barcodes (EAN/UPC), then the Open Food
  Facts product API. Many phones lack it, so `js/vendor/` bundles a reader that loads on first scan:
  [barcode-detector](https://github.com/Sec-ant/barcode-detector) 3.2.5 and
  [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) 3.1.8 (both MIT, licences next to the files; about 1 MB,
  precached for offline). Camera frames stay on the phone; only the barcode number is sent. Typing the number works
  everywhere.

## AI cost (measured 2026-12-08 with a real key)

| Food estimate | Haiku 5.5 (default) | Sonnet 5.5 |
|---|---|---|
| Text description (~800 in + ~240 out tokens) | ~$0.0002, ~2 s | ~$0.004, ~2.5 s |
| Photo, 1024 px (~1,800 in + ~240 out tokens) | ~$0.0003, ~2 s | ~$0.006, ~3 s |

- Haiku and Sonnet gave nearly the same numbers (within ~10%) for the same meal, so Haiku stays the default.
- Thinking is turned off: it gave the same estimates and sometimes tripled the output tokens.
- A month of 5 photo estimates a day on Haiku is about $0.05. The app shows the cost under each estimate and the
  month's total in Settings (calculated from token counts; the Anthropic Console has the exact bill).

From the Idea Wall note s2a9vs7g9tmwbd5l039m
