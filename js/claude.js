// Claude API calls straight from the phone with the user's own key (no server in between).
// The key is read from IndexedDB at call time and is only ever sent to api.anthropic.com.

export const MODELS = {
  'claude-haiku-5-5': 'Claude Haiku 5.5: fast and cheapest',
  'claude-sonnet-5-5': 'Claude Sonnet 5.5: more careful, about 20× the cost'
};

// US dollars per million tokens (input, output), for the cost shown after each AI call.
// Thinking tokens are billed as output.
export const PRICES = {
  'claude-haiku-5-5': { in: 0.10, out: 0.50 },
  'claude-sonnet-5-5': { in: 2, out: 10 }
};
export function costOf(model, usage = {}) {
  const p = PRICES[model]; if (!p) return null;
  const inTok = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) * 1.25 + (usage.cache_read_input_tokens || 0) * 0.1;
  return (inTok * p.in + (usage.output_tokens || 0) * p.out) / 1e6;
}

const API = 'https://api.anthropic.com/v1';
const headers = key => ({
  'x-api-key': key,
  'anthropic-version': '2023-06-01',
  'anthropic-dangerous-direct-browser-access': 'true'
});

// Turns an API error response into a plain-language message.
export async function apiError(res) {
  let m = '';
  try { m = (await res.json())?.error?.message || ''; } catch {}
  if (res.status === 401) return 'API key not accepted. Check that you copied all of it.';
  if (res.status === 403) return 'This key is not allowed to do that. Check its permissions in the Anthropic Console.';
  if (res.status === 404) return 'The chosen model is not available to this key.';
  if (res.status === 429) return 'Too many requests right now. Wait a minute and try again.';
  if (/credit balance/i.test(m)) return 'Out of API credit. Top up at console.anthropic.com.';
  return m || `Request failed (${res.status})`;
}

async function post(key, body) {
  if (!key) throw new Error('Add your Claude API key in Settings first.');
  let res;
  try {
    res = await fetch(`${API}/messages`, {
      method: 'POST', headers: { ...headers(key), 'content-type': 'application/json' }, body: JSON.stringify(body)
    });
  } catch { throw new Error('No connection to Anthropic. Check your internet and try again.'); }
  if (!res.ok) throw new Error(await apiError(res));
  return res.json();
}

// Reads the JSON answer of a structured-output request, after checking it wasn't refused or cut off.
function jsonAnswer(data) {
  if (data.stop_reason === 'refusal') throw new Error('Claude declined to answer this one. Try a different photo or description.');
  if (data.stop_reason === 'max_tokens') throw new Error('The answer was cut off. Try a simpler description.');
  const text = (data.content || []).find(b => b.type === 'text')?.text;
  try { return JSON.parse(text); } catch { throw new Error('No usable answer came back. Try again.'); }
}

// ---------- food estimate (Food tab) ----------
// Measured 2026-12-08: thinking on gave the same estimates, cost up to 2x and was slower, so it is off.
const THINK_DEFAULT = false;
const FOOD_SYSTEM = `You estimate the nutrition of meals from a photo and/or a short description.
The user lives in Belgium: assume typical Belgian/European dishes, products and portion sizes.
Rules:
- Break the meal into its main components (at most 8). Group minor things (herbs, spices) into the nearest component.
- If the amount is unclear, assume one normal adult serving of what is shown or described.
- Account realistically for hidden calories: cooking oil, butter, sauces, dressings, cheese.
- If the user gives a correction, apply it and re-estimate everything consistently.
- meal_name and item names: short, in the language of the description (English if there is only a photo), even if
  the food is Belgian. Do not put amounts or weights in the names; amount has its own field.
- unit: "ml" for drinks and other liquids you pour (water, coffee, milk, juice, soda, beer, wine), "g" for everything
  else, including soup and yoghurt. amount is in that unit.
- note: one short sentence on the biggest uncertainty (e.g. amount of oil or sauce), or an empty string.`;

