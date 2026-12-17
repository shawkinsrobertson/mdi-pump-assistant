// Populates the web demo build with a realistic week of data, through
// the exact same insert functions (and dedup/validation logic) every
// other caller uses — the one exception is glucose readings, seeded via
// one bulk statement instead of looping insertReadings row-by-row
// (thousands of individual awaited inserts through the sql.js queue would
// make the first paint noticeably slow; nothing about glucose readings
// needs per-row validation the way treatments/basal doses do).
//
// Only ever called from App.tsx, guarded by Platform.OS === 'web' — the
// native app always starts with a real, empty database.
import { openDatabaseSync } from './db/webSqlite';
import { insertTreatment } from './db/treatments';
import { insertBasalDose } from './db/basalDoses';
import { insertActivity } from './db/activities';
import { insertNoteEntry } from './db/noteEntries';
import { insertNightscoutTreatments } from './db/nightscoutTreatments';
import { insertInsight } from './db/insights';
import { readSettings, writeSettings, type Settings } from './settings';
import { computeTimeInRange } from './trends/timeInRange';
import { computeAgpSummary } from './trends/agp';
import type { GlucoseReading } from './glucose';
import type { NightscoutTreatment } from './nightscout/client';
import type { InsightPayload } from './insights/insightPayload';

const FIVE_MIN_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SEED_DAYS = 7;

// A smooth, bounded daily rhythm rather than real noise — dawn-phenomenon
// rise toward morning, post-meal bumps around typical meal hours,
// overnight settling — tuned to read as "a normal week," not a clinical
// claim about any real glucose pattern.
function baselineForHour(hour: number): number {
  const mealBumps = [8, 12.5, 18.5].map((mealHour) => {
    const distance = Math.min(Math.abs(hour - mealHour), 24 - Math.abs(hour - mealHour));
    return 38 * Math.exp(-(distance * distance) / 2.2);
  });
  const dawnRise = 10 * Math.exp(-(((hour - 6) % 24) ** 2) / 10);
  const overnightDip = hour >= 1 && hour <= 5 ? -8 : 0;
  return 108 + mealBumps.reduce((a, b) => a + b, 0) + dawnRise + overnightDip;
}

// Deterministic pseudo-random in roughly [-1, 1] — a pure function of the
// slot index, not Math.random(). This (and sgvAtSlot below) must stay
// algorithmically identical to netlify/functions/nightscout-entries.js's
// own copy of the same two functions: that mock's live 30s poll
// re-fetches this same trailing window on every call, and if the two
// used different formulas (or different _id schemes), a seeded row and a
// later live-polled row for the same real timestamp would both persist
// as separate, conflicting entries instead of the second cleanly
// overwriting the first with the same value — exactly the "duplicate/
// conflicting point in the chart" bug this replaced. See that file's own
// comment for the fuller history (an earlier version of each used
// Math.random() plus cross-call state, so even two calls to the *same*
// one re-rolled a different answer for an already-returned timestamp).
function hashNoise(slot: number): number {
  const x = Math.sin(slot * 12.9898) * 43758.5453;
  return 2 * (x - Math.floor(x)) - 1;
}

function sgvAtSlot(slot: number): number {
  const date = slot * FIVE_MIN_MS;
  const hour = new Date(date).getHours() + new Date(date).getMinutes() / 60;
  const target = baselineForHour(hour);
  const smoothedNoise = (hashNoise(slot) * 2 + hashNoise(slot - 1) + hashNoise(slot + 1)) / 4;
  return Math.round(Math.max(55, Math.min(260, target + smoothedNoise * 5)));
}

function buildGlucoseReadings(now: number): GlucoseReading[] {
  const nowSlot = Math.floor(now / FIVE_MIN_MS);
  const totalSlots = Math.floor((SEED_DAYS * DAY_MS) / FIVE_MIN_MS);
  const readings: GlucoseReading[] = [];
  for (let i = totalSlots; i >= 0; i--) {
    const slot = nowSlot - i;
    const date = slot * FIVE_MIN_MS;
    const hour = new Date(date).getHours() + new Date(date).getMinutes() / 60;
    // One brief overnight-low excursion and one brief post-meal-high
    // excursion partway through the week, so Time in Range reads as a
    // real (not 100%) percentage. Seed-only (not replicated in the live
    // mock, which only ever looks back ~12h) — safe because these land
    // 2 and 4 days before seed time, well outside the live poll's own
    // trailing window, so there's no later timestamp collision to stay
    // consistent with.
    const dayIndex = Math.floor(i / (DAY_MS / FIVE_MIN_MS));
    const lowExcursion = dayIndex === 2 && hour >= 2.5 && hour <= 3.5 ? -25 : 0;
    const highExcursion = dayIndex === 4 && hour >= 13 && hour <= 14 ? 35 : 0;
    const sgv = Math.max(55, Math.min(260, sgvAtSlot(slot) + lowExcursion + highExcursion));
    const prevSgv = sgvAtSlot(slot - 1);
    const delta = sgv - prevSgv;
    readings.push({
      sgv,
      date,
      dateString: new Date(date).toISOString(),
      delta,
      direction: delta > 4 ? 'SingleUp' : delta > 1 ? 'FortyFiveUp' : delta < -4 ? 'SingleDown' : delta < -1 ? 'FortyFiveDown' : 'Flat',
      noise: 0,
      _id: `demo-live-${date}`,
    });
  }
  return readings;
}

