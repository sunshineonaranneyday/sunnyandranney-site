import assert from 'node:assert/strict';
import test from 'node:test';
import { avatarLoadFailed, shouldPendAvatar } from './avatar-state.mjs';

test('loaded avatar image is shown immediately without pending fade', () => {
  const img = { complete: true, naturalWidth: 36, currentSrc: 'https://imagedelivery.net/x/y/w=36' };
  assert.equal(avatarLoadFailed(img), false);
  assert.equal(shouldPendAvatar(img), false);
});

test('still-loading avatar image stays shown and uses pending fade until load', () => {
  const img = { complete: false, naturalWidth: 0, currentSrc: 'https://imagedelivery.net/x/y/w=36' };
  assert.equal(avatarLoadFailed(img), false);
  assert.equal(shouldPendAvatar(img), true);
});

test('avatar image that failed before binding is hidden immediately', () => {
  const img = { complete: true, naturalWidth: 0, currentSrc: 'https://imagedelivery.net/x/missing/w=36' };
  assert.equal(avatarLoadFailed(img), true);
  assert.equal(shouldPendAvatar(img), false);
});

test('complete image with empty currentSrc (unstarted fetch) is not hidden', () => {
  const img = { complete: true, naturalWidth: 0, currentSrc: '' };
  assert.equal(avatarLoadFailed(img), false);
  assert.equal(shouldPendAvatar(img), false);
});
