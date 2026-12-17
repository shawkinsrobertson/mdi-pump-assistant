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

function buildEntries(count) {
  const now = Date.now();
  const entries = [];
  let prevSgv = baselineForHour(new Date(now - count * FIVE_MIN_MS).getHours());
  for (let i = count - 1; i >= 0; i--) {
    const date = now - i * FIVE_MIN_MS;
    const hour = new Date(date).getHours() + new Date(date).getMinutes() / 60;
    const target = baselineForHour(hour);
    const pulled = prevSgv + (target - prevSgv) * 0.2;
    const noise = (Math.random() - 0.5) * 2.5;
    const sgv = Math.round(Math.max(55, Math.min(260, pulled + noise)));
    const delta = entries.length > 0 ? sgv - prevSgv : 0;
    prevSgv = sgv;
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
