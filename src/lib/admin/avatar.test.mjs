import assert from 'node:assert/strict';
import test from 'node:test';
import { imageAllowed } from '../admin-csp.mjs';
import {
  CACHE_TTL_MS,
  CF_ORIGIN,
  COMPANY_DOMAINS,
  FAILURE_TTL_MS,
  avatarPhotoUrl,
  cfImageId,
  loadAdminAvatar,
  nameInitials,
  personForEmail,
} from './avatar.mjs';

const row = (slug, data) => ({ slug, data: JSON.stringify(data) });

const TEST_DOMAINS = ['charity.example', 'store.example'];

const TEAM_ROWS = [
  row('alex-rivera', {
    name: 'Alex Rivera',
    group: 'team',
    status: 'active',
    photo: `${CF_ORIGIN}/team/alex-rivera/1001/public`,
  }),
  row('jordan-blake', {
    name: 'Jordan Blake',
    group: 'team',
    status: 'active',
    photo: 'https://charity.example/cdn-cgi/imagedelivery/ROYFuPmfN2vPS6mt5sCkZQ/team/jordan-blake/1002/w=400,h=400',
    photoCrop: { x: 0.1, y: 0.05, size: 0.8 },
    photoSize: [1000, 1000],
    photoCutout: true,
  }),
  row('sam-taylor', {
    name: 'Sam Taylor',
    group: 'team',
    status: 'active',
    photo: `${CF_ORIGIN}/team/sam-taylor/full`,
  }),
  row('morgan-lee', {
    name: 'Morgan Lee',
    group: 'board',
    status: 'active',
    photo: `${CF_ORIGIN}/team/morgan-lee/public`,
  }),
  row('casey-quinn', {
    name: 'Casey Quinn',
    group: 'team',
    status: 'active',
  }),
  row('pat-active', {
    name: 'Pat Active',
    group: 'team',
    status: 'active',
    photo: `${CF_ORIGIN}/team/pat-active/public`,
  }),
  row('pat-alumni', {
    name: 'Pat Alumni',
    group: 'team',
    status: 'alumni',
    photo: `${CF_ORIGIN}/team/pat-alumni/public`,
  }),
  row('riley-one', {
    name: 'Riley One',
    group: 'team',
    status: 'active',
    photo: `${CF_ORIGIN}/team/riley-one/public`,
  }),
  row('riley-two', {
    name: 'Riley Two',
    group: 'team',
    status: 'active',
    photo: `${CF_ORIGIN}/team/riley-two/public`,
  }),
  row('memorial-status', {
    name: 'Alex Memorial',
    group: 'team',
    status: 'memorial',
    photo: `${CF_ORIGIN}/team/alex-memorial/public`,
  }),
  row('legacy-memorial', {
    name: 'In memoriam, Dana Old',
    group: 'team',
    photo: `${CF_ORIGIN}/team/dana-old/public`,
  }),
];

test('cfImageId handles direct, proxied, named variants (including full), transforms, and rejects other accounts', () => {
  assert.equal(cfImageId(`${CF_ORIGIN}/team/alex-rivera/1001/public`), 'team/alex-rivera/1001');
  assert.equal(cfImageId(`${CF_ORIGIN}/team/sam-taylor/full`), 'team/sam-taylor');
  assert.equal(
    cfImageId('https://charity.example/cdn-cgi/imagedelivery/ROYFuPmfN2vPS6mt5sCkZQ/team/jordan-blake/1002/w=400,h=400'),
    'team/jordan-blake/1002',
  );
  assert.equal(cfImageId(`${CF_ORIGIN}/team/alex-rivera`), 'team/alex-rivera');
  assert.equal(cfImageId(`${CF_ORIGIN}/team/alex-rivera/public?v=2`), 'team/alex-rivera');
  assert.equal(cfImageId('https://lh3.googleusercontent.com/a/someone'), '');
  assert.equal(cfImageId('https://imagedelivery.net/OTHER_ACCOUNT/team/a/public'), '');
  assert.equal(cfImageId(`${CF_ORIGIN}/team/../secret/public`), '');
  assert.equal(cfImageId(''), '');
});

