/**
 * Signed-in admin's name and Cloudflare Images photo, from the charity's People
 * table (SOARD_DB.team, read only).
 *
 * Resolution order:
 *  1. The store's active `staff` record for the verified login email (`display_name`),
 *     matched against People on any email domain.
 *  2. When there is no active staff row and the login email is on a company domain
 *     (soardcharity.com or sunnyandranney.com), matches full name (`first.last@`)
 *     across People, or unique `first@` / `firstlast@` / `flast@` among Team members.
 *
 * Outside domains without an active staff row never guess by first name. Memorial
 * records are skipped. Failures are logged and cached briefly so the sidebar falls
 * back cleanly to initials without hammering a broken database.
 */

import { CF_ORIGIN, cfImageId, cfImageTrim } from '../cf-images.mjs';

export { CF_ORIGIN, cfImageId, cfImageTrim };

/** Company email domains eligible for local-part matching when no staff row exists. */
export const COMPANY_DOMAINS = Object.freeze(['soardcharity.com', 'sunnyandranney.com']);

const MEMORIAL_PREFIX = /^\s*in memoriam\s*[,:]?\s*/i;
// Matches --sunk (#f5f1ea) in AdminBase.astro, the sidebar surface behind the avatar.
const CUTOUT_BACKDROP = 'F5F1EA';
export const CACHE_TTL_MS = 5 * 60 * 1000;
export const FAILURE_TTL_MS = 60 * 1000;

/**
 * Per-SOARD_DB cache for team rows, SOARD_DB failure backoff, and resolved per-email
 * results (keyed per optional `db` binding so tests and isolates never collide).
 * @typedef {{
 *   team?: { at: number, rows: Array<{ slug?: string, data: string }> },
 *   teamFailedAt?: number,
 *   byDb: Map<object | null, { results: Map<string, { at: number, value: AvatarInfo | null }>, staffFailedAt?: number }>,
 * }} CacheEntry
 * @typedef {{ name: string, initials: string, photo: string | null, photo2x: string | null }} AvatarInfo
 */
/** @type {WeakMap<object, CacheEntry>} */
const cacheBySoardDb = new WeakMap();

function cacheFor(soardDb) {
  let entry = cacheBySoardDb.get(soardDb);
  if (!entry) {
    entry = { byDb: new Map() };
    cacheBySoardDb.set(soardDb, entry);
  }
  return entry;
}

/**
 * Validates an explicit square crop saved by soard-site's People editor.
 * @param {Record<string, unknown>} person
 */
function validCrop(person) {
  const c = /** @type {{ x?: unknown, y?: unknown, size?: unknown } | undefined} */ (person?.photoCrop);
  const s = person?.photoSize;
  if (!c || !Array.isArray(s) || !(Number(s[0]) > 0) || !(Number(s[1]) > 0)) return null;
  const { x, y, size } = c;
  if (![x, y, size].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  const [W, H] = /** @type {[number, number]} */ (s);
  const left = Math.round(/** @type {number} */ (x) * W);
  const top = Math.round(/** @type {number} */ (y) * H);
  const side = Math.round(/** @type {number} */ (size) * W);
  if (left < 0 || top < 0 || side < 16 || left + side > W || top + side > H) return null;
  return { left, top, side, W, H };
}

/**
 * Cloudflare Images transform URL for a square avatar of `px` pixels.
 * Accepts either a People record (`{ photo, photoCrop, photoSize, photoCutout }`)
 * or a raw Cloudflare Images URL string, preserving explicit `trim=...` framing.
 * @param {Record<string, unknown> | string | null | undefined} personOrUrl
 * @param {number} [px=56]
 * @returns {string | null}
 */
export function avatarPhotoUrl(personOrUrl, px = 56) {
  const isObj = Boolean(personOrUrl && typeof personOrUrl === 'object');
  const person = isObj ? /** @type {Record<string, unknown>} */ (personOrUrl) : null;
  const rawSrc = isObj ? person?.photo : personOrUrl;
  const id = cfImageId(rawSrc);
  if (!id) return null;
  const size = Math.max(24, Math.min(512, Math.round(px)));
  const crop = person ? validCrop(person) : null;
  const urlTrim = crop ? '' : cfImageTrim(rawSrc);
  const parts = [];
  if (crop) {
    parts.push(`trim=${crop.top};${crop.W - crop.left - crop.side};${crop.H - crop.top - crop.side};${crop.left}`);
  } else if (urlTrim) {
    parts.push(urlTrim);
  }
  parts.push(`w=${size}`, `h=${size}`, 'fit=cover');
  if (!crop && !urlTrim) parts.push('gravity=face');
  if (person?.photoCutout) parts.push('segment=foreground', `background=%23${CUTOUT_BACKDROP}`);
  parts.push('q=85', 'metadata=none');
  return `${CF_ORIGIN}/${id}/${parts.join(',')}`;
}

/** "Alex Rivera" -> "AR", "Alex" -> "A". */
export function nameInitials(name) {
  const w = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (w.length === 0) return '?';
  if (w.length === 1) return w[0][0].toUpperCase();
  return (w[0][0] + w[w.length - 1][0]).toUpperCase();
}

export const nameWords = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);

