/**
 * Unified staff avatar resolution across admin.sunnyandranney.com (sidebar and every page).
 *
 * Combines four sources in strict priority order:
 * 1. Custom manager-uploaded staff photo in Medusa (`register_staff.avatar_url` when `has_custom_avatar`)
 * 2. Charity People directory (`SOARD_DB.team`, read-only D1), preserving saved studio crops and cutouts
 * 3. Store website crew (`src/content/settings/team.json`), matched by full name or unambiguous unique active staff first name
 * 4. Medusa's synced website photo (`register_staff.avatar_url`)
 *
 * Builds directly on `src/lib/cf-images.mjs` and `src/lib/admin/avatar.mjs` so there is
 * one URL formatter, one People-row parser, one company-domain allowlist, and one cutout backdrop.
 * Every returned URL stays within our Cloudflare Images account (ADMIN_CSP compliant).
 */
import storeTeamJson from '../../content/settings/team.json' with { type: 'json' };
import { CF_ORIGIN, cfImageId } from '../cf-images.mjs';
import {
  avatarPhotoUrl,
  CACHE_TTL_MS,
  COMPANY_DOMAINS,
  FAILURE_TTL_MS,
  nameInitials,
  nameWords,
  parsePeopleRows,
  personForEmail,
} from './avatar.mjs';

export { CF_ORIGIN, cfImageId, avatarPhotoUrl, nameWords };

const MEDUSA_CACHE_TTL_MS = 60 * 1000;

/** @type {WeakMap<object, { team?: { at: number, rows: Array<{ slug?: string, data: string }> }, teamFailedAt?: number }>} */
const soardCache = new WeakMap();
/** @type {WeakMap<object, { roster?: { at: number, staff: Array<{ id: string, display_name: string, email: string | null }> }, failedAt?: number }>} */
const rosterCache = new WeakMap();
/** @type {Map<string, { at: number, staff: Array<Record<string, unknown>>, failedAt?: number }>} */
const medusaCache = new Map();

export function invalidateRegisterStaffAvatarCache() {
  medusaCache.clear();
}

/**
 * @typedef {{
 *   url: string | null;
 *   url2x: string | null;
 *   source: 'custom' | 'soard' | 'store' | 'medusa' | null;
 *   hasCustom: boolean;
 *   hasWebsite: boolean;
 * }} ResolvedAvatar
 *
 * @typedef {{
 *   id?: string;
 *   staff_id?: string;
 *   display_name?: string;
 *   avatar_url?: string | null;
 *   has_custom_avatar?: boolean;
 *   has_website_avatar?: boolean;
 * }} RegisterStaffInput
 *
 * @typedef {{
 *   id: string;
 *   display_name: string;
 *   email?: string | null;
 * }} ActiveStaffInput
 */

/**
 * Builds an avatar directory from bundled store crew, SOARD_DB rows,
 * Medusa register-staff, and the store's full active staff roster.
 *
 * @param {{
 *   storeTeam?: Array<{ name?: string, imageUrl?: string }>,
 *   soardRows?: Array<{ slug?: string, data: string | Record<string, unknown> }>,
 *   registerStaff?: RegisterStaffInput[],
 *   activeStaff?: ActiveStaffInput[],
 *   companyDomains?: readonly string[],
 * }} [sources]
 */