test('avatarPhotoUrl produces CSP-allowed URLs with crop, cutout, and falls back to face gravity on bad crop', () => {
  const plain = avatarPhotoUrl({ photo: `${CF_ORIGIN}/team/alex-rivera/1001/public` }, 56);
  assert.equal(plain, `${CF_ORIGIN}/team/alex-rivera/1001/w=56,h=56,fit=cover,gravity=face,q=85,metadata=none`);
  assert.equal(imageAllowed(plain), true);

  const cropped = avatarPhotoUrl(
    {
      photo: 'https://charity.example/cdn-cgi/imagedelivery/ROYFuPmfN2vPS6mt5sCkZQ/team/jordan-blake/1002/w=400,h=400',
      photoCrop: { x: 0.1, y: 0.05, size: 0.8 },
      photoSize: [1000, 1000],
      photoCutout: true,
    },
    56,
  );
  assert.equal(
    cropped,
    `${CF_ORIGIN}/team/jordan-blake/1002/trim=50;100;150;100,w=56,h=56,fit=cover,segment=foreground,background=%23F5F1EA,q=85,metadata=none`,
  );
  assert.equal(imageAllowed(cropped), true);

  // Out-of-bounds crop is ignored and falls back to gravity=face
  const badCrop = avatarPhotoUrl(
    {
      photo: `${CF_ORIGIN}/team/alex-rivera/1001/public`,
      photoCrop: { x: 0.8, y: 0.8, size: 0.5 },
      photoSize: [1000, 1000],
    },
    56,
  );
  assert.equal(badCrop, `${CF_ORIGIN}/team/alex-rivera/1001/w=56,h=56,fit=cover,gravity=face,q=85,metadata=none`);
  assert.equal(avatarPhotoUrl({ name: 'No Photo' }, 56), null);
});

test('personForEmail only uses email-local-part matching on company domains', () => {
  assert.deepEqual(COMPANY_DOMAINS, ['soardcharity.com', 'sunnyandranney.com']);

  // Default company domains work for made-up team addresses
  const alex = personForEmail('alex@soardcharity.com', TEAM_ROWS);
  assert.equal(alex?.name, 'Alex Rivera');
  assert.equal(alex?.initials, 'AR');
  assert.equal(alex?.photo, `${CF_ORIGIN}/team/alex-rivera/1001/w=56,h=56,fit=cover,gravity=face,q=85,metadata=none`);
  assert.equal(alex?.photo2x, `${CF_ORIGIN}/team/alex-rivera/1001/w=112,h=112,fit=cover,gravity=face,q=85,metadata=none`);

  // Proxied w=400,h=400 URL + crop + cutout via personForEmail
  const jordan = personForEmail('jordan@sunnyandranney.com', TEAM_ROWS);
  assert.equal(jordan?.name, 'Jordan Blake');
  assert.equal(
    jordan?.photo,
    `${CF_ORIGIN}/team/jordan-blake/1002/trim=50;100;150;100,w=56,h=56,fit=cover,segment=foreground,background=%23F5F1EA,q=85,metadata=none`,
  );

  // Named /full variant stripped properly
  const sam = personForEmail('staylor@store.example', TEAM_ROWS, '', { companyDomains: TEST_DOMAINS });
  assert.equal(sam?.name, 'Sam Taylor');
  assert.equal(sam?.photo, `${CF_ORIGIN}/team/sam-taylor/w=56,h=56,fit=cover,gravity=face,q=85,metadata=none`);
  assert.equal(personForEmail('samtaylor@store.example', TEAM_ROWS, '', { companyDomains: TEST_DOMAINS })?.name, 'Sam Taylor');
  assert.equal(personForEmail('morgan.lee@charity.example', TEAM_ROWS, '', { companyDomains: TEST_DOMAINS })?.name, 'Morgan Lee');
  // Board members do not match by first name alone even on company domains
  assert.equal(personForEmail('morgan@charity.example', TEAM_ROWS, '', { companyDomains: TEST_DOMAINS }), null);

  // Off-domain logins (e.g. outside email helpers) NEVER match by email guess
  assert.equal(personForEmail('jordan@gmail.com', TEAM_ROWS), null);
  assert.equal(personForEmail('morgan.lee@example.com', TEAM_ROWS), null);
  assert.equal(personForEmail('alex@example.test', TEAM_ROWS), null);

  // Verified staff display_name matches on any domain and overrides first-name guesses
  assert.equal(personForEmail('helper@example.com', TEAM_ROWS, 'Sam Taylor')?.name, 'Sam Taylor');
  // When staff display_name does not match anyone on People, do NOT fall back to a first-name guess
  assert.equal(personForEmail('alex@soardcharity.com', TEAM_ROWS, 'Alex Unlisted'), null);

  // Service tokens and unknown emails return null
  assert.equal(personForEmail('service-token:abc', TEAM_ROWS), null);
  assert.equal(personForEmail('nobody@soardcharity.com', TEAM_ROWS), null);
});

