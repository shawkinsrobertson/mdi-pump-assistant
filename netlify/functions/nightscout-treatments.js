// Mock Nightscout "treatments" endpoint for the web demo build — serves
// /api/v1/treatments.json (routed here via netlify.toml's redirects).
// Deliberately self-contained, same reasoning as nightscout-entries.js.
//
// This is also what makes the demo a genuine exercise of the pagination
// fix (lib/nightscout/client.ts's fetchNightscoutTreatments): like a real
// closed-loop system, it emits a Temp Basal entry every 5 minutes across
// the whole requested window, so a 7-day sync easily has 1000+ matching
// documents — far past the `count=200` cap a single request would be
// limited to. Since this function is stateless (a fresh invocation per
// request, no memory of previous pages), every entry's existence and id
// are a pure, deterministic function of its own 5-minute-aligned
// timestamp — so two independent requests for overlapping ranges (as the
// real pagination loop makes) always agree on the same underlying set,
// the same way a real database would.
const FIVE_MIN_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const EARLIEST_MS_AGO = 60 * DAY_MS; // matches a realistic retention window

function dayStart(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function entriesInRange(gteMs, lteMs) {
  const clampedGte = Math.max(gteMs, Date.now() - EARLIEST_MS_AGO);
  const entries = [];

  // Temp Basal noise — one every 5 minutes, aligned to the epoch so
  // every invocation derives the exact same grid regardless of the
  // window it was asked about.
  const firstSlot = Math.ceil(clampedGte / FIVE_MIN_MS) * FIVE_MIN_MS;
  for (let t = firstSlot; t <= lteMs; t += FIVE_MIN_MS) {
    entries.push({
      _id: `demo-temp-${t}`,
      eventType: 'Temp Basal',
      insulin: null,
      carbs: null,
      created_at: new Date(t).toISOString(),
      notes: null,
    });
  }

  // Meal/Correction boluses — fixed times per calendar day, same pattern
  // as lib/demoSeed.ts's local seed data.
  const meals = [
    { hour: 7.5, carbs: 45, insulin: 4.5 },
    { hour: 12.25, carbs: 60, insulin: 6 },
    { hour: 18.75, carbs: 55, insulin: 5.5 },
  ];
  for (let day = dayStart(clampedGte); day <= lteMs; day += DAY_MS) {
    for (const meal of meals) {
      const t = day + meal.hour * 60 * 60 * 1000;
      if (t < clampedGte || t > lteMs) continue;
      entries.push({
        _id: `demo-meal-${day}`,
        eventType: 'Meal Bolus',
        insulin: meal.insulin,
        carbs: meal.carbs,
        created_at: new Date(t).toISOString(),
        notes: null,
      });
    }
    const correctionT = day + 15.5 * 60 * 60 * 1000;
    if (correctionT >= clampedGte && correctionT <= lteMs && Math.floor(day / DAY_MS) % 2 === 0) {
      entries.push({
        _id: `demo-correction-${day}`,
        eventType: 'Correction Bolus',
        insulin: 1.2,
        carbs: null,
        created_at: new Date(correctionT).toISOString(),
        notes: null,
      });
    }
  }

  return entries;
}

exports.handler = async (event) => {
  const params = event.queryStringParameters || {};
  const count = Math.min(1000, Number(params.count) || 200);
  const gteIso = params['find[created_at][$gte]'];
  const lteIso = params['find[created_at][$lte]'];
  const gteMs = gteIso ? Date.parse(gteIso) : Date.now() - EARLIEST_MS_AGO;
  const lteMs = lteIso ? Date.parse(lteIso) : Date.now();

  const matching = entriesInRange(gteMs, lteMs).sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  );

  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify(matching.slice(0, count)),
  };
};