const FOOD_SCHEMA = {
  type: 'object',
  properties: {
    meal_name: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' }, amount: { type: 'number' }, unit: { type: 'string', enum: ['g', 'ml'] },
          kcal: { type: 'number' }, protein_g: { type: 'number' }, carbs_g: { type: 'number' }, fat_g: { type: 'number' }
        },
        required: ['name', 'amount', 'unit', 'kcal', 'protein_g', 'carbs_g', 'fat_g'],
        additionalProperties: false
      }
    },
    confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
    note: { type: 'string' }
  },
  required: ['meal_name', 'items', 'confidence', 'note'],
  additionalProperties: false
};

// image: base64 JPEG without prefix (or null). previous + correction: redo an earlier estimate.
// thinking: true lets the model think first (off by default). See README "AI cost" for measurements.
export async function estimateMeal(key, model, { image, text, previous, correction, thinking = THINK_DEFAULT }) {
  const content = [];
  if (image) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } });
  let prompt = text ? `Description: ${text}` : 'No description given, estimate from the photo.';
  if (previous) {
    const prev = {
      meal_name: previous.meal_name,
      items: previous.items.map(i => ({ name: i.name, amount: i.grams, unit: i.unit || 'g', kcal: i.kcal, protein_g: i.p, carbs_g: i.c, fat_g: i.f }))
    };
    prompt += `\n\nYour previous estimate: ${JSON.stringify(prev)}\nCorrection from the user: ${correction}`;
  }
  content.push({ type: 'text', text: prompt });
  const body = {
    model, max_tokens: 8000, system: FOOD_SYSTEM,
    output_config: { format: { type: 'json_schema', schema: FOOD_SCHEMA } },
    messages: [{ role: 'user', content }]
  };
  // Both models think by default. Haiku turns it off with "disabled"; Sonnet 5.5 rejects that and uses "between_tools"
  // (no tools here, so no thinking at all).
  if (!thinking) body.thinking = { type: model.includes('sonnet') ? 'between_tools' : 'disabled' };
  const t0 = performance.now();
  const data = await post(key, body);
  const o = jsonAnswer(data);
  const usage = { in: data.usage?.input_tokens || 0, out: data.usage?.output_tokens || 0, cost: costOf(model, data.usage), seconds: (performance.now() - t0) / 1000 };
  const n = v => Math.max(0, +v || 0);
  return {
    name: o.meal_name || text || 'Meal',
    // Items keep the amount in `grams` (the field name predates ml); `unit` is set only for liquids.
    items: (o.items || []).map(i => ({
      name: i.name, grams: Math.round(n(i.amount)), ...(i.unit === 'ml' ? { unit: 'ml' } : {}), kcal: Math.round(n(i.kcal)),
      p: +n(i.protein_g).toFixed(1), c: +n(i.carbs_g).toFixed(1), f: +n(i.fat_g).toFixed(1)
    })),
    confidence: o.confidence, note: o.note || '', usage
  };
}

// ---------- physio sheet (Physio tab) ----------
// A sheet is read about once per physio visit and is often handwritten, so this always uses Sonnet: a few cents
// per sheet for clearly better reading. The model only transcribes; it never adds or suggests exercises.
export const SHEET_MODEL = 'claude-sonnet-5-5';
const SHEET_SYSTEM = `You transcribe exercise sheets that a physiotherapist gave to a patient. The photos may be printed,
handwritten, or a mix, and may show several pages of the same sheet.
Rules:
- List exactly the exercises on the sheet, in the order they appear. Never add, remove, merge, change or suggest
  exercises, and give no medical advice. If something is unreadable, leave that field empty and say so in "unreadable".
- Keep the sheet's own language for names, dose, cues and notes (do not translate), but put a short plain English
  name for each exercise in english_name (e.g. "clamshell", "calf stretch against wall", "bird dog").
- dose: sets, repetitions, hold times, sides and frequency as written, compact (e.g. "3 × 10, 5 s hold, 2× per day").
- target: what the exercise works on, only if the sheet says or the drawing makes it plain; otherwise empty.
- kind: "mobility" for stretches and range-of-motion, "strength" for strengthening or stability, "other" otherwise.
- cues: the form tips from the sheet, one short item each. notes: anything else written for that exercise.
- areas: the body areas the exercise works, from the allowed list (legs, hips = hips & glutes, core, back, upper =
  shoulders & arms, neck); usually one or two, empty if unclear.
- issue: the body part or problem the sheet is for (e.g. "Left knee"), in the sheet's language, or empty.
- date: the date on the sheet as YYYY-MM-DD, or empty if there is none.`;