test('personForEmail handles duplicate first names, active vs alumni ties, memorial records, and missing photos', () => {
  // Two active team members with the same first name -> ambiguous, return null
  assert.equal(personForEmail('riley@store.example', TEAM_ROWS, '', { companyDomains: TEST_DOMAINS }), null);
  assert.equal(personForEmail('riley.one@store.example', TEAM_ROWS, '', { companyDomains: TEST_DOMAINS })?.name, 'Riley One');

  // One active + one alumni with the same first name -> active wins
  assert.equal(personForEmail('pat@store.example', TEAM_ROWS, '', { companyDomains: TEST_DOMAINS })?.name, 'Pat Active');

  // Legacy 'In memoriam, Name' prefix is skipped
  assert.equal(personForEmail('dana@store.example', TEAM_ROWS, '', { companyDomains: TEST_DOMAINS }), null);
  assert.equal(personForEmail('dana.old@store.example', TEAM_ROWS, '', { companyDomains: TEST_DOMAINS }), null);

  // Person with no photo returns name and initials with photo: null
  const casey = personForEmail('casey@store.example', TEAM_ROWS, '', { companyDomains: TEST_DOMAINS });
  assert.deepEqual(casey, { name: 'Casey Quinn', initials: 'CQ', photo: null, photo2x: null });
});

