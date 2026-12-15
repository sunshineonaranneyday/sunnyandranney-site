/** Shared shapes and display helpers for Warehouse Operations screens: vendor returns, freight claims, and cycle counts. */

export type VendorReturnStatus = 'draft' | 'shipped' | 'credited' | 'cancelled';
export type VendorReturnReason = 'damaged' | 'defective' | 'wrong_item' | 'overstock' | 'other';

export interface VendorReturnRow {
  id: string;
  number: number;
  vendor_id: string;
  location_id: string;
  status: VendorReturnStatus;
  reason: VendorReturnReason;
  authorization: string | null;
  created_by: string;
  created_at: string;
  shipped_at: string | null;
  shipped_by: string | null;
  expected_credit_cents: number;
  cost_cents: number;
  credit_memo: string | null;
  credited_cents: number | null;
  credited_at: string | null;
  notes: string | null;
}

export interface VendorReturnLine {
  id: string;
  return_id: string;
  variant_id: string;
  title: string;
  unit_tracked: boolean;
  state: string;
  quantity: number;
  unit_credit_cents: number;
  receipt_line_id: string | null;
  cost_cents: number;
}

export interface VendorReturnDetail extends VendorReturnRow {
  lines: VendorReturnLine[];
}

export const VENDOR_RETURN_STATUS: Record<VendorReturnStatus, { label: string; badge: string }> = {
  draft: { label: 'Draft', badge: 'badge badge-pending' },
  shipped: { label: 'Shipped, awaiting credit', badge: 'badge badge-sent' },
  credited: { label: 'Credited', badge: 'badge badge-approved' },
  cancelled: { label: 'Cancelled', badge: 'badge badge-rejected' },
};

export const VENDOR_RETURN_REASONS: Record<VendorReturnReason, string> = {
  damaged: 'Damaged in transit',
  defective: 'Defective',
  wrong_item: 'Wrong item sent',
  overstock: 'Overstock return',
  other: 'Other',
};

export const rtvNumber = (n: number) => `RTV-${String(n).padStart(4, '0')}`;

export type ClaimStatus = 'open' | 'filed' | 'settled' | 'denied' | 'withdrawn';

export interface FreightClaimRow {
  id: string;
  number: number;
  receipt_id: string;
  carrier: string;
  carrier_reference: string | null;
  delivered_on: string;
  notice_by: string;
  file_by: string;
  status: ClaimStatus;
  claimed_cents: number;
  filed_on: string | null;
  settled_cents: number | null;
  settled_on: string | null;
  created_by: string;
  created_at: string;
  notes: string | null;
}

export interface FreightClaimLine {
  id: string;
  claim_id: string;
  receipt_line_id: string;
  variant_id: string;
  title?: string;
  sku?: string | null;
  quantity: number;
  value_cents: number;
}

export interface FreightClaimDetail extends FreightClaimRow {
  purchase_order_id?: string | null;
  po_display_number?: string | null;
  vendor_name?: string | null;
  receipt_reference?: string | null;
  lines: FreightClaimLine[];
}

export interface DamagedReceiptSummary {
  receipt_id: string;
  purchase_order_id: string | null;
  po_display_number: string | null;
  vendor_name: string | null;
  reference: string | null;
  delivered_on: string;
  lines: Array<{
    receipt_line_id: string;
    variant_id: string;
    title: string;
    sku: string | null;
    damaged: number;
    unit_cost_cents: number;
  }>;
}

export const CLAIM_STATUS: Record<ClaimStatus, { label: string; badge: string }> = {
  open: { label: 'Open (not filed yet)', badge: 'badge badge-pending' },
  filed: { label: 'Filed with carrier', badge: 'badge badge-sent' },
  settled: { label: 'Settled', badge: 'badge badge-approved' },
  denied: { label: 'Denied', badge: 'badge badge-rejected' },
  withdrawn: { label: 'Withdrawn', badge: 'badge' },
};

export const claimNumber = (n: number) => `CLM-${String(n).padStart(4, '0')}`;

export type CountStatus = 'counting' | 'posted' | 'cancelled';
export type CountPurpose = 'cycle' | 'full' | 'opening';

