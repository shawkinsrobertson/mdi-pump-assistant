// A drop-in stand-in for expo-sqlite's openDatabaseSync, used only by
// each lib/db/*.ts module's `.web.ts` counterpart. expo-sqlite itself
// does not run in a browser (no SharedArrayBuffer / cross-origin
// isolation in a plain static deploy — see AGENTS.md's Verification
// notes), so the web build needs a real SQLite engine that does: sql.js
// (SQLite compiled to WASM) backs this instead of a native binding.
//
// Every `.web.ts` file that imports this is otherwise byte-for-byte
// identical to its native sibling — same schema, same SQL strings, same
// dedup/time-window logic — so the two can never silently drift apart in
// behavior; only this one import changes.
//
// sql.js's own init is async (it fetches and instantiates a .wasm
// binary), but expo-sqlite's openDatabaseSync is synchronous and every
// lib/db/*.ts file's getDb() calls `.execSync(...)` immediately after it,
// in the same tick, assuming that schema setup has already happened by
// the time any later `.runAsync()`/`.getAllAsync()` call runs. Rather
// than making openDatabaseSync itself async (which would mean changing
// every caller), this queues every operation — execSync included — onto
// one per-database serial promise chain, so they still execute in the
// exact order they were called, regardless of how long the wasm load
// takes to resolve.
import initSqlJs, { type BindParams, type Database as SqlJsDatabase } from 'sql.js';

export interface WebSqliteDatabase {
  execSync(sql: string): void;
  runAsync(sql: string, params?: unknown[]): Promise<{ lastInsertRowId: number; changes: number }>;
  getAllAsync<T>(sql: string, params?: unknown[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, params?: unknown[]): Promise<T | null>;
}

// The wasm binary is copied to the web export's root alongside index.html
// (see the Netlify build command) — fetched as a plain static asset, not
// bundled through Metro, since sql.js locates it at runtime by URL rather
// than by import.
function loadSqlJsDatabase(): Promise<SqlJsDatabase> {
  return initSqlJs({ locateFile: () => '/sql-wasm.wasm' }).then((SQL) => new SQL.Database());
}

const sqlJsDbCache = new Map<string, Promise<SqlJsDatabase>>();

function getSqlJsDb(name: string): Promise<SqlJsDatabase> {
  let promise = sqlJsDbCache.get(name);
  if (!promise) {
    promise = loadSqlJsDatabase();
    sqlJsDbCache.set(name, promise);
  }
  return promise;
}

function bindable(params: unknown[]): BindParams {
  // sql.js's own binder is stricter about `undefined` than expo-sqlite's
  // is — every lib/db/*.ts file already passes `null` for "no value", so
  // this only guards against the rare optional-field omission. The cast
  // reflects that every lib/db/*.ts caller only ever passes SQLite's own
  // bindable primitives (string/number/null) — unknown[] is just this
  // interface staying param-shape-agnostic like expo-sqlite's own does.
  return params.map((p) => (p === undefined ? null : p)) as BindParams;
}

function wrapDatabase(name: string): WebSqliteDatabase {
  let queueTail: Promise<unknown> = Promise.resolve();

  function schedule<T>(fn: (db: SqlJsDatabase) => T): Promise<T> {
    const result = queueTail.then(async () => fn(await getSqlJsDb(name)));
    // Keeps the queue moving even if this op rejected, so one failed
    // statement (e.g. a retried migration) doesn't stall everything
    // queued behind it — the rejection itself still reaches whoever
    // called this particular operation, via the returned `result`.
    queueTail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  return {
    execSync(sql: string) {
      // Fire-and-forget, matching expo-sqlite's own synchronous
      // execSync — nothing reads a return value, and every caller's own
      // try/catch around a retried ALTER TABLE is there for a native
      // migration path this fresh, seeded-every-load web database never
      // actually hits (the column never pre-exists here).
      schedule((db) => db.run(sql)).catch(() => {});
    },
    runAsync(sql: string, params: unknown[] = []) {
      return schedule((db) => {
        const stmt = db.prepare(sql);
        try {
          if (params.length > 0) stmt.bind(bindable(params));
          stmt.step();
        } finally {
          stmt.free();
        }
        const changes = db.getRowsModified();
        const idRows = db.exec('SELECT last_insert_rowid() AS id');
        const lastInsertRowId = idRows.length > 0 ? Number(idRows[0].values[0][0]) : 0;
        return { lastInsertRowId, changes };
      });
    },
    getAllAsync<T>(sql: string, params: unknown[] = []) {
      return schedule((db) => {
        const stmt = db.prepare(sql);
        try {
          if (params.length > 0) stmt.bind(bindable(params));
          const rows: T[] = [];
          while (stmt.step()) rows.push(stmt.getAsObject() as T);
          return rows;
        } finally {
          stmt.free();
        }
      });
    },
    getFirstAsync<T>(sql: string, params: unknown[] = []) {
      return schedule((db) => {
        const stmt = db.prepare(sql);
        try {
          if (params.length > 0) stmt.bind(bindable(params));
          const has = stmt.step();
          return has ? (stmt.getAsObject() as T) : null;
        } finally {
          stmt.free();
        }
      });
    },
  };
}

const wrapperCache = new Map<string, WebSqliteDatabase>();

// Signature-compatible with expo-sqlite's openDatabaseSync(name) — every
// `.web.ts` db file calls this the exact same way its native sibling
// calls the real one, and gets back the same shared instance for the
// same name every time (matching one-physical-file-shared-across-modules
// semantics).
export function openDatabaseSync(name: string): WebSqliteDatabase {
  let wrapper = wrapperCache.get(name);
  if (!wrapper) {
    wrapper = wrapDatabase(name);
    wrapperCache.set(name, wrapper);
  }
  return wrapper;
}
