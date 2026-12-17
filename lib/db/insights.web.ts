// Web counterpart of insights.ts — see lib/db/webSqlite.ts's own comment
// for why this exists. Only the import below differs.
import { openDatabaseSync, type WebSqliteDatabase as SQLiteDatabase } from './webSqlite';

export type InsightSource = 'scheduled' | 'manual';

export interface InsightRecord {
  id: number;
  generatedAt: string; // ISO 8601
  payload: unknown;
  insight: unknown;
  source: InsightSource;
}

export interface NewInsight {
  generatedAt: string;
  payload: unknown;
  insight: unknown;
  source: InsightSource;
}

let db: SQLiteDatabase | null = null;

function getDb(): SQLiteDatabase {
  if (!db) {
    db = openDatabaseSync('mdi-pump-assistant.db');
    db.execSync(`
      CREATE TABLE IF NOT EXISTS insights (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        generated_at TEXT NOT NULL,
        payload TEXT NOT NULL,
        insight TEXT NOT NULL,
        source TEXT NOT NULL
      );
    `);
  }
  return db;
}

interface InsightRow {
  id: number;
  generated_at: string;
  payload: string;
  insight: string;
  source: InsightSource;
}

function fromRow(row: InsightRow): InsightRecord {
  return {
    id: row.id,
    generatedAt: row.generated_at,
    payload: JSON.parse(row.payload),
    insight: JSON.parse(row.insight),
    source: row.source,
  };
}

export async function insertInsight(input: NewInsight): Promise<InsightRecord> {
  const database = getDb();
  const result = await database.runAsync(
    `INSERT INTO insights (generated_at, payload, insight, source) VALUES (?, ?, ?, ?)`,
    [input.generatedAt, JSON.stringify(input.payload), JSON.stringify(input.insight), input.source],
  );
  return {
    id: result.lastInsertRowId,
    generatedAt: input.generatedAt,
    payload: input.payload,
    insight: input.insight,
    source: input.source,
  };
}

export async function getLatestInsight(): Promise<InsightRecord | null> {
  const database = getDb();
  const row = await database.getFirstAsync<InsightRow>(`SELECT * FROM insights ORDER BY generated_at DESC LIMIT 1`);
  return row ? fromRow(row) : null;
}