export function createAvatarDirectory(sources = {}) {
  const allowedDomains = (sources.companyDomains ?? COMPANY_DOMAINS).map((d) => d.toLowerCase());
  const storeRaw = Array.isArray(sources.storeTeam)
    ? sources.storeTeam
    : Array.isArray(storeTeamJson?.members)
      ? storeTeamJson.members
      : [];

  /** @type {Array<{ name: string, words: string[], src: string }>} */
  const storeEntries = [];
  for (const m of storeRaw) {
    const name = String(m?.name || '').trim();
    const src = String(m?.imageUrl || '').trim();
    const w = nameWords(name);
    if (!name || !src || w.length === 0 || !cfImageId(src)) continue;
    storeEntries.push({ name, words: w, src });
  }

  const soardRows = Array.isArray(sources.soardRows) ? sources.soardRows : [];
  const soardPeople = parsePeopleRows(soardRows).filter((x) => Boolean(cfImageId(x.p.photo)));

  const activeStaff = Array.isArray(sources.activeStaff) ? sources.activeStaff : [];
  const hasRoster = activeStaff.length > 0;
  /** @type {Map<string, ActiveStaffInput[]>} */
  const activeByFirst = new Map();
  /** @type {Map<string, ActiveStaffInput>} */
  const activeById = new Map();
  /** @type {Map<string, ActiveStaffInput>} */
  const activeByEmail = new Map();
  for (const s of activeStaff) {
    if (s?.id) activeById.set(String(s.id), s);
    const emailKey = String(s?.email || '').trim().toLowerCase();
    if (emailKey && !activeByEmail.has(emailKey)) activeByEmail.set(emailKey, s);
    const first = nameWords(s?.display_name)[0];
    if (first) {
      const list = activeByFirst.get(first) ?? [];
      list.push(s);
      activeByFirst.set(first, list);
    }
  }

  const registerList = Array.isArray(sources.registerStaff) ? sources.registerStaff : [];
  /** @type {Map<string, RegisterStaffInput>} */
  const regByStaffId = new Map();
  /** @type {Map<string, RegisterStaffInput[]>} */
  const regByFullKey = new Map();
  for (const r of registerList) {
    if (r?.staff_id) regByStaffId.set(String(r.staff_id), r);
    const w = nameWords(r?.display_name);
    if (w.length > 0) {
      const key = w.join(' ');
      const bucket = regByFullKey.get(key) ?? [];
      bucket.push(r);
      regByFullKey.set(key, bucket);
    }
  }

  const pickOne = (list) => {
    const active = list.length > 1 ? list.filter((x) => x.status === 'active') : list;
    return active.length === 1 ? active[0] : null;
  };

  const matchSoardFull = (w) =>
    w.length > 1
      ? pickOne(soardPeople.filter((x) => x.w.length > 1 && x.w[0] === w[0] && x.w.at(-1) === w.at(-1)))
      : null;

  const isCompanyEmail = (addr) => {
    const at = addr.indexOf('@');
    if (at <= 0 || at === addr.length - 1) return false;
    return allowedDomains.includes(addr.slice(at + 1));
  };

  const matchSoardByCompanyEmail = (email) => {
    const addr = String(email || '').trim().toLowerCase();
    if (!isCompanyEmail(addr)) return null;
    const localRaw = addr.slice(0, addr.indexOf('@'));
    const fullMatch = matchSoardFull(nameWords(localRaw));
    if (fullMatch) return fullMatch;
    const localJoined = nameWords(localRaw).join('');
    if (!localJoined) return null;
    return pickOne(
      soardPeople.filter(
        (x) =>
          x.group === 'team' &&
          [x.w[0], x.w.join(''), x.w[0][0] + x.w.at(-1)].includes(localJoined),
      ),
    );
  };

  /**
   * True only when the whole active staff roster is known and contains exactly one
   * active person with `first`, and that roster person is the same person being resolved.
   */
  const isUniqueActiveFirst = (first, person, words) => {
    if (!first || !hasRoster) return false;
    const matches = activeByFirst.get(first) ?? [];
    if (matches.length !== 1) return false;
    const sole = matches[0];
    if (person?.id && sole.id) return String(person.id) === String(sole.id);
    const soleWords = nameWords(sole.display_name);
    if (words.length > 1 && soleWords.length > 1) {
      return words[0] === soleWords[0] && words.at(-1) === soleWords.at(-1);
    }
    return words.length === 1 && soleWords[0] === first;
  };

  /**
   * Resolves a person's avatar photo.
   *
   * @param {{ id?: string | null, name?: string | null, email?: string | null }} person
   * @param {{ px?: number }} [options]
   * @returns {ResolvedAvatar}
   */
  function forPerson(person, options = {}) {
    const px = options.px ?? 72;
    const px2x = Math.min(256, px * 2);

    // Enrich missing id/email/name from the full active staff roster when available.
    const rosterById = person?.id ? activeById.get(String(person.id)) ?? null : null;
    const emailLower = String(person?.email || '').trim().toLowerCase();
    const rosterByEmail = !rosterById && emailLower ? activeByEmail.get(emailLower) ?? null : null;
    const rosterMatch = rosterById ?? rosterByEmail;

    const resolvedId = person?.id ?? rosterMatch?.id ?? null;
    const resolvedName = String(person?.name || rosterMatch?.display_name || '').trim();
    const resolvedEmail = String(person?.email || rosterMatch?.email || '').trim().toLowerCase();

    const words = nameWords(resolvedName);
    const first = words[0] ?? '';

    // Locate matching Medusa register-staff record (exact ID or unique exact normalized full name).
    let reg = resolvedId ? (regByStaffId.get(String(resolvedId)) ?? null) : null;
    if (!reg && words.length > 0) {
      const byName = regByFullKey.get(words.join(' ')) ?? [];
      if (byName.length === 1) reg = byName[0];
    }

    const customUrl = reg?.has_custom_avatar && reg.avatar_url ? avatarPhotoUrl(reg.avatar_url, px) : null;
    const customUrl2x = reg?.has_custom_avatar && reg.avatar_url ? avatarPhotoUrl(reg.avatar_url, px2x) : null;

    /** @type {{ url: string, url2x: string, source: 'soard' | 'store' | 'medusa' } | null} */
    let website = null;

    // 1. SOARD_DB exact full-name match
    const soardFull = matchSoardFull(words);
    if (soardFull) {
      const url = avatarPhotoUrl(soardFull.p, px);
      const url2x = avatarPhotoUrl(soardFull.p, px2x);
      if (url && url2x) website = { url, url2x, source: 'soard' };
    }

    // 2. SOARD_DB company-domain email match (never runs for outside domains)
    if (!website && resolvedEmail) {
      const soardEmail = matchSoardByCompanyEmail(resolvedEmail);
      if (soardEmail) {
        const url = avatarPhotoUrl(soardEmail.p, px);
        const url2x = avatarPhotoUrl(soardEmail.p, px2x);
        if (url && url2x) website = { url, url2x, source: 'soard' };
      }
    }

    // 3. Store website crew (team.json): full-name match, or first-name-only match
    //    strictly gated on the whole active staff roster having exactly one person with that first name.
    if (!website && words.length > 0) {
      const fullStore = storeEntries.filter(
        (e) => e.words.length > 1 && words.length > 1 && e.words[0] === words[0] && e.words.at(-1) === words.at(-1),
      );
      let chosen = fullStore.length === 1 ? fullStore[0] : null;
      if (!chosen && isUniqueActiveFirst(first, { id: resolvedId }, words)) {
        const firstStore = storeEntries.filter((e) => e.words.length === 1 && e.words[0] === first);
        if (firstStore.length === 1) chosen = firstStore[0];
      }
      if (chosen) {
        const url = avatarPhotoUrl(chosen.src, px);
        const url2x = avatarPhotoUrl(chosen.src, px2x);
        if (url && url2x) website = { url, url2x, source: 'store' };
      }
    }

    // 4. SOARD_DB team single-word first-name match only when active roster confirms unique first name
    //    and no conflicting last name exists.
    if (!website && first && isUniqueActiveFirst(first, { id: resolvedId }, words)) {
      const firstSoard = pickOne(
        soardPeople.filter((x) => {
          if (x.group !== 'team' || x.w[0] !== first) return false;
          if (words.length > 1 && x.w.length > 1 && words.at(-1) !== x.w.at(-1)) return false;
          return true;
        }),
      );
      if (firstSoard) {
        const url = avatarPhotoUrl(firstSoard.p, px);
        const url2x = avatarPhotoUrl(firstSoard.p, px2x);
        if (url && url2x) website = { url, url2x, source: 'soard' };
      }
    }

    // 5. Medusa synced website avatar
    if (!website && !reg?.has_custom_avatar && reg?.avatar_url) {
      const url = avatarPhotoUrl(reg.avatar_url, px);
      const url2x = avatarPhotoUrl(reg.avatar_url, px2x);
      if (url && url2x) website = { url, url2x, source: 'medusa' };
    }

    const hasWebsite = Boolean(website || reg?.has_website_avatar);
    if (customUrl && customUrl2x) {
      return { url: customUrl, url2x: customUrl2x, source: 'custom', hasCustom: true, hasWebsite };
    }
    if (website) {
      return { url: website.url, url2x: website.url2x, source: website.source, hasCustom: false, hasWebsite: true };
    }
    return { url: null, url2x: null, source: null, hasCustom: false, hasWebsite: false };
  }

  /**
   * Resolves the signed-in admin's sidebar identity (name, initials, photo, photo2x)
   * through the same directory, so custom Medusa uploads and website photos match everywhere.
   *
   * @param {string} email
   * @param {{ px?: number }} [options]
   * @returns {{ name: string, initials: string, photo: string | null, photo2x: string | null } | null}
   */
  function forSignedInEmail(email, options = {}) {
    const addr = String(email || '').trim().toLowerCase();
    if (!addr.includes('@')) return null;
    const px = options.px ?? 56;
    const staffRow = activeByEmail.get(addr) ?? null;
    const soardInfo = personForEmail(addr, soardRows, staffRow?.display_name ?? '', {
      companyDomains: allowedDomains,
    });

    const displayName = staffRow?.display_name?.trim() || soardInfo?.name || '';
    const resolved = forPerson(
      { id: staffRow?.id ?? null, name: displayName, email: addr },
      { px },
    );

    if (!displayName && !resolved.url) return null;
    const name = displayName || addr;
    return {
      name,
      initials: nameInitials(name),
      photo: resolved.url ?? soardInfo?.photo ?? null,
      photo2x: resolved.url2x ?? soardInfo?.photo2x ?? null,
    };
  }

  /**
   * Builds a lightweight lookup map `{ byId, byName }` for client-rendered views (like Store Reports).
   * @param {number} [px=48]
   */
  function toClientMap(px = 48) {
    /** @type {Record<string, string>} */
    const byId = {};
    /** @type {Record<string, string>} */
    const byName = {};
    const add = (id, name, email) => {
      const av = forPerson({ id, name, email }, { px });
      if (!av.url) return;
      if (id) byId[String(id)] = av.url;
      const key = String(name || '').trim().toLowerCase();
      if (key) byName[key] = av.url;
    };
    for (const s of activeStaff) add(s.id, s.display_name, s.email ?? null);
    for (const r of registerList) add(r.staff_id, r.display_name, null);
    return { byId, byName };
  }

  return { forPerson, forSignedInEmail, toClientMap };
}

