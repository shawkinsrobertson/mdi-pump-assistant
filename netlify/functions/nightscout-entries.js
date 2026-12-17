// Mock Nightscout "entries" endpoint for the web demo build — serves
// /api/v1/entries/sgv.json (routed here via netlify.toml's redirects).
// Deliberately self-contained (no imports from this repo's lib/, which
// pulls in react-native/AsyncStorage-aware modules that have no business
// bundling into a Node serverless function) — just enough of the same
// daily-rhythm curve lib/demoSeed.ts seeds locally, generated fresh and
// ending "now" on every request, so the Dashboard's live 30s poll
// (lib/GlucoseContext.tsx) has something new to show while someone's
// actually looking at the demo.
const FIVE_MIN_MS = 5 * 60 * 1000;

function baselineForHour(hour) {
  const mealBumps = [8, 12.5, 18.5].map((mealHour) => {
    const distance = Math.min(Math.abs(hour - mealHour), 24 - Math.abs(hour - mealHour));
    return 38 * Math.exp(-(distance * distance) / 2.2);
  });
  const dawnRise = 10 * Math.exp(-(((hour - 6) % 24) ** 2) / 10);
  const overnightDip = hour >= 1 && hour <= 5 ? -8 : 0;
  return 108 + mealBumps.reduce((a, b) => a + b, 0) + dawnRise + overnightDip;
}

// Deterministic pseudo-random in roughly [-1, 1] — a pure function of the
// slot index, not Math.random(). This is the actual fix for readings that
// "looked unrealistic": the original version used Math.random() plus a
// recursive pull-toward-target that depended on where the previous
// invocation's loop happened to start, so every independent request (the
// Dashboard's live 30s poll is a fresh Lambda invocation each time, with
// no memory of the last one) re-rolled a brand new random realization of
// the *entire* trailing window — including timestamps already returned
// and persisted on an earlier poll. Since each entry's `_id` is derived
// from its own timestamp, insertReadings' `INSERT OR REPLACE` then
// silently overwrote already-stored past readings with a different
// random value every ~30 seconds, i.e. the chart's history visibly
// reshuffled itself while someone was looking at it. Making every slot's
// value a pure function of the slot alone means two independent requests
// (polls) agree exactly on any shared past timestamp, the same way a real
// Nightscout server's already-recorded readings don't change underneath
// you.
function hashNoise(slot) {
  const x = Math.sin(slot * 12.9898) * 43758.5453;
  return 2 * (x - Math.floor(x)) - 1;
}

function sgvAtSlot(slot) {
  const date = slot * FIVE_MIN_MS;
  const hour = new Date(date).getHours() + new Date(date).getMinutes() / 60;
  const target = baselineForHour(hour);
  // Averaging a slot's own noise with its fixed neighbors' smooths the
  // curve slightly without needing any cross-slot state — each term here
  // is still a pure function of a fixed slot index.
  const smoothedNoise = (hashNoise(slot) * 2 + hashNoise(slot - 1) + hashNoise(slot + 1)) / 4;
  return Math.round(Math.max(55, Math.min(260, target + smoothedNoise * 5)));
}

function buildEntries(count) {
  const nowSlot = Math.floor(Date.now() / FIVE_MIN_MS);
  const entries = [];
  for (let i = count - 1; i >= 0; i--) {
    const slot = nowSlot - i;
    const date = slot * FIVE_MIN_MS;
    const sgv = sgvAtSlot(slot);
    const delta = sgv - sgvAtSlot(slot - 1);
    entries.push({
      _id: `demo-live-${date}`,
      sgv,
      date,
      dateString: new Date(date).toISOString(),
      delta,
      direction: delta > 4 ? 'SingleUp' : delta > 1 ? 'FortyFiveUp' : delta < -4 ? 'SingleDown' : delta < -1 ? 'FortyFiveDown' : 'Flat',
      noise: 0,
    });
  }
  // Nightscout's own sgv.json returns newest-first.
  return entries.reverse();
}

exports.handler = async (event) => {
  const count = Math.min(500, Number(event.queryStringParameters?.count) || 144);
  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify(buildEntries(count)),
  };
};
