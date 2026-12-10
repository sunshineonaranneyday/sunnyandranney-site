import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/** A D1 binding over SQLite, with every migration applied: the database the admin really reads. For tests. */
export function database() {
  const sqlite = new DatabaseSync(':memory:');
  const dir = new URL('../../../migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) sqlite.exec(readFileSync(new URL(file, dir), 'utf8'));
  const prepare = (sql) => {
    const bound = (params) => ({
      bind: (...next) => bound(next),
      all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
      first: async () => sqlite.prepare(sql).get(...params) ?? null,
      run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } }),
    });
    return bound([]);
  };
  return { sqlite, db: { prepare, batch: (statements) => Promise.all(statements.map((s) => s.run())) } };
}
