# Background for Claude Code sessions

## What this is for
A personal health app for one person, used daily on their Android phone (the only device they handle every day). It brings calorie counting, weight and exercise together, because they go hand in hand, and keeps track of the physio exercises they get at each physio visit, including correct form.

## Decisions already made (Idea Wall thread)
- Android phone only, as a home-screen web app (PWA). No Play Store app for now.
- Start from the user's existing calorie counter HTML draft (from an older claude.ai chat, never really tested); it becomes the Food tab. The user drops it into this folder (build step 1).
- Calorie target is calculated, not typed: Mifflin-St Jeor x activity factor, adjusted for goal and pace; never more than a 500 kcal deficit and never below a safe floor (~1500 kcal men / ~1200 kcal women); recalculates on each new weight and explains itself.
- Exercise counts: burned calories are added to the day's budget (eat-back, default 100%, adjustable). Estimates via MET x weight x hours, always editable.
- Units: kg, cm, kcal.
- Physio library: personal (current and past issues), reference cards, a list is enough. No pain/progress tracking.
- Physio workouts (user request, 11 Dec): random workouts drawn only from the user's own cards, by area tags (incl. a "good for running" mark). Still no suggesting exercises.
- Physio entry should not be fully manual: photo of the physio sheet -> Claude API -> cards to review, then matched against bundled free-exercise-db for images.
- Claude API with the user's own Anthropic key, entered on a Settings screen and stored only on the phone. Never put a key in code, in the repo, or in backup files.
- Food search via Open Food Facts.
- Strava sync (user request, 14 Dec): the app reads Strava directly with the user's own Strava API app; Client ID/Secret and tokens stored only on the phone, like the Claude key.

## Constraints and things that are not possible
- No medical advice and no suggesting exercises; the app stores what the physio prescribed. Calorie targets are labelled as estimates.
- Google Health Connect needs a native app; out of scope for v1.
- Ready-made exercise databases are gym-focused; many rehab exercises won't match. Matching is best-effort.
- ExerciseDB is a commercial API with its own terms; use free-exercise-db (public domain) or wger (CC-BY-SA, credit required).
- The page must be served over https to install as a PWA.

## Working rule
When a step in README.md's build list is finished, tick its checkbox so progress stays visible on the Idea Wall.

Notes from the Idea Wall: the user leaves notes for this project on Idea Wall note s2a9vs7g9tmwbd5l039m from their phone. When they ask to check the wall (or for notes or updates from the wall), use the wall-notes skill to bring the new ones into the project.