/**
 * Parses SOARD_DB `team` rows, skipping memorial records and malformed JSON.
 * @param {Array<{ slug?: string, data: string | Record<string, unknown> }>} rows
 * @returns {Array<{ p: Record<string, unknown>, name: string, group: string, status: string, w: string[] }>}
 */
export function parsePeopleRows(rows) {
  /** @type {Array<{ p: Record<string, unknown>, name: string, group: string, status: string, w: string[] }>} */
  const people = [];
  if (!Array.isArray(rows)) return people;
  for (const row of rows) {
    let parsed;
    try {
      parsed = typeof row?.data === 'string' ? JSON.parse(row.data) : row?.data;
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== 'object') continue;
    const rawName = String(parsed.name || '').trim();
    if (!rawName) continue;
    const legacyMemorial = MEMORIAL_PREFIX.test(rawName);
    const status =
      parsed.status === 'active' || parsed.status === 'alumni' || parsed.status === 'memorial'
        ? parsed.status
        : legacyMemorial
          ? 'memorial'
          : 'active';
    if (status === 'memorial') continue;
    const name = legacyMemorial ? rawName.replace(MEMORIAL_PREFIX, '').trim() : rawName;
    const w = nameWords(name);
    if (w.length === 0) continue;
    const group = parsed.group === 'board' || parsed.group === 'advisory' ? parsed.group : 'team';
    people.push({ p: parsed, name, group, status, w });
  }
  return people;
}

const words = nameWords;

/**
 * Matches a signed-in email (and optional active staff display name) to a person
 * from SOARD_DB's `team` table rows.
 *
 * When `displayName` is supplied from a verified staff record, it is the sole
 * match key (so a first-name guess never overrides a real staff record).
 * Otherwise, email-local-part matching runs only for addresses on `companyDomains`.
 *
 * @param {string} email
 * @param {Array<{ slug?: string, data: string }>} rows
 * @param {string} [displayName]
 * @param {{ companyDomains?: readonly string[] }} [options]
 * @returns {AvatarInfo | null}
 */