function bulkInsertReadings(readings: GlucoseReading[]): void {
  const db = openDatabaseSync('mdi-pump-assistant.db');
  db.execSync(`
    CREATE TABLE IF NOT EXISTS glucose_readings (
      source TEXT NOT NULL,
      external_id TEXT NOT NULL,
      sgv REAL NOT NULL,
      date INTEGER NOT NULL,
      date_string TEXT NOT NULL,
      delta REAL,
      direction TEXT,
      noise REAL,
      PRIMARY KEY (source, external_id)
    );
    CREATE INDEX IF NOT EXISTS idx_glucose_readings_date ON glucose_readings(date);
  `);
  const values = readings
    .map(
      (r) =>
        `('nightscout', '${r._id}', ${r.sgv}, ${r.date}, '${r.dateString}', ${r.delta}, '${r.direction}', ${r.noise})`,
    )
    .join(',');
  db.execSync(
    `INSERT OR REPLACE INTO glucose_readings (source, external_id, sgv, date, date_string, delta, direction, noise) VALUES ${values};`,
  );
}

const DEMO_PROFILE: Partial<Settings> = {
  name: 'Alex',
  isf: 50,
  carbRatio: 10,
  targetBG: 100,
  dia: 4,
  maxIOB: 8,
  basalSchedule: {
    type: 'glargine',
    customName: null,
    customDurationHours: null,
    units: 24,
    times: ['07:00'],
  },
};

async function seedTreatments(now: number): Promise<void> {
  const mealsPerDay: { hour: number; carbs: number; insulin: number }[] = [
    { hour: 7.5, carbs: 45, insulin: 4.5 },
    { hour: 12.25, carbs: 60, insulin: 6 },
    { hour: 18.75, carbs: 55, insulin: 5.5 },
  ];
  for (let day = SEED_DAYS - 1; day >= 0; day--) {
    for (const meal of mealsPerDay) {
      const createdAt = new Date(now - day * DAY_MS);
      createdAt.setHours(Math.floor(meal.hour), Math.round((meal.hour % 1) * 60), 0, 0);
      if (createdAt.getTime() > now) continue;
      await insertTreatment({
        eventType: 'Meal Bolus',
        insulin: meal.insulin,
        carbs: meal.carbs,
        createdAt: createdAt.toISOString(),
      }).catch(() => {});
    }
    // One correction every couple of days, mid-afternoon.
    if (day % 2 === 0) {
      const correctionAt = new Date(now - day * DAY_MS);
      correctionAt.setHours(15, 30, 0, 0);
      if (correctionAt.getTime() <= now) {
        await insertTreatment({
          eventType: 'Correction Bolus',
          insulin: 1.2,
          carbs: null,
          createdAt: correctionAt.toISOString(),
        }).catch(() => {});
      }
    }
  }
}

async function seedBasalDoses(now: number): Promise<void> {
  for (let day = SEED_DAYS - 1; day >= 0; day--) {
    const injectedAt = new Date(now - day * DAY_MS);
    injectedAt.setHours(7, 0, 0, 0);
    if (injectedAt.getTime() > now) continue;
    await insertBasalDose({ type: 'glargine', units: 24, injectedAt: injectedAt.toISOString() }).catch(() => {});
  }
}

