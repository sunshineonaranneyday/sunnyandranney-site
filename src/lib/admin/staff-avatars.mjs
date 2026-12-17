/**
 * Staff avatar resolution across admin.sunnyandranney.com.
 *
 * Combines three sources in strict priority order:
 * 1. Custom manager-uploaded staff photo in Medusa (`register_staff.avatar_url` when `has_custom_avatar`)
 * 2. Charity People directory (`SOARD_DB.team`, read-only D1) — preserves saved studio crops & cutouts
 * 3. Store website crew (`src/content/settings/team.json`) — zero-latency bundled fallback
 * 4. Medusa's synced website photo (`register_staff.avatar_url`)
 *
 * Every returned URL is normalized to the store's Cloudflare Images account so it
 * always complies with ADMIN_CSP (`img-src`). Ambiguous first names never guess.
 */
import storeTeamJson from '../../content/settings/team.json' with { type: 'json' };

const CF_HASH = 'ROYFuPmfN2vPS6mt5sCkZQ';
export const CF_ORIGIN = `https://imagedelivery.net/${CF_HASH}`;
const CF_PROXY_RE = new RegExp(`^https?:\\/\\/[^/]+\\/cdn-cgi\\/imagedelivery\\/${CF_HASH}\\/`);
const NAMED_VARIANTS = new Set(['public', 'nav', 'footer', 'og', 'full']);
const MEMORIAL_PREFIX = /^\s*in memoriam\s*[,:]?\s*/i;
const CUTOUT_BACKDROP = 'F5F4F0';
const SOARD_CACHE_TTL_MS = 5 * 60 * 1000;
const MEDUSA_CACHE_TTL_MS = 60 * 1000;

/** @type {WeakMap<object, { at: number, rows: Array<{ slug?: string, data: string }> }>} */
const soardTeamCache = new WeakMap();
/** @type {Map<string, { at: number, staff: Array<Record<string, unknown>> }>} */
const medusaStaffCache = new Map();

export function invalidateRegisterStaffAvatarCache() {
  medusaStaffCache.clear();
}

/**
 * Extracts a Cloudflare Images ID from our account's imagedelivery.net or
 * /cdn-cgi/imagedelivery/ URLs, preserving any explicit `trim=...` transform.
 * Returns null for any URL outside our account (keeps URLs inside ADMIN_CSP).
 *
 * @param {unknown} src
 * @returns {{ id: string, trim: string | null } | null}
 */
