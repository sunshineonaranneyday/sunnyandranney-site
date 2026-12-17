import assert from 'node:assert/strict';
import test from 'node:test';
import { imageAllowed } from '../admin-csp.mjs';
import { cfImageId, cfImageTrim } from '../cf-images.mjs';
import {
  avatarPhotoUrl,
  CF_ORIGIN,
  createAvatarDirectory,
  invalidateRegisterStaffAvatarCache,
  loadStaffAvatars,
} from './staff-avatars.mjs';

test('cfImageId and cfImageTrim handle direct, proxied, trim, and reject third-party hosts', () => {
  assert.equal(cfImageId(`${CF_ORIGIN}/team-staci`), 'team-staci');
  assert.equal(cfImageId(`${CF_ORIGIN}/team/greg-ranney/w=256,h=256,fit=cover`), 'team/greg-ranney');
  assert.equal(
    cfImageTrim('https://sunshineonaranneyday.com/cdn-cgi/imagedelivery/ROYFuPmfN2vPS6mt5sCkZQ/team-peter/trim=10;20;30;40,w=200,h=200'),
    'trim=10;20;30;40',
  );
  assert.equal(cfImageId('https://evil.example.com/photo.jpg'), '');
  assert.equal(cfImageId(`${CF_ORIGIN}/../secret`), '');
});

test('avatarPhotoUrl produces CSP-allowed Cloudflare Images URLs with crop, cutout backdrop F5F1EA, and url trim', () => {
  const plain = avatarPhotoUrl(`${CF_ORIGIN}/team-staci`, 72);
  assert.equal(plain, `${CF_ORIGIN}/team-staci/w=72,h=72,fit=cover,gravity=face,q=85,metadata=none`);
  assert.equal(imageAllowed(plain), true);

  const cropped = avatarPhotoUrl(
    {
      photo: `${CF_ORIGIN}/team-peter/public`,
      photoCrop: { x: 0.1, y: 0.1, size: 0.5 },
      photoSize: [1000, 800],
      photoCutout: true,
    },
    96,
  );
  assert.ok(cropped?.includes('trim=80;400;220;100'));
  assert.ok(cropped?.includes('segment=foreground,background=%23F5F1EA'));
  assert.ok(!cropped?.includes('gravity=face'));
  assert.equal(imageAllowed(cropped), true);

  const preservedTrim = avatarPhotoUrl(`${CF_ORIGIN}/team-peter/trim=10;20;30;40,w=256,h=256,fit=cover`, 64);
  assert.ok(preservedTrim?.includes('trim=10;20;30;40,w=64,h=64,fit=cover'));
});

