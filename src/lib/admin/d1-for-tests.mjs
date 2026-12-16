import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const dir = new URL('../../../migrations/', import.meta.url);
const migrations = () => readdirSync(dir).filter((name) => name.endsWith('.sql')).sort();

/**
 * A D1 binding over SQLite, with every migration applied: the database the admin really reads. For tests.
 * `before` stops at the migration whose file name starts with it, so a test can put rows in and then run
 * the rest with `migrate()`, the way production gets them.
 */
export function database({ before } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  const files = migrations();
  const stop = before ? files.findIndex((name) => name.startsWith(before)) : -1;
  if (before && stop < 0) throw new Error(`No migration starts with ${before}`);
  const run = (list) => list.forEach((file) => sqlite.exec(readFileSync(new URL(file, dir), 'utf8')));
  run(stop < 0 ? files : files.slice(0, stop));
  const migrate = () => run(stop < 0 ? [] : files.slice(stop));
  const prepare = (sql) => {
    const bound = (params) => ({
      bind: (...next) => bound(next),
      all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
      first: async () => sqlite.prepare(sql).get(...params) ?? null,
      run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } }),
    });
    return bound([]);
  };
  return { sqlite, migrate, db: { prepare, batch: (statements) => Promise.all(statements.map((s) => s.run())) } };
}