const SHEET_SCHEMA = {
  type: 'object',
  properties: {
    issue: { type: 'string' },
    date: { type: 'string' },
    exercises: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' }, english_name: { type: 'string' },
          kind: { type: 'string', enum: ['mobility', 'strength', 'other'] },
          dose: { type: 'string' }, target: { type: 'string' },
          cues: { type: 'array', items: { type: 'string' } }, notes: { type: 'string' },
          areas: { type: 'array', items: { type: 'string', enum: ['legs', 'hips', 'core', 'back', 'upper', 'neck'] } }
        },
        required: ['name', 'english_name', 'kind', 'dose', 'target', 'cues', 'notes', 'areas'],
        additionalProperties: false
      }
    },
    unreadable: { type: 'string' }
  },
  required: ['issue', 'date', 'exercises', 'unreadable'],
  additionalProperties: false
};

// images: base64 JPEGs without prefix, one per page.
export async function readPhysioSheet(key, images) {
  const model = SHEET_MODEL;
  const content = images.map(data => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } }));
  content.push({ type: 'text', text: images.length > 1 ? `These ${images.length} photos are pages of one sheet.` : 'Here is the sheet.' });
  const body = {
    model, max_tokens: 8000, system: SHEET_SYSTEM,
    output_config: { format: { type: 'json_schema', schema: SHEET_SCHEMA } },
    messages: [{ role: 'user', content }],
    thinking: { type: 'between_tools' } // no tools here, so no thinking: see the food estimate
  };
  const t0 = performance.now();
  const data = await post(key, body);
  const o = jsonAnswer(data);
  const usage = { in: data.usage?.input_tokens || 0, out: data.usage?.output_tokens || 0, cost: costOf(model, data.usage), seconds: (performance.now() - t0) / 1000 };
  const s = v => String(v ?? '').trim();
  return {
    issue: s(o.issue), date: /^\d{4}-\d{2}-\d{2}$/.test(s(o.date)) ? s(o.date) : '', unreadable: s(o.unreadable),
    exercises: (o.exercises || []).map(e => ({
      name: s(e.name), englishName: s(e.english_name), kind: ['mobility', 'strength', 'other'].includes(e.kind) ? e.kind : 'other',
      dose: s(e.dose), target: s(e.target), cues: (e.cues || []).map(s).filter(Boolean).join('\n'), notes: s(e.notes),
      areas: [...new Set((e.areas || []).filter(a => ['legs', 'hips', 'core', 'back', 'upper', 'neck'].includes(a)))]
    })).filter(e => e.name),
    usage
  };
}

// Checks a key without spending anything: looks up the chosen model, which needs a valid key.
export async function testKey(key, model) {
  if (!key) throw new Error('Enter a key first.');
  let res;
  try { res = await fetch(`${API}/models/${encodeURIComponent(model)}`, { headers: headers(key) }); }
  catch { throw new Error('No connection to Anthropic. Check your internet and try again.'); }
  if (!res.ok) throw new Error(await apiError(res));
  const m = await res.json();
  return m.display_name || m.id || model;
}
