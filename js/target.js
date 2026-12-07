// Daily calorie target: Mifflin-St Jeor BMR x activity factor, adjusted for goal and pace.
// Guard rails: never more than a 500 kcal/day deficit (or surplus), never below a safe floor
// (1500 kcal men / 1200 kcal women). The result is an estimate, not medical advice.

export const ACTIVITY = {
  sedentary: { factor: 1.2,   label: 'Mostly sitting', hint: 'Desk job, little walking' },
  light:     { factor: 1.375, label: 'Lightly active', hint: 'On your feet part of the day, some walking' },
  moderate:  { factor: 1.55,  label: 'Active',         hint: 'On your feet most of the day' },
  very:      { factor: 1.725, label: 'Very active',    hint: 'Physical job, lots of moving or lifting' }
};
export const GOALS = { lose: 'Lose weight', maintain: 'Stay the same', gain: 'Gain weight' };
export const PACES = [0.25, 0.5];        // kg per week
export const KCAL_PER_KG = 7700;         // rough energy content of 1 kg body weight
export const MAX_ADJUST = 500;           // max daily deficit or surplus
export const FLOOR = { male: 1500, female: 1200 };

export function ageFrom(birthDate, on = new Date()) {
  if (!birthDate) return null;
  const b = new Date(birthDate + 'T00:00:00');
  if (isNaN(b)) return null;
  let a = on.getFullYear() - b.getFullYear();
  if (on.getMonth() < b.getMonth() || (on.getMonth() === b.getMonth() && on.getDate() < b.getDate())) a--;
  return a;
}

const round10 = n => Math.round(n / 10) * 10;
const fmt = n => Math.round(n).toLocaleString('en-GB');

// profile: { sex, birthDate, heightCm, activity, goal, pace }, weightKg: latest weigh-in
// Returns { ok: false, missing: [...] } or { ok: true, kcal, bmr, tdee, adjust, steps: [...], notes: [...] }
export function calcTarget(profile = {}, weightKg, on = new Date()) {
  const p = profile || {};
  const age = ageFrom(p.birthDate, on);
  const missing = [];
  if (!FLOOR[p.sex]) missing.push('sex');
  if (!(age >= 1)) missing.push('birth date');
  if (!(p.heightCm > 0)) missing.push('height');
  if (!(weightKg > 0)) missing.push('weight');
  if (!ACTIVITY[p.activity]) missing.push('activity level');
  if (!GOALS[p.goal]) missing.push('goal');
  if (missing.length) return { ok: false, missing };

  const notes = [];
  const sexConst = p.sex === 'male' ? 5 : -161;
  const bmr = 10 * weightKg + 6.25 * p.heightCm - 5 * age + sexConst;
  const act = ACTIVITY[p.activity];
  const tdee = bmr * act.factor;

  const steps = [
    { label: 'Resting burn (BMR)', value: bmr,
      how: `Mifflin-St Jeor: 10 × ${weightKg} kg + 6.25 × ${p.heightCm} cm − 5 × ${age} y ${p.sex === 'male' ? '+ 5' : '− 161'}` },
    { label: 'Everyday burn', value: tdee,
      how: `BMR × ${act.factor} (${act.label.toLowerCase()})` }
  ];

  let adjust = 0;
  if (p.goal !== 'maintain') {
    const pace = PACES.includes(+p.pace) ? +p.pace : PACES[0];
    const wanted = pace * KCAL_PER_KG / 7;
    adjust = Math.min(wanted, MAX_ADJUST) * (p.goal === 'lose' ? -1 : 1);
    steps.push({ label: p.goal === 'lose' ? 'Deficit' : 'Surplus', value: adjust, signed: true,
      how: `${pace} kg/week ≈ ${fmt(wanted)} kcal/day` + (wanted > MAX_ADJUST ? `, capped at ${MAX_ADJUST}` : '') });
  }

  let kcal = tdee + adjust;
  if (p.goal === 'lose') {
    // Never below the safe floor; if everyday burn itself is under the floor, eat at maintenance instead.
    const floor = Math.min(FLOOR[p.sex], tdee);
    if (kcal < floor) {
      steps.push({ label: 'Safe minimum', value: floor - kcal, signed: true, how: 'raised back up to the floor' });
      kcal = floor;
      notes.push(floor === FLOOR[p.sex]
        ? `Raised to the safe minimum of ${fmt(floor)} kcal, so weight loss will be slower than the chosen pace.`
        : `Your everyday burn is below ${fmt(FLOOR[p.sex])} kcal, so the target stays at maintenance. Talk to a doctor or dietitian before eating less.`);
    }
  }
  kcal = round10(kcal);
  steps.push({ label: 'Daily target', value: kcal, how: 'rounded to the nearest 10', total: true });

  if (age < 18) notes.push('This formula is meant for adults; under 18 the estimate is less reliable.');
  notes.push('Workouts you log on the Exercise tab are added on top, so pick the activity level for your normal day without workouts.');
  return { ok: true, kcal, bmr, tdee, adjust, age, steps, notes };
}