/**
 * Loads the unified avatar directory on the server:
 * - active staff roster from `env.DB` (cached 5 min, 60s failure backoff)
 * - charity People rows from `env.SOARD_DB` (cached 5 min, 60s failure backoff)
 * - Medusa register-staff list via injected `fetchRegisterStaff` (cached 60s, 60s failure backoff)
 *
 * @param {{
 *   DB?: D1Database,
 *   SOARD_DB?: D1Database,
 *   MEDUSA_BACKEND_URL?: string,
 *   MEDUSA_ADMIN_KEY?: string,
 * } | undefined} env
 * @param {{
 *   registerStaff?: RegisterStaffInput[],
 *   activeStaff?: ActiveStaffInput[],
 *   fetchRegisterStaff?: (signal: AbortSignal) => Promise<RegisterStaffInput[]>,
 *   now?: number,
 *   medusaTimeoutMs?: number,
 * }} [options]
 */
export async function loadStaffAvatars(env, options = {}) {
  const now = options.now ?? Date.now();

  const rosterPromise = (async () => {
    if (Array.isArray(options.activeStaff)) return options.activeStaff;
    const db = env?.DB;
    if (!db) return [];
    let entry = rosterCache.get(db);
    if (!entry) {
      entry = {};
      rosterCache.set(db, entry);
    }
    if (entry.roster && now - entry.roster.at < CACHE_TTL_MS) return entry.roster.staff;
    if (entry.failedAt != null && now - entry.failedAt < FAILURE_TTL_MS) return entry.roster?.staff ?? [];
    try {
      const res = await db.prepare('SELECT id, display_name, email FROM staff WHERE active = 1').all();
      const staff = Array.isArray(res?.results)
        ? /** @type {ActiveStaffInput[]} */ (res.results)
        : [];
      entry.roster = { at: now, staff };
      entry.failedAt = undefined;
      return staff;
    } catch (err) {
      console.error('Staff avatars (roster):', err);
      entry.failedAt = now;
      return entry.roster?.staff ?? [];
    }
  })();

  const soardPromise = (async () => {
    const soardDb = env?.SOARD_DB;
    if (!soardDb) return [];
    let entry = soardCache.get(soardDb);
    if (!entry) {
      entry = {};
      soardCache.set(soardDb, entry);
    }
    if (entry.team && now - entry.team.at < CACHE_TTL_MS) return entry.team.rows;
    if (entry.teamFailedAt != null && now - entry.teamFailedAt < FAILURE_TTL_MS) return entry.team?.rows ?? [];
    try {
      const result = await soardDb.prepare('SELECT slug, data FROM team').all();
      const rows = Array.isArray(result?.results) ? result.results : [];
      entry.team = { at: now, rows };
      entry.teamFailedAt = undefined;
      return rows;
    } catch (err) {
      console.error('Staff avatars (SOARD_DB):', err);
      entry.teamFailedAt = now;
      return entry.team?.rows ?? [];
    }
  })();

  const medusaPromise = (async () => {
    if (Array.isArray(options.registerStaff)) return options.registerStaff;
    const base = env?.MEDUSA_BACKEND_URL?.replace(/\/+$/, '');
    if (!base || !env?.MEDUSA_ADMIN_KEY || typeof options.fetchRegisterStaff !== 'function') return [];
    const cached = medusaCache.get(base);
    if (cached && cached.failedAt == null && now - cached.at < MEDUSA_CACHE_TTL_MS) {
      return /** @type {RegisterStaffInput[]} */ (cached.staff);
    }
    if (cached && cached.failedAt != null && now - cached.failedAt < FAILURE_TTL_MS) {
      return /** @type {RegisterStaffInput[]} */ (cached.staff);
    }
    try {
      const staff = await options.fetchRegisterStaff(AbortSignal.timeout(options.medusaTimeoutMs ?? 1_500));
      const active = Array.isArray(staff) ? staff.filter((s) => s?.active !== false) : [];
      medusaCache.set(base, { at: now, staff: active });
      return active;
    } catch (err) {
      console.error('Staff avatars (Medusa):', err);
      medusaCache.set(base, { at: cached?.at ?? 0, staff: cached?.staff ?? [], failedAt: now });
      return /** @type {RegisterStaffInput[]} */ (cached?.staff ?? []);
    }
  })();

  const [activeStaff, soardRows, registerStaff] = await Promise.all([rosterPromise, soardPromise, medusaPromise]);
  return createAvatarDirectory({ activeStaff, soardRows, registerStaff });
}
