/**
 * People's names for the emails Medusa records them by (who received a delivery, who
 * printed its labels): the combined admin signs Medusa's records with the signed-in
 * person's email. An email with no staff row reads as itself, never as a guessed name.
 */

/**
 * Every staff member's name by lower-cased email. A page that follows a record after it
 * loads (the labels page, printed from another device) can name whoever comes next.
 * When the staff table can't be read there are none, and every email reads as itself:
 * a page that prints labels never fails for want of a name.
 *
 * @param {D1Database} db
 * @returns {Promise<Record<string, string>>}
 */
export async function staffDirectory(db) {
  /** @type {Record<string, string>} */
  const names = {};
  try {
    const { results } = await db.prepare('SELECT lower(trim(email)) AS email, display_name FROM staff WHERE email IS NOT NULL').all();
    for (const row of results) if (row.email && row.display_name?.trim()) names[row.email] = row.display_name.trim();
  } catch (err) {
    console.error('staff names:', err);
  }
  return names;
}

/**
 * Someone's name from the directory, or the email Medusa recorded when it has none.
 *
 * @param {string} email
 * @param {Record<string, string>} names
 * @returns {string}
 */
export const nameFor = (email, names) => names[email.trim().toLowerCase()] ?? email;
