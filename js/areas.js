// Body areas on physio cards, used to pick exercises for a random workout.
// A card's `areas` is an array of keys below. Cards saved before areas existed have none stored: for those the
// areas are guessed (see guessAreas) until the user saves the card.

export const BODY_AREAS = { legs: 'Legs', hips: 'Hips & glutes', core: 'Core', back: 'Back', upper: 'Shoulders & arms', neck: 'Neck' };
// Not a body area: the user's own mark for exercises that help their running.
export const RUNNING = 'running';
export const AREA_LABELS = { ...BODY_AREAS, [RUNNING]: '🏃 Good for running' };

// The slim free-exercise-db index: rows of [id, name, category, primary muscles, equipment].
let indexLoad = null;
export const loadIndex = () => indexLoad ??= fetch('./js/vendor/free-exercise-db.json').then(r => r.json())
  .catch(e => { indexLoad = null; throw e; });

const MUSCLES = {
  quadriceps: 'legs', hamstrings: 'legs', calves: 'legs', adductors: 'legs',
  glutes: 'hips', abductors: 'hips',
  abdominals: 'core',
  'lower back': 'back', 'middle back': 'back', lats: 'back',
  shoulders: 'upper', chest: 'upper', triceps: 'upper', biceps: 'upper', forearms: 'upper', traps: 'upper',
  neck: 'neck'
};
// English and Dutch words (sheets keep their own language), matched at word starts.
const WORDS = {
  legs: /\b(knee|knie|quad|hamstring|calf|calves|kuit|ankle|enkel|shin|scheen|legs?\b|benen|squat|lunge|step|achilles|foot|feet|voet|toes?\b|tenen|adduct)/i,
  hips: /\b(hip|heup|glute|bil\b|billen|clam|bridg|brug|piriformis|abduct)/i,
  core: /\b(core|abdom|abs\b|plank|buik|romp|dead ?bug|bird ?dog|crunch)/i,
  back: /\b(back|rug\b|rugspier|spine|spinal|lumbar|lumbaal|thoracic|thoracaal|wervel)/i,
  upper: /\b(shoulder|schouder|arms?\b|elbow|elleboog|wrist|pols|chest|borst|rotator|scapula)/i,
  neck: /\b(neck|nek\b|cervical|cervicaal)/i
};
const fromText = text => Object.keys(WORDS).filter(k => WORDS[k].test(text));

// Best guess from the linked database exercise's muscles and from the card's own words.
// The issue is only used when nothing else gives a clue: "Left knee" says little about a core exercise on the same sheet.
export function guessAreas(c, rows = []) {
  const out = new Set();
  const row = c.match?.id && rows.find(r => r[0] === c.match.id);
  if (row) String(row[3] || '').split(',').map(s => MUSCLES[s.trim()]).filter(Boolean).forEach(a => out.add(a));
  fromText([c.name, c.englishName, c.match?.name, c.target].filter(Boolean).join(' ')).forEach(a => out.add(a));
  if (!out.size) fromText(c.issue || '').forEach(a => out.add(a));
  return [...out];
}

export const areasOf = (c, rows) => Array.isArray(c.areas) ? c.areas : guessAreas(c, rows);
