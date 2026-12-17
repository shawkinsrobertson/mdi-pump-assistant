// Web counterpart of glucoseReadings.ts — see lib/db/webSqlite.ts's own
// comment for why this exists. Only the import below differs.
import { openDatabaseSync, type WebSqliteDatabase as SQLiteDatabase } from './webSqlite';
import type { GlucoseReading } from '../glucose';

let db: SQLiteDatabase | null = null;

function getDb(): SQLiteDatabase {
  if (!db) {
    db = openDatabaseSync('mdi-pump-assistant.db');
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
  }
  return db;
}

interface GlucoseReadingRow {
  source: string;
  external_id: string;
  sgv: number;
  date: number;
  date_string: string;
  delta: number | null;
  direction: string | null;
  noise: number | null;
}

function fromRow(row: GlucoseReadingRow): GlucoseReading {
  return {
    sgv: row.sgv,
    date: row.date,
    dateString: row.date_string,
    delta: row.delta ?? 0,
    direction: row.direction ?? 'None',
    noise: row.noise ?? 0,
    _id: row.external_id,
  };
}

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

export async function insertReadings(source: string, readings: GlucoseReading[]): Promise<void> {
  if (readings.length === 0) return;
  const database = getDb();
  for (const r of readings) {
    await database.runAsync(
      `INSERT OR REPLACE INTO glucose_readings
         (source, external_id, sgv, date, date_string, delta, direction, noise)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [source, r._id, r.sgv, r.date, r.dateString, r.delta, r.direction, r.noise],
    );
  }
  await database.runAsync(`DELETE FROM glucose_readings WHERE date < ?`, [Date.now() - RETENTION_MS]);
}

export async function getReadingsSince(sinceMs: number): Promise<GlucoseReading[]> {
  const database = getDb();
  const rows = await database.getAllAsync<GlucoseReadingRow>(
    `SELECT * FROM glucose_readings WHERE date >= ? ORDER BY date ASC`,
    [sinceMs],
  );
  return rows.map(fromRow);
}

export async function getRecentReadingsBySource(source: string, limit: number): Promise<GlucoseReading[]> {
  const database = getDb();
  const rows = await database.getAllAsync<GlucoseReadingRow>(
    `SELECT * FROM glucose_readings WHERE source = ? ORDER BY date DESC LIMIT ?`,
    [source, limit],
  );
  return rows.map(fromRow);
}

export async function getReadingsSinceBySource(source: string, sinceMs: number): Promise<GlucoseReading[]> {
  const database = getDb();
  const rows = await database.getAllAsync<GlucoseReadingRow>(
    `SELECT * FROM glucose_readings WHERE source = ? AND date >= ? ORDER BY date ASC`,
    [source, sinceMs],
  );
  return rows.map(fromRow);
}

export async function deleteReading(source: string, externalId: string): Promise<void> {
  const database = getDb();
  await database.runAsync(`DELETE FROM glucose_readings WHERE source = ? AND external_id = ?`, [source, externalId]);
}

export async function getReadingsSinceWithSource(
  sinceMs: number,
): Promise<Array<{ source: string; reading: GlucoseReading }>> {
  const database = getDb();
  const rows = await database.getAllAsync<GlucoseReadingRow>(
    `SELECT * FROM glucose_readings WHERE date >= ? ORDER BY date ASC`,
    [sinceMs],
  );
  return rows.map((row) => ({ source: row.source, reading: fromRow(row) }));
}
