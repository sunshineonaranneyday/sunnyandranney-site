import assert from 'node:assert/strict';
import test from 'node:test';
import { imageAllowed } from '../admin-csp.mjs';
import { avatarImageUrl, CF_ORIGIN, createAvatarDirectory, parseCfImage } from './staff-avatars.mjs';

test('parseCfImage accepts our account URLs and rejects third-party hosts', () => {
  assert.deepEqual(parseCfImage(`${CF_ORIGIN}/team-staci`), { id: 'team-staci', trim: null });
  assert.deepEqual(parseCfImage(`${CF_ORIGIN}/team/greg-ranney/w=256,h=256,fit=cover`), {
    id: 'team/greg-ranney',
    trim: null,
  });
  assert.deepEqual(
    parseCfImage('https://sunshineonaranneyday.com/cdn-cgi/imagedelivery/ROYFuPmfN2vPS6mt5sCkZQ/team-peter/trim=10;20;30;40,w=200,h=200'),
    { id: 'team-peter', trim: 'trim=10;20;30;40' },
  );
  assert.equal(parseCfImage('https://evil.example.com/photo.jpg'), null);
  assert.equal(parseCfImage(`${CF_ORIGIN}/../secret`), null);
});

test('avatarImageUrl produces CSP-allowed Cloudflare Images URLs with crop and cutout', () => {
  const plain = avatarImageUrl(`${CF_ORIGIN}/team-staci`, 72);
  assert.equal(plain, `${CF_ORIGIN}/team-staci/w=72,h=72,fit=cover,gravity=face,q=85,metadata=none`);
  assert.equal(imageAllowed(plain), true);

  const cropped = avatarImageUrl(`${CF_ORIGIN}/team-peter/public`, 96, {
    photoCrop: { x: 0.1, y: 0.1, size: 0.5 },
    photoSize: [1000, 800],
    photoCutout: true,
  });
  assert.ok(cropped?.includes('trim=80;400;220;100'));
  assert.ok(cropped?.includes('segment=foreground,background=%23F5F4F0'));
  assert.ok(!cropped?.includes('gravity=face'));
  assert.equal(imageAllowed(cropped), true);
});

test('createAvatarDirectory enforces priority: custom Medusa > SOARD > store crew > Medusa website', () => {
  const dir = createAvatarDirectory({
    storeTeam: [{ name: 'Staci', imageUrl: `${CF_ORIGIN}/team-staci` }],
    soardRows: [
      {
        slug: 'peter-ranney',
        data: JSON.stringify({
          name: 'Peter Ranney',
          group: 'team',
          status: 'active',
          photo: `${CF_ORIGIN}/team-peter/public`,
        }),
      },
      {
        slug: 'holly-ranney',
        data: JSON.stringify({
          name: 'Holly Ranney',
          group: 'team',
          status: 'active',
          photo: `${CF_ORIGIN}/team-holly/public`,
        }),
      },
      {
        slug: 'memorial-person',
        data: JSON.stringify({
          name: 'In Memoriam: Alex Guest',
          group: 'team',
          status: 'memorial',
          photo: `${CF_ORIGIN}/team-alex/public`,
        }),
      },
    ],
    registerStaff: [
      {
        id: 'reg_1',
        staff_id: 'staff_staci',
        display_name: 'Staci Smith',
        avatar_url: `${CF_ORIGIN}/staff-avatars/staci-custom/w=256,h=256,fit=cover`,
        has_custom_avatar: true,
        has_website_avatar: true,
      },
      {
        id: 'reg_2',
        staff_id: 'staff_nikki',
        display_name: 'Nikki Jones',
        avatar_url: `${CF_ORIGIN}/team-nikki/w=256,h=256,fit=cover`,
        has_custom_avatar: false,
        has_website_avatar: true,
      },
    ],
  });

  // Custom Medusa upload beats store team photo
  const staci = dir.forPerson({ id: 'staff_staci', name: 'Staci Smith' }, { px: 72 });
  assert.equal(staci.source, 'custom');
  assert.equal(staci.hasCustom, true);
  assert.equal(staci.hasWebsite, true);
  assert.ok(staci.url?.includes('/staff-avatars/staci-custom/w=72,h=72'));

  // Exact full-name SOARD match
  const peter = dir.forPerson({ id: 'staff_peter', name: 'Peter Ranney' }, { px: 72 });
  assert.equal(peter.source, 'soard');
  assert.ok(peter.url?.includes('/team-peter/'));

  // Email-based SOARD match even when display name is a nickname
  const holly = dir.forPerson({ name: 'H. R.', email: 'holly@soardcharity.com' }, { px: 72 });
  assert.equal(holly.source, 'soard');
  assert.ok(holly.url?.includes('/team-holly/'));

  // Store crew match by unambiguous first name
  const staciNoCustom = dir.forPerson({ id: 'other', name: 'Staci' }, { activeNames: ['Staci', 'Greg'] });
  assert.equal(staciNoCustom.source, 'store');
  assert.ok(staciNoCustom.url?.includes('/team-staci/'));

  // Memorial records are skipped
  const memorial = dir.forPerson({ name: 'Alex Guest' });
  assert.equal(memorial.url, null);

  // Medusa website avatar fallback
  const nikki = dir.forPerson({ id: 'staff_nikki', name: 'Nikki Jones' });
  assert.equal(nikki.source, 'medusa');
  assert.ok(nikki.url?.includes('/team-nikki/'));
});

test('createAvatarDirectory never guesses when two active staff share a first name or last names disagree', () => {
  const dir = createAvatarDirectory({
    storeTeam: [{ name: 'Staci', imageUrl: `${CF_ORIGIN}/team-staci` }],
    soardRows: [
      {
        slug: 'sarah-smith',
        data: JSON.stringify({
          name: 'Sarah Smith',
          group: 'team',
          status: 'active',
          photo: `${CF_ORIGIN}/team-sarah/public`,
        }),
      },
    ],
  });

  // Two Stacis on active staff -> never guess first-name-only store photo
  const staciA = dir.forPerson(
    { id: '1', name: 'Staci Adams' },
    { activeNames: ['Staci Adams', 'Staci Brown'] },
  );
  assert.equal(staciA.url, null);

  // Different last name than SOARD candidate -> never guess
  const sarahOther = dir.forPerson({ id: '2', name: 'Sarah Jones' }, { activeNames: ['Sarah Jones'] });
  assert.equal(sarahOther.url, null);

  // Exact full name still matches
  const sarahExact = dir.forPerson({ id: '3', name: 'Sarah Smith' }, { activeNames: ['Sarah Smith', 'Sarah Jones'] });
  assert.equal(sarahExact.source, 'soard');
});