export function parseCfImage(src) {
  if (typeof src !== 'string') return null;
  const trimmed = src.trim();
  if (!trimmed) return null;

  let rest = '';
  if (trimmed.startsWith(`${CF_ORIGIN}/`)) {
    rest = trimmed.slice(CF_ORIGIN.length + 1);
  } else if (CF_PROXY_RE.test(trimmed)) {
    rest = trimmed.replace(CF_PROXY_RE, '');
  } else {
    return null;
  }

  rest = rest.split(/[?#]/)[0].replace(/^\/+|\/+$/g, '');
  if (!rest || rest.includes('..')) return null;

  const segments = rest.split('/').filter(Boolean);
  if (segments.length === 0) return null;

  let trim = null;
  let idSegments = segments;
  if (segments.length >= 2) {
    const last = segments[segments.length - 1];
    const isVariant = NAMED_VARIANTS.has(last) || /(?:^|,)(?:w|h|fit|trim|gravity|q|format|segment|background|metadata)=/.test(last);
    if (isVariant) {
      const trimMatch = /(?:^|,)(trim=[^,]+)/.exec(last);
      if (trimMatch) trim = trimMatch[1];
      idSegments = segments.slice(0, -1);
    }
  }

  const id = idSegments.join('/');
  return id && !id.includes('..') ? { id, trim } : null;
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
 * Builds a square, CSP-safe Cloudflare Images avatar URL at `px` pixels.
 * @param {unknown} src
 * @param {number} [px=96]
 * @param {Record<string, unknown> | null} [personMeta=null]
 * @returns {string | null}
 */
export function avatarImageUrl(src, px = 96, personMeta = null) {
  const parsed = parseCfImage(src);
  if (!parsed) return null;
  const size = Math.max(24, Math.min(512, Math.round(px)));
  const parts = [];
  const crop = personMeta ? validCrop(personMeta) : null;
  if (crop) {
    parts.push(`trim=${crop.top};${crop.W - crop.left - crop.side};${crop.H - crop.top - crop.side};${crop.left}`);
  } else if (parsed.trim) {
    parts.push(parsed.trim);
  }
  parts.push(`w=${size}`, `h=${size}`, 'fit=cover');
  if (!crop && !parsed.trim) parts.push('gravity=face');
  if (personMeta?.photoCutout) parts.push('segment=foreground', `background=%23${CUTOUT_BACKDROP}`);
  parts.push('q=85', 'metadata=none');
  return `${CF_ORIGIN}/${parsed.id}/${parts.join(',')}`;
}

/** Normalized alphabetic name tokens, e.g. "Staci Ranney" -> ["staci", "ranney"]. */
export function nameWords(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
}

/**
 * @typedef {{
 *   url: string | null;
 *   url2x: string | null;
 *   source: 'custom' | 'soard' | 'store' | 'medusa' | null;
 *   hasCustom: boolean;
 *   hasWebsite: boolean;
 * }} ResolvedAvatar
 */

/**
 * Builds an avatar directory from bundled store crew, SOARD_DB rows, and Medusa register-staff.
 *
 * @param {{
 *   storeTeam?: Array<{ name?: string, imageUrl?: string }>,
 *   soardRows?: Array<{ slug?: string, data: string | Record<string, unknown> }>,
 *   registerStaff?: Array<{
 *     id?: string,
 *     staff_id?: string,
 *     display_name?: string,
 *     avatar_url?: string | null,
 *     has_custom_avatar?: boolean,
 *     has_website_avatar?: boolean,
 *   }>,
 * }} [sources]
 */
export function createAvatarDirectory(sources = {}) {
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
    if (!name || !src || w.length === 0 || !parseCfImage(src)) continue;
    storeEntries.push({ name, words: w, src });
  }

  /** @type {Array<{ p: Record<string, unknown>, name: string, group: string, status: string, words: string[] }>} */
  const soardPeople = [];
  for (const row of Array.isArray(sources.soardRows) ? sources.soardRows : []) {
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
    if (w.length === 0 || !parseCfImage(parsed.photo)) continue;
    const group = parsed.group === 'board' || parsed.group === 'advisory' ? parsed.group : 'team';
    soardPeople.push({ p: parsed, name, group, status, words: w });
  }

  const registerList = Array.isArray(sources.registerStaff) ? sources.registerStaff : [];
  /** @type {Map<string, typeof registerList[number]>} */
  const regByStaffId = new Map();
  /** @type {Map<string, Array<typeof registerList[number]>>} */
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
      ? pickOne(soardPeople.filter((x) => x.words.length > 1 && x.words[0] === w[0] && x.words.at(-1) === w.at(-1)))
      : null;

  const matchSoardByEmail = (email) => {
    const addr = String(email || '').trim().toLowerCase();
    if (!addr.includes('@')) return null;
    const localRaw = addr.split('@')[0];
    const fullMatch = matchSoardFull(nameWords(localRaw));
    if (fullMatch) return fullMatch;
    const localJoined = nameWords(localRaw).join('');
    if (!localJoined) return null;
    return pickOne(
      soardPeople.filter(
        (x) =>
          x.group === 'team' &&
          [x.words[0], x.words.join(''), x.words[0][0] + x.words.at(-1)].includes(localJoined),
      ),
    );
  };

  /**
   * Resolves a person's avatar photo.
   *
   * @param {{ id?: string | null, name?: string | null, email?: string | null }} person
   * @param {{ activeNames?: string[], px?: number }} [options]
   * @returns {ResolvedAvatar}
   */
  function forPerson(person, options = {}) {
    const px = options.px ?? 72;
    const px2x = Math.min(256, px * 2);
    const words = nameWords(person?.name);
    const first = words[0] ?? '';

    // Count how many active staff share this first name so we never guess on collisions.
    const activeNames = Array.isArray(options.activeNames) ? options.activeNames : [];
    let firstCount = 0;
    if (first && activeNames.length > 0) {
      for (const n of activeNames) {
        if (nameWords(n)[0] === first) firstCount += 1;
      }
    }
    const firstNameAmbiguous = firstCount > 1;

    // Locate matching Medusa register-staff record (exact ID or unique exact normalized name).
    let reg = person?.id ? (regByStaffId.get(String(person.id)) ?? null) : null;
    if (!reg && words.length > 0) {
      const byName = regByFullKey.get(words.join(' ')) ?? [];
      if (byName.length === 1) reg = byName[0];
    }

    const customUrl = reg?.has_custom_avatar && reg.avatar_url ? avatarImageUrl(reg.avatar_url, px) : null;
    const customUrl2x = reg?.has_custom_avatar && reg.avatar_url ? avatarImageUrl(reg.avatar_url, px2x) : null;

    // Resolve website photo (used both as fallback and to tell whether clearing a custom photo reverts to a website photo).
    /** @type {{ url: string, url2x: string, source: 'soard' | 'store' | 'medusa' } | null} */
    let website = null;

    // 1. SOARD_DB exact full name
    const soardFull = matchSoardFull(words);
    if (soardFull) {
      const url = avatarImageUrl(soardFull.p.photo, px, soardFull.p);
      const url2x = avatarImageUrl(soardFull.p.photo, px2x, soardFull.p);
      if (url && url2x) website = { url, url2x, source: 'soard' };
    }

    // 2. SOARD_DB email match
    if (!website && person?.email) {
      const soardEmail = matchSoardByEmail(person.email);
      if (soardEmail) {
        const url = avatarImageUrl(soardEmail.p.photo, px, soardEmail.p);
        const url2x = avatarImageUrl(soardEmail.p.photo, px2x, soardEmail.p);
        if (url && url2x) website = { url, url2x, source: 'soard' };
      }
    }

    // 3. Store website crew (team.json) — exact full match or unambiguous first-name match
    if (!website && words.length > 0) {
      const fullStore = storeEntries.filter(
        (e) => e.words.length > 1 && words.length > 1 && e.words[0] === words[0] && e.words.at(-1) === words.at(-1),
      );
      let chosen = fullStore.length === 1 ? fullStore[0] : null;
      if (!chosen && !firstNameAmbiguous) {
        const firstStore = storeEntries.filter((e) => {
          if (e.words[0] !== first) return false;
          // If both input and entry carry a last name, require last names to match.
          if (words.length > 1 && e.words.length > 1 && words.at(-1) !== e.words.at(-1)) return false;
          return true;
        });
        if (firstStore.length === 1) chosen = firstStore[0];
      }
      if (chosen) {
        const url = avatarImageUrl(chosen.src, px);
        const url2x = avatarImageUrl(chosen.src, px2x);
        if (url && url2x) website = { url, url2x, source: 'store' };
      }
    }

    // 4. SOARD_DB team unambiguous first-name match (only when input has no conflicting last name)
    if (!website && first && !firstNameAmbiguous) {
      const firstSoard = pickOne(
        soardPeople.filter((x) => {
          if (x.group !== 'team' || x.words[0] !== first) return false;
          if (words.length > 1 && x.words.length > 1 && words.at(-1) !== x.words.at(-1)) return false;
          return true;
        }),
      );
      if (firstSoard) {
        const url = avatarImageUrl(firstSoard.p.photo, px, firstSoard.p);
        const url2x = avatarImageUrl(firstSoard.p.photo, px2x, firstSoard.p);
        if (url && url2x) website = { url, url2x, source: 'soard' };
      }
    }

    // 5. Medusa synced website avatar
    if (!website && !reg?.has_custom_avatar && reg?.avatar_url) {
      const url = avatarImageUrl(reg.avatar_url, px);
      const url2x = avatarImageUrl(reg.avatar_url, px2x);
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

  return { forPerson };
}

/**
 * Loads the avatar directory on the server, reading SOARD_DB and (optionally)
 * Medusa's register-staff list with short timeouts and fail-soft caching.
 *
 * @param {{
 *   SOARD_DB?: D1Database,
 *   MEDUSA_BACKEND_URL?: string,
 *   MEDUSA_ADMIN_KEY?: string,
 * } | undefined} env
 * @param {{
 *   registerStaff?: Array<{
 *     id?: string,
 *     staff_id?: string,
 *     display_name?: string,
 *     avatar_url?: string | null,
 *     has_custom_avatar?: boolean,
 *     has_website_avatar?: boolean,
 *   }>,
 *   now?: number,
 *   medusaTimeoutMs?: number,
 * }} [options]
 */
export async function loadStaffAvatars(env, options = {}) {
  const now = options.now ?? Date.now();

  const soardPromise = (async () => {
    const soardDb = env?.SOARD_DB;
    if (!soardDb) return [];
    const cached = soardTeamCache.get(soardDb);
    if (cached && now - cached.at < SOARD_CACHE_TTL_MS) return cached.rows;
    try {
      const result = await soardDb.prepare('SELECT slug, data FROM team').all();
      const rows = Array.isArray(result?.results) ? result.results : [];
      soardTeamCache.set(soardDb, { at: now, rows });
      return rows;
    } catch {
      return cached?.rows ?? [];
    }
  })();

  const medusaPromise = (async () => {
    if (Array.isArray(options.registerStaff)) return options.registerStaff;
    const base = env?.MEDUSA_BACKEND_URL?.replace(/\/+$/, '');
    const key = env?.MEDUSA_ADMIN_KEY;
    if (!base || !key) return [];
    const cached = medusaStaffCache.get(base);
    if (cached && now - cached.at < MEDUSA_CACHE_TTL_MS) return cached.staff;
    try {
      const res = await fetch(`${base}/admin/register-staff`, {
        method: 'GET',
        headers: { Authorization: `Basic ${btoa(`${key}:`)}` },
        signal: AbortSignal.timeout(options.medusaTimeoutMs ?? 1_500),
      });
      if (!res.ok) return cached?.staff ?? [];
      const data = /** @type {{ staff?: Array<Record<string, unknown>> }} */ (await res.json());
      const staff = Array.isArray(data?.staff) ? data.staff.filter((s) => s?.active !== false) : [];
      medusaStaffCache.set(base, { at: now, staff });
      return staff;
    } catch {
      return cached?.staff ?? [];
    }
  })();

  const [soardRows, registerStaff] = await Promise.all([soardPromise, medusaPromise]);
  return createAvatarDirectory({ soardRows, registerStaff });
}
