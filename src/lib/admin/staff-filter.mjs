/**
 * Pure Staff page status and filtering helpers shared by staff.astro and unit tests.
 */

/**
 * True when an active staff member is missing their clock PIN, or (when Medusa
 * register data loaded) has POS & Warehouse enabled without a register PIN.
 *
 * @param {{ active: boolean | number; pin_hash?: string | null }} person
 * @param {{ has_pin?: boolean } | null | undefined} reg
 * @param {boolean} registerLoaded True only when Medusa is configured AND register staff loaded cleanly.
 * @returns {boolean}
 */
export function needsAnyPin(person, reg, registerLoaded) {
  if (!person.active) return false;
  if (!person.pin_hash) return true;
  if (registerLoaded && reg && !reg.has_pin) return true;
  return false;
}

/**
 * Builds the lowercase search string for a staff table row.
 *
 * @param {{ display_name?: string | null; email?: string | null; gusto_department?: string | null }} person
 * @param {string | null | undefined} roleLabel
 * @returns {string}
 */
export function staffSearchText(person, roleLabel) {
  return [person.display_name, person.email, person.gusto_department, roleLabel]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

/**
 * Pure predicate deciding whether a staff row matches the active search query and filter chip.
 *
 * @param {{ search: string; needPin: boolean; hasPos: boolean }} row
 * @param {string} query
 * @param {'all' | 'need-pin' | 'pos' | 'clock-only' | string} filter
 * @returns {boolean}
 */
export function matchesStaffFilter(row, query, filter) {
  const q = query.trim().toLowerCase();
  if (q && !row.search.includes(q)) return false;
  if (filter === 'need-pin') return row.needPin;
  if (filter === 'pos') return row.hasPos;
  if (filter === 'clock-only') return !row.hasPos;
  return true;
}
