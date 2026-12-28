import { buildHoursSyncCheck } from './sync-check.mjs';

export interface HoursSyncSource {
  id: 'google_website' | 'apple_maps';
  label: string;
  status: 'synced' | 'out_of_sync' | 'unknown' | 'error';
  summary: string | null;
  checkedAt: string | null;
  note: string | null;
  diffs: string[];
}

export interface HoursSyncCheck {
  allSynced: boolean;
  outOfSyncCount: number;
  issueCount: number;
  adminSummary: string;
  sources: HoursSyncSource[];
}

function safeJson(raw: string | null | undefined): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Reads D1 `settings:hours` (Google/website/email) and `settings:apple-hours` (Apple Maps)
 * in one query and compares them against the saved Admin/Medusa store hours.
 */
export async function loadHoursSyncCheck(
  db: D1Database | undefined,
  adminSettings: {
    set: boolean;
    regular: Array<{ day: number; closed: boolean; open: string; close: string }>;
    holidays: Array<{ date: string; label?: string; closed: boolean; open: string; close: string }>;
  } | null,
  today: string,
): Promise<HoursSyncCheck | null> {
  if (!db || !adminSettings) return null;
  try {
    const res = await db
      .prepare("SELECT key, value, updated_at FROM settings WHERE key IN ('settings:hours', 'settings:apple-hours')")
      .all<{ key: string; value: string; updated_at: string | null }>();
    const rows = new Map((res.results ?? []).map((r) => [r.key, r]));
    const hoursRow = rows.get('settings:hours');
    const appleRow = rows.get('settings:apple-hours');
    return buildHoursSyncCheck(
      adminSettings,
      hoursRow ? { data: safeJson(hoursRow.value), updatedAt: hoursRow.updated_at } : null,
      appleRow ? { data: safeJson(appleRow.value), updatedAt: appleRow.updated_at } : null,
      today,
    );
  } catch {
    return null;
  }
}
