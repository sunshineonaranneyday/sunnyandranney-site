import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sameSecret } from './secrets.mjs';

test('a secret matches only itself, and nothing matches a missing one', () => {
  assert.equal(sameSecret('s3cret', 's3cret'), true);
  for (const [given, held] of [['s3cret', 's3creT'], ['s3cre', 's3cret'], ['s3cretx', 's3cret'], ['', ''], [null, 's3cret'], ['s3cret', undefined], ['é', 'e']]) {
    assert.equal(sameSecret(given, held), false, `${given} vs ${held}`);
  }
});