async function seedActivitiesAndNotes(now: number): Promise<void> {
  const activities: { daysAgo: number; hour: number; intensity: 'low' | 'med' | 'high'; minutes: number }[] = [
    { daysAgo: 1, hour: 18, intensity: 'med', minutes: 30 },
    { daysAgo: 3, hour: 7.5, intensity: 'high', minutes: 45 },
    { daysAgo: 5, hour: 19, intensity: 'low', minutes: 20 },
  ];
  for (const a of activities) {
    const loggedAt = new Date(now - a.daysAgo * DAY_MS);
    loggedAt.setHours(Math.floor(a.hour), Math.round((a.hour % 1) * 60), 0, 0);
    await insertActivity({ intensity: a.intensity, durationMinutes: a.minutes, loggedAt: loggedAt.toISOString() }).catch(() => {});
  }

  const notes: { daysAgo: number; hour: number; text: string }[] = [
    { daysAgo: 2, hour: 11.5, text: 'Felt a bit low before lunch, treated with juice' },
    { daysAgo: 4, hour: 20, text: 'New infusion site today' },
  ];
  for (const n of notes) {
    const loggedAt = new Date(now - n.daysAgo * DAY_MS);
    loggedAt.setHours(Math.floor(n.hour), Math.round((n.hour % 1) * 60), 0, 0);
    await insertNoteEntry({ text: n.text, loggedAt: loggedAt.toISOString() }).catch(() => {});
  }
}

async function seedNightscoutTreatments(now: number): Promise<void> {
  const treatments: NightscoutTreatment[] = [];
  for (let day = SEED_DAYS - 1; day >= 0; day--) {
    const mealAt = new Date(now - day * DAY_MS);
    mealAt.setHours(8, 15, 0, 0);
    if (mealAt.getTime() <= now) {
      treatments.push({
        id: `demo-ns-meal-${day}`,
        eventType: 'Meal Bolus',
        insulin: 3.8,
        carbs: 38,
        createdAt: mealAt.toISOString(),
        notes: null,
      });
    }
    // A few Temp Basal noise entries per day — realistic closed-loop
    // upload volume, and exercises mergeEntries' unconditional Temp Basal
    // filter (lib/logbookEntry.ts) the same way a real synced account would.
    for (const hour of [9, 13, 21]) {
      const tempAt = new Date(now - day * DAY_MS);
      tempAt.setHours(hour, 0, 0, 0);
      if (tempAt.getTime() > now) continue;
      treatments.push({
        id: `demo-ns-tempbasal-${day}-${hour}`,
        eventType: 'Temp Basal',
        insulin: null,
        carbs: null,
        createdAt: tempAt.toISOString(),
        notes: null,
      });
    }
  }
  await insertNightscoutTreatments(treatments).catch(() => {});
}

async function seedInsight(readings: GlucoseReading[], now: number): Promise<void> {
  const rangeLow = 70;
  const rangeHigh = 180;
  const timeInRange = computeTimeInRange(readings, rangeLow, rangeHigh);
  const glucoseSummary = computeAgpSummary(readings);

  const payload: InsightPayload = {
    generatedAt: new Date(now).toISOString(),
    windowDays: SEED_DAYS,
    rangeLow,
    rangeHigh,
    readingCount: readings.length,
    timeInRange,
    glucoseSummary,
    severeLowCount: 1,
    severeHighCount: 0,
    overnightLowPct: 14,
    treatmentsLogged: {
      carbEntries: SEED_DAYS * 3,
      insulinEntries: SEED_DAYS * 3 + Math.ceil(SEED_DAYS / 2),
      activityEntries: 3,
      noteEntries: 2,
    },
    importedHealthData: null,
  };

  const insight = {
    summary:
      'Your glucose stayed mostly in range this week, with a bit more variability after dinner and one overnight low worth a look.',
    patterns: [
      { observation: 'One overnight low around 3 AM mid-week', confidence: 'High confidence' },
      { observation: 'Morning readings are consistently well-controlled', confidence: 'Moderate confidence' },
      { observation: 'Afternoon readings trend slightly higher after lunch', confidence: 'Low confidence' },
    ],
    considerations: [
      'Consider a slightly smaller correction before bed on days with evening activity',
      'Current morning routine appears to be working well',
    ],
    doctor_discussion_topics: ['Ask about adjusting the lunchtime carb ratio'],
  };

  await insertInsight({
    generatedAt: new Date(now).toISOString(),
    payload,
    insight,
    source: 'scheduled',
  }).catch(() => {});
}

let seeded = false;

export async function seedWebDemoData(): Promise<void> {
  if (seeded) return;
  seeded = true;

  const now = Date.now();
  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const current = await readSettings();
  await writeSettings({
    ...current,
    ...DEMO_PROFILE,
    glucoseSource: 'nightscout',
    nightscoutUrl: origin,
    nightscoutToken: 'demo-token',
    nightscoutLastSyncedAt: new Date(now).toISOString(),
    nightscoutSyncBackfilled: true,
  });

  const readings = buildGlucoseReadings(now);
  bulkInsertReadings(readings);

  await Promise.all([
    seedTreatments(now),
    seedBasalDoses(now),
    seedActivitiesAndNotes(now),
    seedNightscoutTreatments(now),
  ]);
  await seedInsight(readings, now);
}
