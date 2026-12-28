import { loadHoursSyncCheckFromDb } from './sync-check.mjs';

export type HoursSyncStatus =
  | 'synced'
  | 'out_of_sync'
  | 'pending'
  | 'stale'
  | 'unknown'
  | 'uncompared'
  | 'error';

export interface HoursSyncSource {
  id: 'google_email' | 'apple_maps';
  label: string;
  status: HoursSyncStatus;
  summary: string | null;
  checkedAt: string | null;
  lastReadAt: string | null;
  note: string | null;
  diffs: string[];
}

export interface HoursSyncCheck {
  allSynced: boolean;
  awaitingInitialSave: boolean;
  outOfSyncCount: number;
  failedCount: number;
  staleCount: number;
  pendingCount: number;
  loadError: string | null;
  adminSummary: string;
  sources: HoursSyncSource[];
}

export interface AdminHoursState {
  settings: {
    set: boolean;
    set_at?: string | null;
    regular: Array<{ day: number; closed: boolean; open: string; close: string }>;
    holidays: Array<{ date: string; label?: string; closed: boolean; open: string; close: string }>;
  };
  google?: {
    synced?: boolean;
    synced_at?: string | null;
  };
  apple?: {
    synced?: boolean;
    marked_at?: string | null;
  };
}

/**
 * Reads D1 `settings:hours` (Google & weekly email) and `settings:apple-hours` (Apple Maps)
 * in one query and compares them against the saved Admin/Medusa store hours.
 */
export async function loadHoursSyncCheck(
  db: D1Database | undefined,
  adminState: AdminHoursState | null,
  today: string,
): Promise<HoursSyncCheck | null> {
  return loadHoursSyncCheckFromDb(db, adminState, today) as Promise<HoursSyncCheck | null>;
}