export function personForEmail(email, rows, displayName = '', options = {}) {
  const addr = String(email || '').trim().toLowerCase();
  const at = addr.indexOf('@');
  if (at <= 0 || at === addr.length - 1 || !Array.isArray(rows) || rows.length === 0) return null;

  const people = parsePeopleRows(rows);

  const one = (list) => {
    const active = list.length > 1 ? list.filter((x) => x.status === 'active') : list;
    return active.length === 1 ? active[0] : null;
  };
  const full = (w) => (w.length > 1 ? one(people.filter((x) => x.w[0] === w[0] && x.w.at(-1) === w.at(-1))) : null);

  let matched = null;
  const staffName = String(displayName || '').trim();
  if (staffName) {
    matched = full(words(staffName));
  } else {
    const domain = addr.slice(at + 1);
    const allowedDomains = (options.companyDomains ?? COMPANY_DOMAINS).map((d) => d.toLowerCase());
    if (!allowedDomains.includes(domain)) return null;

    const localRaw = addr.slice(0, at);
    const localJoined = words(localRaw).join('');
    matched =
      full(words(localRaw)) ||
      one(
        people.filter(
          (x) =>
            x.group === 'team' &&
            [x.w[0], x.w.join(''), x.w[0][0] + x.w.at(-1)].includes(localJoined),
        ),
      );
  }

  if (!matched) return null;
  return {
    name: matched.name,
    initials: nameInitials(matched.name),
    photo: avatarPhotoUrl(matched.p, 56),
    photo2x: avatarPhotoUrl(matched.p, 112),
  };
}

/**
 * Loads the signed-in admin's name and Cloudflare Images avatar from SOARD_DB.
 * Looks up active `staff.display_name` in `db` first, then falls back to company-domain
 * email rules. Caches both hits and misses for CACHE_TTL_MS, and logs + backs off on
 * DB errors for FAILURE_TTL_MS so a broken binding never hammers D1 or breaks pages.
 *
 * @param {D1Database | undefined} soardDb
 * @param {string} email
 * @param {{ db?: D1Database, now?: number, companyDomains?: readonly string[] }} [options]
 * @returns {Promise<AvatarInfo | null>}
 */
export async function loadAdminAvatar(soardDb, email, options = {}) {
  const addr = String(email || '').trim().toLowerCase();
  if (!soardDb || !addr.includes('@')) return null;

  const now = options.now ?? Date.now();
  const entry = cacheFor(soardDb);
  const dbKey = options.db ?? null;
  let dbCache = entry.byDb.get(dbKey);
  if (!dbCache) {
    dbCache = { results: new Map() };
    entry.byDb.set(dbKey, dbCache);
  }

  const cachedEmail = dbCache.results.get(addr);
  if (cachedEmail && now - cachedEmail.at < CACHE_TTL_MS) {
    return cachedEmail.value;
  }

  let rows;
  if (entry.team && now - entry.team.at < CACHE_TTL_MS) {
    rows = entry.team.rows;
  } else if (entry.teamFailedAt != null && now - entry.teamFailedAt < FAILURE_TTL_MS) {
    return null;
  } else {
    try {
      const result = await soardDb.prepare('SELECT slug, data FROM team').all();
      rows = Array.isArray(result?.results) ? result.results : [];
      entry.team = { at: now, rows };
      entry.teamFailedAt = undefined;
    } catch (err) {
      console.error('Sidebar avatar:', err);
      entry.teamFailedAt = now;
      return null;
    }
  }

  let staffDisplayName = '';
  let staffLookupFailed = false;
  if (options.db) {
    if (dbCache.staffFailedAt != null && now - dbCache.staffFailedAt < FAILURE_TTL_MS) {
      staffLookupFailed = true;
    } else {
      try {
        const staff = await options.db
          .prepare('SELECT display_name FROM staff WHERE lower(email) = ? AND active = 1 LIMIT 1')
          .bind(addr)
          .first();
        if (staff && typeof staff.display_name === 'string') {
          staffDisplayName = staff.display_name.trim();
        }
        dbCache.staffFailedAt = undefined;
      } catch (err) {
        console.error('Sidebar avatar:', err);
        dbCache.staffFailedAt = now;
        staffLookupFailed = true;
      }
    }
  }

  const resolved = personForEmail(addr, rows, staffDisplayName, { companyDomains: options.companyDomains });
  // Only cache for the full 5-minute TTL when the staff lookup itself succeeded;
  // on a transient DB failure, skip long-term caching so recovery is quick.
  if (!staffLookupFailed) {
    dbCache.results.set(addr, { at: now, value: resolved });
  }
  return resolved;
}
