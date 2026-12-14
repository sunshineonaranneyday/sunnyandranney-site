/** Shared by the Transfers pages: shapes, labels, validation, and request helpers. */

export type TransferStatus = 'draft' | 'in_transit' | 'received' | 'cancelled';

export interface TransferBinHint {
  code: string;
  pieces: number;
}

export interface TransferSummary {
  id: string;
  number: number;
  display_number: string;
  from_location_id: string;
  from_location_name: string;
  to_location_id: string;
  to_location_name: string;
  status: TransferStatus;
  reason: 'restock' | 'customer' | 'return' | 'other';
  pickup_id: string | null;
  created_by: string;
  created_at: string;
  sent_at: string | null;
  sent_by: string | null;
  closed_at: string | null;
  closed_by: string | null;
  notes: string | null;
  line_count: number;
  units: number;
  shipped: number;
  received: number;
  label_run_id: string | null;
  labels_printed_at: string | null;
}

export interface TransferLine {
  id: string;
  position: number;
  variant_id: string | null;
  title: string;
  unit_tracked: boolean;
  state: string;
  quantity: number;
  shipped: number;
  received: number;
  damaged: number;
  over: number;
  lost: number;
  in_transit: number;
  thumbnail: string | null;
  barcode: string | null;
  price_cents: number | null;
  bins: TransferBinHint[];
}

export interface TransferReceiptSummary {
  id: string;
  staff_id: string;
  occurred_at: string;
  lines: { transfer_line_id: string; received: number; damaged: number }[];
  label_run_id: string | null;
  labels_printed_at: string | null;
}

export interface TransferDetail extends Omit<TransferSummary, 'line_count' | 'units' | 'shipped' | 'received' | 'label_run_id' | 'labels_printed_at'> {
  lines: TransferLine[];
  receipts: TransferReceiptSummary[];
  loaded_unit_ids: string[];
  loaded_pieces: { id: string; number: number; variant_id: string; location_id: string; state: string; status: string }[];
}

export interface WarehouseStockItem {
  variant_id: string;
  title: string;
  sku: string | null;
  vendor_sku: string | null;
  barcode: string | null;
  thumbnail: string | null;
  price_cents: number | null;
  unit_tracked: boolean;
  vendor_name: string | null;
  vendor_code: string | null;
  available: number;
  store_available: number;
  on_transfer: number;
  free_to_request: number;
  pieces: number;
  bins: TransferBinHint[];
}

export const TRANSFER_STATUS: Record<TransferStatus, { label: string; badge: string }> = {
  draft: { label: 'Waiting for warehouse', badge: 'badge badge-pending' },
  in_transit: { label: 'On the truck', badge: 'badge badge-sent' },
  received: { label: 'Checked in', badge: 'badge badge-approved' },
  cancelled: { label: 'Cancelled', badge: 'badge badge-rejected' },
};

export const transferNumber = (n: number) => `TR-${String(n).padStart(4, '0')}`;

export function transferStats(list: TransferSummary[]) {
  const draft = list.filter((t) => t.status === 'draft');
  const inTransit = list.filter((t) => t.status === 'in_transit');
  const received = list.filter((t) => t.status === 'received');
  const tagsToPrint = received.filter((t) => t.label_run_id && !t.labels_printed_at);
  return {
    active: draft.length + inTransit.length,
    draft: draft.length,
    draftUnits: draft.reduce((sum, t) => sum + t.units, 0),
    inTransit: inTransit.length,
    inTransitUnits: inTransit.reduce((sum, t) => sum + Math.max(0, t.shipped - t.received), 0),
    received: received.length,
    tagsToPrint: tagsToPrint.length,
    all: list.length,
  };
}

export function buildTransferLines(
  items: Pick<WarehouseStockItem, 'variant_id' | 'free_to_request'>[],
  chosen: Record<string, number>,
): { variant_id: string; quantity: number }[] {
  return items
    .map((item) => {
      const raw = Math.floor(Number(chosen[item.variant_id] ?? 0) || 0);
      const qty = Math.min(Math.max(0, raw), Math.max(0, item.free_to_request));
      return { variant_id: item.variant_id, quantity: qty };
    })
    .filter((line) => line.quantity > 0);
}

export interface CheckInRowInput {
  id: string;
  max: number;
  good: number;
  damaged: number;
  unitTracked?: boolean;
  damagedUnitIds?: string[];
}

export interface CheckInRowResult {
  id: string;
  valid: boolean;
  over: boolean;
  missing: number;
  error: string | null;
}

export function validateCheckInRow(row: CheckInRowInput): CheckInRowResult {
  const good = Number(row.good);
  const damaged = Number(row.damaged);
  if (!Number.isInteger(good) || good < 0 || !Number.isInteger(damaged) || damaged < 0) {
    return { id: row.id, valid: false, over: false, missing: 0, error: 'Use whole numbers 0 or higher.' };
  }
  const total = good + damaged;
  if (total > row.max) {
    return { id: row.id, valid: false, over: true, missing: 0, error: `Only ${row.max} on the truck.` };
  }
  if (row.unitTracked && damaged > 0 && (row.damagedUnitIds?.length ?? 0) !== damaged) {
    return { id: row.id, valid: false, over: false, missing: row.max - total, error: `Pick which ${damaged} piece${damaged === 1 ? '' : 's'} arrived damaged.` };
  }
  return { id: row.id, valid: true, over: false, missing: row.max - total, error: null };
}

export function validateCheckIn(rows: CheckInRowInput[]) {
  const results = rows.map(validateCheckInRow);
  const totalEntered = rows.reduce((sum, r) => sum + Math.max(0, Number(r.good) || 0) + Math.max(0, Number(r.damaged) || 0), 0);
  const totalMissing = results.reduce((sum, r) => sum + r.missing, 0);
  const valid = results.every((r) => r.valid) && totalEntered > 0;
  return { valid, totalEntered, totalMissing, results };
}

/** Where the transfer check-in page goes once Medusa confirms receipt. */
export function afterReceiveTransferAction(
  transferId: string,
  response: { label_run_id?: string | null; labels?: number; printed?: boolean },
): { kind: 'printed'; href: string } | { kind: 'labels'; href: string } | { kind: 'reload'; href: string } {
  const labels = response.labels ?? 0;
  if (response.printed && labels > 0) {
    return { kind: 'printed', href: `/admin/receiving/transfers/${encodeURIComponent(transferId)}/?printed=${labels}` };
  }
  if (response.label_run_id && labels > 0) {
    return { kind: 'labels', href: `/admin/receiving/labels/${encodeURIComponent(response.label_run_id)}/?transfer=${encodeURIComponent(transferId)}` };
  }
  return { kind: 'reload', href: `/admin/receiving/transfers/${encodeURIComponent(transferId)}/` };
}
