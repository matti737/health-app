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
