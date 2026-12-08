// Claude API calls straight from the phone with the user's own key (no server in between).
// The key is read from IndexedDB at call time and is only ever sent to api.anthropic.com.

export const MODELS = {
  'claude-haiku-5-5': 'Claude Haiku 5.5: fast and cheapest',
  'claude-sonnet-5-5': 'Claude Sonnet 5.5: more careful, about 20× the cost'
};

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
const FOOD_SYSTEM = `You estimate the nutrition of meals from a photo and/or a short description.
The user lives in Belgium: assume typical Belgian/European dishes, products and portion sizes.
Rules:
- Break the meal into its main components (at most 8). Group minor things (herbs, spices) into the nearest component.
- If the amount is unclear, assume one normal adult serving of what is shown or described.
- Account realistically for hidden calories: cooking oil, butter, sauces, dressings, cheese.
- If the user gives a correction, apply it and re-estimate everything consistently.
- meal_name and item names: short, in the same language the user wrote in (English if only a photo).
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
          name: { type: 'string' }, grams: { type: 'number' }, kcal: { type: 'number' },
          protein_g: { type: 'number' }, carbs_g: { type: 'number' }, fat_g: { type: 'number' }
        },
        required: ['name', 'grams', 'kcal', 'protein_g', 'carbs_g', 'fat_g'],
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
export async function estimateMeal(key, model, { image, text, previous, correction }) {
  const content = [];
  if (image) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } });
  let prompt = text ? `Description: ${text}` : 'No description given, estimate from the photo.';
  if (previous) prompt += `\n\nYour previous estimate: ${JSON.stringify(previous)}\nCorrection from the user: ${correction}`;
  content.push({ type: 'text', text: prompt });
  const data = await post(key, {
    model, max_tokens: 2000, system: FOOD_SYSTEM,
    output_config: { format: { type: 'json_schema', schema: FOOD_SCHEMA } },
    messages: [{ role: 'user', content }]
  });
  const o = jsonAnswer(data);
  const n = v => Math.max(0, +v || 0);
  return {
    name: o.meal_name || text || 'Meal',
    items: (o.items || []).map(i => ({
      name: i.name, grams: Math.round(n(i.grams)), kcal: Math.round(n(i.kcal)),
      p: +n(i.protein_g).toFixed(1), c: +n(i.carbs_g).toFixed(1), f: +n(i.fat_g).toFixed(1)
    })),
    confidence: o.confidence, note: o.note || ''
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
