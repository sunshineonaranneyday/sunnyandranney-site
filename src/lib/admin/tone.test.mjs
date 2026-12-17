import assert from 'node:assert/strict';
import test from 'node:test';
import { tone } from './tone.mjs';

test('tone returns a stable string in 0..5 for any name', () => {
  const names = ['Elena Martinez', 'Marcus Chen', 'Claire Bennett', 'Devon Brooks', 'Sam Taylor', 'Hannah Brooks', ''];
  for (const name of names) {
    const first = tone(name);
    const second = tone(name);
    assert.equal(first, second, `tone should be deterministic for "${name}"`);
    assert.match(first, /^[0-5]$/, `tone "${first}" must be in 0..5`);
  }
});

test('tone distributes typical staff names across multiple buckets', () => {
  const buckets = new Set([
    'Elena Martinez',
    'Marcus Chen',
    'Claire Bennett',
    'Devon Brooks',
    'Sam Taylor',
    'Hannah Brooks',
    'Noah Patel',
    'Jordan Rivera',
  ].map(tone));
  assert.ok(buckets.size >= 4, `expected at least 4 distinct tones, got ${buckets.size}`);
});