test('loadAdminAvatar checks active staff row first, caches hits and misses, and expires after CACHE_TTL_MS', async () => {
  let teamQueries = 0;
  const staffQueries = [];

  const soardDb = {
    prepare(sql) {
      assert.equal(sql, 'SELECT slug, data FROM team');
      return {
        async all() {
          teamQueries += 1;
          return { results: TEAM_ROWS };
        },
      };
    },
  };

  const staffByEmail = new Map([
    ['ops@example.com', { display_name: 'Sam Taylor' }],
    ['alex@store.example', { display_name: 'Jordan Blake' }], // proves staff record beats first-name guess
  ]);

  const db = {
    prepare(sql) {
      assert.equal(sql, 'SELECT display_name FROM staff WHERE lower(email) = ? AND active = 1 LIMIT 1');
      return {
        bind(addr) {
          return {
            async first() {
              staffQueries.push(addr);
              return staffByEmail.get(addr) ?? null;
            },
          };
        },
      };
    },
  };

  // Staff display_name works for off-domain email
  const ops = await loadAdminAvatar(/** @type {any} */ (soardDb), 'ops@example.com', {
    db: /** @type {any} */ (db),
    now: 1000,
    companyDomains: TEST_DOMAINS,
  });
  assert.equal(ops?.name, 'Sam Taylor');
  assert.equal(teamQueries, 1);
  assert.deepEqual(staffQueries, ['ops@example.com']);

  // Staff display_name beats company-domain first-name guess
  const override = await loadAdminAvatar(/** @type {any} */ (soardDb), 'alex@store.example', {
    db: /** @type {any} */ (db),
    now: 2000,
    companyDomains: TEST_DOMAINS,
  });
  assert.equal(override?.name, 'Jordan Blake');
  assert.equal(teamQueries, 1);

  // Cached hit does not re-query DB within CACHE_TTL_MS
  const cachedOps = await loadAdminAvatar(/** @type {any} */ (soardDb), 'ops@example.com', {
    db: /** @type {any} */ (db),
    now: 3000,
    companyDomains: TEST_DOMAINS,
  });
  assert.equal(cachedOps?.name, 'Sam Taylor');
  assert.equal(staffQueries.length, 2);

  // Cached miss ('no match') also avoids re-querying DB within CACHE_TTL_MS
  const miss1 = await loadAdminAvatar(/** @type {any} */ (soardDb), 'unknown@example.com', {
    db: /** @type {any} */ (db),
    now: 4000,
    companyDomains: TEST_DOMAINS,
  });
  const miss2 = await loadAdminAvatar(/** @type {any} */ (soardDb), 'unknown@example.com', {
    db: /** @type {any} */ (db),
    now: 5000,
    companyDomains: TEST_DOMAINS,
  });
  assert.equal(miss1, null);
  assert.equal(miss2, null);
  assert.equal(staffQueries.length, 3);

  // Past CACHE_TTL_MS: both team rows and per-email result refresh
  const refreshed = await loadAdminAvatar(/** @type {any} */ (soardDb), 'ops@example.com', {
    db: /** @type {any} */ (db),
    now: 1000 + CACHE_TTL_MS + 1,
    companyDomains: TEST_DOMAINS,
  });
  assert.equal(refreshed?.name, 'Sam Taylor');
  assert.equal(teamQueries, 2);
  assert.equal(staffQueries.length, 4);
});

test('loadAdminAvatar logs failures and backs off for FAILURE_TTL_MS before retrying', async () => {
  let teamAttempts = 0;
  let shouldFail = true;
  const logged = [];
  const origError = console.error;
  console.error = (...args) => logged.push(args);

  try {
    const flakySoardDb = {
      prepare() {
        return {
          async all() {
            teamAttempts += 1;
            if (shouldFail) throw new Error('SOARD_DB offline');
            return { results: TEAM_ROWS };
          },
        };
      },
    };

    assert.equal(
      await loadAdminAvatar(/** @type {any} */ (flakySoardDb), 'alex@store.example', { now: 1000, companyDomains: TEST_DOMAINS }),
      null,
    );
    assert.equal(teamAttempts, 1);
    assert.equal(logged.length, 1);
    assert.equal(logged[0][0], 'Sidebar avatar:');

    // Within FAILURE_TTL_MS: backed off, does not hit SOARD_DB again
    assert.equal(
      await loadAdminAvatar(/** @type {any} */ (flakySoardDb), 'alex@store.example', { now: 10_000, companyDomains: TEST_DOMAINS }),
      null,
    );
    assert.equal(teamAttempts, 1);

    // After FAILURE_TTL_MS: retries and recovers
    shouldFail = false;
    const recovered = await loadAdminAvatar(/** @type {any} */ (flakySoardDb), 'alex@store.example', {
      now: 1000 + FAILURE_TTL_MS + 1,
      companyDomains: TEST_DOMAINS,
    });
    assert.equal(recovered?.name, 'Alex Rivera');
    assert.equal(teamAttempts, 2);

    // Unbound SOARD_DB returns null without logging
    assert.equal(await loadAdminAvatar(undefined, 'alex@store.example'), null);
  } finally {
    console.error = origError;
  }
});

test('nameInitials handles one, two, and three word names', () => {
  assert.equal(nameInitials('Alex Rivera'), 'AR');
  assert.equal(nameInitials('Alex Q. Rivera'), 'AR');
  assert.equal(nameInitials('Sam'), 'S');
});