export interface StockCountRow {
  id: string;
  number: number;
  location_id: string;
  purpose: CountPurpose;
  bin_ids: string[];
  variant_ids: string[];
  status: CountStatus;
  started_at: string;
  started_by: string;
  posted_at: string | null;
  posted_by: string | null;
  item_accuracy_bps: number | null;
  unit_accuracy_bps: number | null;
  notes: string | null;
}

export interface CountReviewLine {
  variant_id: string;
  title?: string;
  sku?: string | null;
  expected: number;
  counted: number;
  round1: number;
  round2: number | null;
  recounted: boolean;
  needs_recount: boolean;
  variance: number;
  variance_cents: number;
  unit_cost_cents: number;
}

export interface CountReviewResponse {
  count: StockCountRow;
  lines: CountReviewLine[];
  needs_recount: number;
  item_accuracy_bps: number | null;
  unit_accuracy_bps: number | null;
  pieces: Array<{
    kind: string;
    unit_id: string;
    tag_id?: string;
    bin_id?: string | null;
    from_bin_id?: string | null;
    variant_id?: string;
  }>;
}

export const COUNT_STATUS: Record<CountStatus, { label: string; badge: string }> = {
  counting: { label: 'Counting in progress', badge: 'badge badge-pending' },
  posted: { label: 'Posted', badge: 'badge badge-approved' },
  cancelled: { label: 'Cancelled', badge: 'badge badge-rejected' },
};

export const COUNT_PURPOSE: Record<CountPurpose, string> = {
  cycle: 'Cycle count',
  full: 'Full building count',
  opening: 'Opening count',
};

export const countNumber = (n: number) => `CNT-${String(n).padStart(4, '0')}`;

export function accuracyPercent(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return 'Not posted yet';
  return `${(bps / 100).toFixed(1)}%`;
}

/** Human-readable countdown for a claim deadline. */
export function deadlineWords(daysLeft: number | null): string {
  if (daysLeft === null) return '';
  if (daysLeft < 0) return `${Math.abs(daysLeft)} day${Math.abs(daysLeft) === 1 ? '' : 's'} overdue`;
  if (daysLeft === 0) return 'Due today';
  if (daysLeft === 1) return 'Due tomorrow';
  return `${daysLeft} days left`;
}

/** Build the payload for POST /admin/warehouse/vendor-returns. */
export function buildVendorReturnBody(input: {
  clientId: string;
  vendorId: string;
  locationId: string;
  reason: VendorReturnReason;
  authorization?: string | null;
  notes?: string | null;
  lines: Array<{
    variant_id: string;
    quantity: number;
    state: string;
    unit_credit_cents?: number | null;
  }>;
}) {
  return {
    client_id: input.clientId,
    vendor_id: input.vendorId,
    location_id: input.locationId,
    reason: input.reason,
    authorization: input.authorization?.trim() || null,
    notes: input.notes?.trim() || null,
    lines: input.lines
      .filter((l) => l.variant_id && l.quantity > 0)
      .map((l) => ({
        variant_id: l.variant_id,
        quantity: Math.trunc(l.quantity),
        state: l.state || 'damaged',
        ...(l.unit_credit_cents !== undefined && l.unit_credit_cents !== null
          ? { unit_credit_cents: Math.max(0, Math.trunc(l.unit_credit_cents)) }
          : {}),
      })),
  };
}

/** Build the payload for POST /admin/warehouse/claims. */
export function buildFreightClaimBody(input: {
  clientId: string;
  receiptId: string;
  carrier: string;
  carrierReference?: string | null;
  deliveredOn?: string | null;
  notes?: string | null;
  lines: Array<{ receipt_line_id: string; quantity: number; value_cents?: number | null }>;
}) {
  return {
    client_id: input.clientId,
    receipt_id: input.receiptId,
    carrier: input.carrier.trim(),
    carrier_reference: input.carrierReference?.trim() || null,
    delivered_on: input.deliveredOn?.trim() || null,
    notes: input.notes?.trim() || null,
    lines: input.lines
      .filter((l) => l.receipt_line_id && l.quantity > 0)
      .map((l) => ({
        receipt_line_id: l.receipt_line_id,
        quantity: Math.trunc(l.quantity),
        ...(l.value_cents !== undefined && l.value_cents !== null
          ? { value_cents: Math.max(0, Math.trunc(l.value_cents)) }
          : {}),
      })),
  };
}
