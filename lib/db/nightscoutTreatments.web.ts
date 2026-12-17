// Web counterpart of nightscoutTreatments.ts — see lib/db/webSqlite.ts's
// own comment for why this exists. Only the import below differs.
import { openDatabaseSync, type WebSqliteDatabase as SQLiteDatabase } from './webSqlite';
import type { NightscoutTreatment } from '../nightscout/client';

export interface NightscoutTreatmentRecord {
  id: string;
  eventType: string | null;
  insulin: number | null;
  carbs: number | null;
  createdAt: string; // ISO 8601
  notes: string | null;
}

let db: SQLiteDatabase | null = null;

function getDb(): SQLiteDatabase {
  if (!db) {
    db = openDatabaseSync('mdi-pump-assistant.db');
    db.execSync(`
      CREATE TABLE IF NOT EXISTS nightscout_treatments (
        id TEXT PRIMARY KEY,
        event_type TEXT,
        insulin REAL,
        carbs REAL,
        created_at TEXT NOT NULL,
        notes TEXT
      );
    `);
  }
  return db;
}

interface NightscoutTreatmentRow {
  id: string;
  event_type: string | null;
  insulin: number | null;
  carbs: number | null;
  created_at: string;
  notes: string | null;
}

function fromRow(row: NightscoutTreatmentRow): NightscoutTreatmentRecord {
  return {
    id: row.id,
    eventType: row.event_type,
    insulin: row.insulin,
    carbs: row.carbs,
    createdAt: row.created_at,
    notes: row.notes,
  };
}

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

async function getAllTreatments(): Promise<NightscoutTreatmentRecord[]> {
  const database = getDb();
  const rows = await database.getAllAsync<NightscoutTreatmentRow>(`SELECT * FROM nightscout_treatments`);
  return rows.map(fromRow);
}

async function pruneOldTreatments(): Promise<void> {
  const cutoffMs = Date.now() - RETENTION_MS;
  const all = await getAllTreatments();
  const staleIds = all.filter((t) => new Date(t.createdAt).getTime() < cutoffMs).map((t) => t.id);
  if (staleIds.length === 0) return;
  const database = getDb();
  const CHUNK = 500;
  for (let i = 0; i < staleIds.length; i += CHUNK) {
    const chunk = staleIds.slice(i, i + CHUNK);
    await database.runAsync(`DELETE FROM nightscout_treatments WHERE id IN (${chunk.map(() => '?').join(',')})`, chunk);
  }
}

export async function insertNightscoutTreatments(treatments: NightscoutTreatment[]): Promise<void> {
  if (treatments.length === 0) return;
  const database = getDb();
  for (const t of treatments) {
    await database.runAsync(
      `INSERT OR REPLACE INTO nightscout_treatments (id, event_type, insulin, carbs, created_at, notes)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [t.id, t.eventType, t.insulin, t.carbs, t.createdAt, t.notes],
    );
  }
  await pruneOldTreatments();
}

export async function getRecentNightscoutTreatments(limit: number): Promise<NightscoutTreatmentRecord[]> {
  const all = await getAllTreatments();
  return all.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, limit);
}

export async function getNightscoutTreatmentsSince(sinceMs: number): Promise<NightscoutTreatmentRecord[]> {
  const all = await getAllTreatments();
  return all
    .filter((t) => new Date(t.createdAt).getTime() >= sinceMs)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

export async function deleteNightscoutTreatment(id: string): Promise<void> {
  const database = getDb();
  await database.runAsync(`DELETE FROM nightscout_treatments WHERE id = ?`, [id]);
}
