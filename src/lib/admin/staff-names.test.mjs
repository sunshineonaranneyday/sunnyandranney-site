import assert from 'node:assert/strict';
import test from 'node:test';
import { database } from './d1-for-tests.mjs';
import { nameFor, staffDirectory } from './staff-names.mjs';

test('an email Medusa recorded reads as that person’s name, and one with no staff row as itself', async () => {
  const { sqlite, db } = database();
  const add = sqlite.prepare('INSERT INTO staff (id, display_name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
  add.run('s1', 'Ana Ruiz', ' Ana@Example.com ', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
  add.run('s2', 'Jo Park', null, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
  add.run('s3', '  ', 'blank@example.com', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
  const names = await staffDirectory(db);
  assert.deepEqual(names, { 'ana@example.com': 'Ana Ruiz' });
  assert.equal(nameFor('ana@example.com', names), 'Ana Ruiz');
  assert.equal(nameFor(' ANA@example.com ', names), 'Ana Ruiz');
  assert.equal(nameFor('someone@example.com', names), 'someone@example.com');
  assert.equal(nameFor('blank@example.com', names), 'blank@example.com');
});

test('when the staff table can’t be read, every email reads as itself and the page still works', async () => {
  const broken = { prepare: () => ({ all: async () => { throw new Error('no such table: staff'); } }) };
  const original = console.error;
  console.error = () => {};
  const names = await staffDirectory(broken).finally(() => (console.error = original));
  assert.deepEqual(names, {});
  assert.equal(nameFor('ana@example.com', names), 'ana@example.com');
});
