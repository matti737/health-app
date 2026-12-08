// Open Food Facts product search (free, open data, no key). Uses the search service at search.openfoodfacts.org,
// which allows calls from other sites; the old /cgi/search.pl page now needs an OFF login.
// Only the search words are sent. Nutrition values are per 100 g (or 100 ml) as printed on the pack.

const SEARCH = 'https://search.openfoodfacts.org/search';
const FIELDS = 'code,product_name,product_name_nl,product_name_fr,product_name_en,generic_name,brands,quantity,serving_quantity,serving_quantity_unit,product_quantity_unit,nutrition_data_per,nutriments';
// Drinks: OFF's unit fields are filled in unevenly, so any sign of a liquid counts (incl. "33 cl" in the quantity text).
const isLiquid = h => h.product_quantity_unit === 'ml' || h.serving_quantity_unit === 'ml' || h.nutrition_data_per === '100ml' ||
  /\d\s*(ml|cl|dl|l)\b/i.test(h.quantity || '');

const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;
// Brands sometimes come back as taxonomy tags ("xx:albert-heijn"): make them readable.
const cleanBrand = b => String(b || '').replace(/^[a-z]{2}:/, '').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

function toProduct(h) {
  const n = h.nutriments || {};
  let kcal = num(n['energy-kcal_100g']);
  if (kcal == null && num(n.energy_100g) != null) kcal = n.energy_100g / 4.184; // only kJ given
  const name = h.product_name || h.product_name_nl || h.product_name_en || h.product_name_fr || h.generic_name;
  if (kcal == null || !name) return null;
  const brands = Array.isArray(h.brands) ? h.brands : String(h.brands || '').split(',');
  const unit = isLiquid(h) ? 'ml' : 'g';
  const serving = num(h.serving_quantity);
  // A serving given in the other unit (e.g. "4 g" on a can of cola) is a data error: leave it out.
  const servingOk = serving && serving > 0 && serving < 2000 && (!h.serving_quantity_unit || h.serving_quantity_unit === unit);
  return {
    code: h.code,
    name: String(name).trim(),
    brand: cleanBrand(brands[0]?.trim()),
    quantity: h.quantity || '',
    unit,
    servingG: servingOk ? serving : null,
    per100: { kcal, p: num(n.proteins_100g) ?? 0, c: num(n.carbohydrates_100g) ?? 0, f: num(n.fat_100g) ?? 0 }
  };
}

export async function searchProducts(q) {
  const url = `${SEARCH}?q=${encodeURIComponent(q)}&page_size=25&langs=nl,fr,en&fields=${FIELDS}`;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
  let res;
  try { res = await fetch(url, { signal: ctl.signal }); }
  catch { throw new Error(navigator.onLine === false ? 'You are offline. Product search needs internet.' : 'Open Food Facts did not answer. Try again in a moment.'); }
  finally { clearTimeout(t); }
  if (res.status === 429) throw new Error('Too many searches in a short time. Wait a minute and try again.');
  if (!res.ok) throw new Error(`Open Food Facts search failed (${res.status}).`);
  const data = await res.json();
  return (data.hits || []).map(toProduct).filter(Boolean);
}

// Looks up one product by its barcode. Returns null if Open Food Facts doesn't know it or has no kcal for it.
export async function productByCode(code) {
  const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${FIELDS}`;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
  let res;
  try { res = await fetch(url, { signal: ctl.signal }); }
  catch { throw new Error(navigator.onLine === false ? 'You are offline. Barcode lookup needs internet.' : 'Open Food Facts did not answer. Try again in a moment.'); }
  finally { clearTimeout(t); }
  if (res.status === 404) return null;
  if (res.status === 429) throw new Error('Too many lookups in a short time. Wait a minute and try again.');
  if (!res.ok) throw new Error(`Open Food Facts lookup failed (${res.status}).`);
  const data = await res.json();
  return data.status === 1 && data.product ? toProduct({ code, ...data.product }) : null;
}

// One logged item for an amount (g, or ml for drinks) of a product, in the same shape as AI and manual items.
export function itemFrom(product, grams) {
  const k = grams / 100, p = product.per100;
  return {
    name: product.brand ? `${product.name} (${product.brand})` : product.name,
    grams: Math.round(grams), ...(product.unit === 'ml' ? { unit: 'ml' } : {}), kcal: Math.round(p.kcal * k),
    p: +(p.p * k).toFixed(1), c: +(p.c * k).toFixed(1), f: +(p.f * k).toFixed(1)
  };
}
