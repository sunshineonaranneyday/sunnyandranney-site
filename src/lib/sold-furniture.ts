/**
 * Pure, client-safe helpers for the Admin Sold furniture screen and instant
 * single-item catalog pull on Order emails (Step 3).
 */

export type SoldFurnitureStatus =
  | 'open'
  | 'scanned_out'
  | 'pickup_opened'
  | 'gone_before_tagging'
  | 'refunded';

export type BuildingKey = 'store' | 'warehouse';

export interface CutoverConfig {
  sold_furniture_since: string | null;
  store_tagging_finished_at: string | null;
  warehouse_tagging_finished_at: string | null;
}

const STORE_TZ = 'America/New_York';
const USD_FORMAT = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/** Formats an ISO timestamp or YYYY-MM-DD date in Roswell, GA (Eastern) time. */
export function formatStoreDate(iso: string | null | undefined): string {
  if (!iso) return 'Not set';
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00Z` : iso;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', {
    timeZone: STORE_TZ,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/** Short label for staff identifiers in tables (avoids multi-line email wrapping). */
export function staffLabel(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  const at = trimmed.indexOf('@');
  return at > 0 ? trimmed.slice(0, at) : trimmed;
}

export function statusBadge(s: SoldFurnitureStatus): { label: string; cls: string } {
  switch (s) {
    case 'open':
      return { label: 'Needs settlement', cls: 'badge badge-pending' };
    case 'scanned_out':
      return { label: 'Scanned out', cls: 'badge badge-approved' };
    case 'pickup_opened':
      return { label: 'Pickup opened', cls: 'badge badge-approved' };
    case 'gone_before_tagging':
      return { label: 'Gone before tagging', cls: 'badge' };
    case 'refunded':
      return { label: 'Refunded', cls: 'badge' };
  }
}

/**
 * Buildings for which "Gone before tagging" is still permitted for a given sale timestamp.
 * A building is eligible only if its tagging has not finished yet OR the sale happened
 * strictly before `*_tagging_finished_at`.
 */
export function eligibleGoneBuildings(
  soldAtIso: string,
  config: Pick<CutoverConfig, 'store_tagging_finished_at' | 'warehouse_tagging_finished_at'>,
): BuildingKey[] {
  const soldMs = new Date(soldAtIso).getTime();
  const out: BuildingKey[] = [];

  const warehouseDoneMs = config.warehouse_tagging_finished_at
    ? new Date(config.warehouse_tagging_finished_at).getTime()
    : null;
  if (warehouseDoneMs === null || Number.isNaN(warehouseDoneMs) || soldMs < warehouseDoneMs) {
    out.push('warehouse');
  }

  const storeDoneMs = config.store_tagging_finished_at
    ? new Date(config.store_tagging_finished_at).getTime()
    : null;
  if (storeDoneMs === null || Number.isNaN(storeDoneMs) || soldMs < storeDoneMs) {
    out.push('store');
  }

  return out;
}

/** Top stat summary for the Open to settle card. Never claims unlocked when no cutoff date is saved. */
export function openStatSummary(openCount: number, soldFurnitureSince: string | null): {
  value: string;
  note: string;
  accent: boolean;
} {
  if (!soldFurnitureSince) {
    return { value: 'Not set', note: 'Pick a cutoff date first', accent: true };
  }
  if (openCount > 0) {
    return { value: String(openCount), note: 'blocks opening count', accent: true };
  }
  return { value: '0', note: 'Opening count unlocked', accent: false };
}

/** Empty-state heading & copy, distinguishing missing cutoff, filtered empty search, and cleared list. */
export function soldFurnitureEmptyState(params: {
  status: 'open' | 'resolved' | 'all';
  q: string;
  soldFurnitureSince: string | null;
}): { title: string; body: string; showClearSearch: boolean } {
  const trimmedQ = params.q.trim();
  if (trimmedQ) {
    return {
      title: `No ${params.status === 'open' ? 'open ' : ''}lines match "${trimmedQ}".`,
      body: 'Clear the search filter to see the rest of the list.',
      showClearSearch: true,
    };
  }
  if (!params.soldFurnitureSince) {
    return {
      title: 'No sales are loaded yet.',
      body: 'Pick a cutoff date above and click Save & sync so furniture sales join this list before an opening count.',
      showClearSearch: false,
    };
  }
  if (params.status === 'open') {
    return {
      title: 'Every sold furniture piece is settled.',
      body: 'This list is clear and ready for an opening count.',
      showClearSearch: false,
    };
  }
  return {
    title: 'No matching sold furniture lines.',
    body: 'Try switching views to see other lines.',
    showClearSearch: false,
  };
}

export function soldFurnitureViewHref(
  current: { status: string; q: string },
  overrides: Record<string, string>,
): string {
  const next = new URLSearchParams();
  const merged = { status: current.status, q: current.q, offset: '', ...overrides };
  for (const [k, v] of Object.entries(merged)) {
    if (v && !(k === 'status' && v === 'open') && !(k === 'offset' && v === '0')) {
      next.set(k, v);
    }
  }
  const s = next.toString();
  return s ? `/admin/receiving/sold-furniture/?${s}` : '/admin/receiving/sold-furniture/';
}

export function pageRange(offset: number, itemCount: number, total: number, pageSize: number): {
  start: number;
  end: number;
  hasPrev: boolean;
  hasNext: boolean;
  prevOffset: number;
  nextOffset: number;
} {
  return {
    start: total > 0 && itemCount > 0 ? offset + 1 : 0,
    end: Math.min(offset + itemCount, total),
    hasPrev: offset > 0,
    hasNext: offset + itemCount < total,
    prevOffset: Math.max(0, offset - pageSize),
    nextOffset: offset + pageSize,
  };
}

/** Formats a decimal price string (e.g. "1295.00") as "$1,295.00", or "" when missing/invalid. */
export function formatUsdString(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined || raw === '') return '';
  const n = Number(raw);
  if (!Number.isFinite(n)) return '';
  return USD_FORMAT.format(n);
}

/** Builds an honest toast message from the single-product import response. */
export function formatImportToast(body: {
  title?: string;
  price_book?: { updated?: boolean; error?: string };
  order_emails_rematched?: { items_matched?: number };
} | null | undefined): { tone: 'ok' | 'error'; message: string } {
  const name = body?.title || 'item';
  const matched = body?.order_emails_rematched?.items_matched ?? 0;
  const matchNote =
    matched > 0 ? ` Matched ${matched} order email ${matched === 1 ? 'line' : 'lines'}.` : '';

  if (body?.price_book?.updated === false) {
    const why = body.price_book.error ? ` (${body.price_book.error})` : '';
    return {
      tone: 'error',
      message: `Imported ${name} into the catalog, but register prices did not refresh yet${why}.${matchNote}`,
    };
  }
  return {
    tone: 'ok',
    message: matched > 0
      ? `Imported ${name}, refreshed register prices, and matched ${matched} order email ${matched === 1 ? 'line' : 'lines'}.`
      : `Imported ${name} into the catalog and refreshed register prices.`,
  };
}