test('createAvatarDirectory enforces priority: custom Medusa > SOARD > store crew > Medusa website', () => {
  const dir = createAvatarDirectory({
    storeTeam: [{ name: 'Staci', imageUrl: `${CF_ORIGIN}/team-staci` }],
    activeStaff: [
      { id: 'staff_staci', display_name: 'Staci Smith', email: 'staci@sunnyandranney.com' },
      { id: 'staff_peter', display_name: 'Peter Ranney', email: 'peter@soardcharity.com' },
      { id: 'staff_nikki', display_name: 'Nikki Jones', email: 'nikki@sunnyandranney.com' },
    ],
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

  // Custom Medusa upload beats store team photo (and shows in sidebar too)
  const staci = dir.forPerson({ id: 'staff_staci', name: 'Staci Smith' }, { px: 72 });
  assert.equal(staci.source, 'custom');
  assert.equal(staci.hasCustom, true);
  assert.equal(staci.hasWebsite, true);
  assert.ok(staci.url?.includes('/staff-avatars/staci-custom/w=72,h=72'));

  const staciSidebar = dir.forSignedInEmail('staci@sunnyandranney.com', { px: 56 });
  assert.ok(staciSidebar?.photo?.includes('/staff-avatars/staci-custom/w=56,h=56'));

  // Exact full-name SOARD match
  const peter = dir.forPerson({ id: 'staff_peter', name: 'Peter Ranney' }, { px: 72 });
  assert.equal(peter.source, 'soard');
  assert.ok(peter.url?.includes('/team-peter/'));

  // Company-domain email match
  const holly = dir.forPerson({ name: 'H. R.', email: 'holly@soardcharity.com' }, { px: 72 });
  assert.equal(holly.source, 'soard');
  assert.ok(holly.url?.includes('/team-holly/'));

  // Memorial records are skipped
  const memorial = dir.forPerson({ name: 'Alex Guest' });
  assert.equal(memorial.url, null);

  // Medusa website avatar fallback
  const nikki = dir.forPerson({ id: 'staff_nikki', name: 'Nikki Jones' });
  assert.equal(nikki.source, 'medusa');
  assert.ok(nikki.url?.includes('/team-nikki/'));
});

test('never guesses first-name-only website photos without unique active roster match or on outside-domain emails', () => {
  const soardRows = [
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
      slug: 'sarah-smith',
      data: JSON.stringify({
        name: 'Sarah Smith',
        group: 'team',
        status: 'active',
        photo: `${CF_ORIGIN}/team-sarah/public`,
      }),
    },
  ];
  const storeTeam = [
    { name: 'Staci', imageUrl: `${CF_ORIGIN}/team-staci` },
    { name: 'Greg', imageUrl: `${CF_ORIGIN}/team/greg-ranney` },
  ];

  // Without an active roster, first-name-only team.json entries never guess
  const noRoster = createAvatarDirectory({ storeTeam, soardRows });
  assert.equal(noRoster.forPerson({ name: 'Staci' }).url, null);
  assert.equal(noRoster.forPerson({ name: 'Greg Jones' }).url, null);

  // Outside email domain (e.g. tester holly@gmail.com) never matches Holly Ranney
  assert.equal(noRoster.forPerson({ name: 'Holly', email: 'holly@gmail.com' }).url, null);

  // With full active roster containing one unique Staci, Staci matches; when a new hire shares the first name, neither guesses
  const soleStaci = createAvatarDirectory({
    storeTeam,
    soardRows,
    activeStaff: [
      { id: 's1', display_name: 'Staci', email: 'staci@sunnyandranney.com' },
      { id: 's2', display_name: 'Greg Ranney', email: 'greg@sunnyandranney.com' },
    ],
  });
  assert.equal(soleStaci.forPerson({ id: 's1', name: 'Staci' }).source, 'store');
  assert.equal(soleStaci.forPerson({ id: 's2', name: 'Greg Ranney' }).source, 'store');
  // Someone NOT matching the sole Greg in the roster does not get Greg's photo
  assert.equal(soleStaci.forPerson({ id: 's_other', name: 'Greg Visitor' }).url, null);

  // New hire shares first name -> neither Staci gets the first-name-only website photo
  const twoStacis = createAvatarDirectory({
    storeTeam,
    soardRows,
    activeStaff: [
      { id: 's1', display_name: 'Staci Adams', email: 'staci.a@sunnyandranney.com' },
      { id: 's2', display_name: 'Staci Brown', email: 'staci.b@sunnyandranney.com' },
    ],
  });
  assert.equal(twoStacis.forPerson({ id: 's1', name: 'Staci Adams' }).url, null);
  assert.equal(twoStacis.forPerson({ id: 's2', name: 'Staci Brown' }).url, null);

  // Different last name than SOARD candidate -> never guesses; exact full name still matches
  const sarahDir = createAvatarDirectory({
    storeTeam,
    soardRows,
    activeStaff: [
      { id: 'sarah1', display_name: 'Sarah Smith', email: null },
      { id: 'sarah2', display_name: 'Sarah Jones', email: null },
    ],
  });
  assert.equal(sarahDir.forPerson({ id: 'sarah2', name: 'Sarah Jones' }).url, null);
  assert.equal(sarahDir.forPerson({ id: 'sarah1', name: 'Sarah Smith' }).source, 'soard');
});

test('loadStaffAvatars logs Medusa errors and backs off for FAILURE_TTL_MS', async () => {
  invalidateRegisterStaffAvatarCache();
  let calls = 0;
  const origError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args.join(' '));
  try {
    const env = {
      MEDUSA_BACKEND_URL: 'https://medusa.example.test',
      MEDUSA_ADMIN_KEY: 'test-key',
    };
    const fetchRegisterStaff = async () => {
      calls += 1;
      throw new Error('Medusa offline');
    };
    const t0 = 1_000_000;
    await loadStaffAvatars(env, { activeStaff: [], fetchRegisterStaff, now: t0 });
    await loadStaffAvatars(env, { activeStaff: [], fetchRegisterStaff, now: t0 + 10_000 });
    assert.equal(calls, 1, 'second call within FAILURE_TTL_MS should back off');
    assert.ok(logged.some((line) => line.includes('Staff avatars (Medusa):')));

    await loadStaffAvatars(env, { activeStaff: [], fetchRegisterStaff, now: t0 + 61_000 });
    assert.equal(calls, 2, 'retries after FAILURE_TTL_MS');
  } finally {
    console.error = origError;
    invalidateRegisterStaffAvatarCache();
  }
});
