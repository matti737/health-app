# Calorie counter draft ("Hapje"): test notes

Build step 1. The draft is `draft/calorie-counter-draft.html` (it was `index.html` until step 2), one file of about 540 lines.
Tested on 2026-12-07 in a phone-sized browser window, served from `tools/serve.ps1` (http://localhost:8080).
The Claude API was replaced with a fake response, so no real key was used and no real call was made.

## What it is

The draft is a **photo or description to AI estimate** calorie counter. You take a photo or type what you ate. Claude
splits it into items with kcal and macros, and you check the result and save it. It does **not** search Open Food Facts.

## Works

- Opens, renders and saves data on the phone (localStorage). Dark mode follows the phone's setting.
- Settings: API key, model choice (Haiku 5.5 / Sonnet 5.5) and daily goal are saved, and the goal shows on the summary.
- AI flow (with the fake response): sends the right model and request, and shows items, total, confidence and a note.
- Portion chips (0.5x–2x) scale kcal and macros correctly.
- Editing an item's kcal scales its grams and macros by the same ratio. Items can be removed.
- Meals are grouped into breakfast / lunch / dinner / snacks, with a total per meal and per day (kcal + P/C/F).
- Favourites (stored at a 1x portion) and Recent: one tap logs them without an AI call.
- Tapping an entry opens it for editing; delete asks for confirmation first.
- Previous/next day navigation works.
- Clear error messages for a wrong API key (401) and for no API credit.
- Backup export downloads `hapje-backup-YYYY-MM-DD.json` **without the API key**. Import replaces the data and keeps the
  key that is already on the phone. Both were tested.
- No console errors.

## Not tested (needs the phone or a real key)

- A real Claude API call, including whether the estimates are any good.
- The camera / gallery buttons on Android (the photo is resized to 1024 px JPEG before sending).
- "Something off? Tell the AI" (Redo): the code was read but the button was not clicked.

## Problems and gaps compared with the plan

- **No Open Food Facts search.** The plan's Food tab is built around it. We need to decide whether to keep AI estimation
  alongside it.
- **No way to add food without AI** apart from favourites/recent. There's no manual "name + kcal" entry and no way to add
  an item in the review sheet (you can only remove one).
- **The goal is typed in**, not calculated. Step 3 replaces this.
- **Not a PWA yet**: no manifest, service worker or icon. It runs only while open in the browser and won't work offline.
  `mobile-web-app-capable` alone isn't enough.
- **Stored in localStorage**, not IndexedDB. That's fine for this amount of data, but step 2 moves it to the shared
  store so Today, Weight and Exercise can read it.
- **Doesn't work opened as a file** (`file://`): storage is blocked. It must be served (local server, or https on the phone).
- Default meal is guessed from the clock. 15:00–17:30 counts as "snack", and so does after 22:00.
- When offline, the error shows the raw browser text ("Failed to fetch").
- Import only checks that `entries` is a list and doesn't check each entry.
- The app is named "Hapje" in the title and backups. It will need renaming to fit the combined app, and old backups
  should still import.

## Must fix when the AI call moves into the app (step 4): done

All three were done in step 4 (`js/claude.js` `estimateMeal` uses structured output and checks for refusals).

- The draft forces the tool call with `tool_choice: { type: 'tool', name: 'log_meal' }`. **Claude Sonnet 5.5 rejects that
  with an error** (Haiku 5.5 still accepts it). Use `tool_choice: { type: 'auto' }` with `strict: true` on the tool and
  a prompt line saying to always call `log_meal`, or use structured output instead.
- Check for `stop_reason: "refusal"` before reading the result.
- Reuse `js/claude.js` (headers, plain-language errors) instead of the draft's own fetch.

## What to keep for step 4

The sheet-based UI, the item/portion review screen, favourites + recent, the per-meal grouping, the macro summary, the
backup format (extended) and the AI prompt/tool definition. All of these are solid and worth reusing as they are.
