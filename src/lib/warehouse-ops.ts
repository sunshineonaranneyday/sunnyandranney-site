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
  quantity: number;
  value_cents: number;
}

export interface FreightClaimDetail extends FreightClaimRow {
  lines: FreightClaimLine[];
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

export function daysUntilDay(targetDay: string | null | undefined, todayIso: string): number | null {
  if (!targetDay) return null;
  const a = Date.parse(`${targetDay.slice(0, 10)}T12:00:00Z`);
  const b = Date.parse(`${todayIso.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((a - b) / 86_400_000);
}
