/** Shared by the Order Emails admin page and Admin Today: shapes, status labels, and stats. */

export type OrderEmailKind = 'order_confirmation' | 'shipping_notice' | 'delivery_update' | 'invoice' | 'unknown';
export type OrderEmailReviewStatus = 'needs_review' | 'matched' | 'ignored';
export type PoLineMatchStatus = 'matched' | 'qty_differs' | 'not_on_po' | 'unmatched_sku';

export interface ParsedOrderEmailItem {
  sku: string | null;
  title: string | null;
  quantity: number | null;
  unit_cost_cents: number | null;
  variant_id: string | null;
  in_catalog: boolean;
  po_match?: PoLineMatchStatus;
  po_quantity?: number | null;
}

export interface MissingPoLine {
  id: string;
  variant_id: string;
  title: string;
  vendor_sku: string | null;
  quantity: number;
}

export interface InboundOrderEmail {
  id: string;
  message_id: string;
  from_email: string;
  from_name: string | null;
  subject: string;
  received_at: string;
  kind: OrderEmailKind;
  status: OrderEmailReviewStatus;
  vendor_id: string | null;
  vendor_name: string | null;
  purchase_order_id: string | null;
  parsed_po_numbers: number[];
  confirmation_number: string | null;
  expected_on: string | null;
  expected_raw: string | null;
  carrier: string | null;
  tracking_number: string | null;
  items: ParsedOrderEmailItem[];
  missing_po_lines?: MissingPoLine[];
  po_mismatch_count?: number;
  applied_at: string | null;
  applied_by: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  notes: string | null;
  matched_po: {
    id: string;
    display_number: string;
    status: string;
    expected_on: string | null;
    vendor_confirmation: string | null;
    vendor_name: string;
    lines?: {
      id: string;
      variant_id: string;
      title: string;
      vendor_sku: string | null;
      quantity: number;
      expected_on: string | null;
    }[];
  } | null;
  /** Medusa's word on making a PO from it. */
  po_plan?: {
    made_po: boolean;
    waits_because: string | null;
    can_make: boolean;
    blocked: string | null;
    asks_new_po: boolean;
    asks_ships_to: boolean;
  };
  candidate_pos: {
    id: string;
    display_number: string;
    status: string;
    expected_on: string | null;
    vendor_confirmation: string | null;
  }[];
}

export interface OrderEmailSummary {
  total: number;
  needs_review: number;
  missing_po: number;
  date_updates: number;
  missing_items: number;
  item_mismatches?: number;
  new_items_to_add?: number;
  matched: number;
  ignored: number;
  other_mail?: number;
}

export const KIND_LABEL: Record<OrderEmailKind, string> = {
  order_confirmation: 'Order confirmation',
  shipping_notice: 'Shipping notice',
  delivery_update: 'Delivery update',
  invoice: 'Invoice',
  unknown: 'Vendor email',
};

/** The email made its PO, by itself or from Make the PO. */
export function emailMadePo(email: Pick<InboundOrderEmail, 'po_plan'>): boolean {
  return Boolean(email.po_plan?.made_po);
}

/** Make the PO is offered: Medusa says a person can make it, once they say what it asks. */
export function emailCanMakePo(email: Pick<InboundOrderEmail, 'po_plan'>): boolean {
  return Boolean(email.po_plan?.can_make);
}

/** Items on the email that aren't in the catalog, so can't be on its PO yet. */
export function emailNewItems(email: Pick<InboundOrderEmail, 'items'>): ParsedOrderEmailItem[] {
  return (email.items ?? []).filter((item) => !item.in_catalog);
}

export function emailNeedsPo(email: Pick<InboundOrderEmail, 'status' | 'purchase_order_id' | 'matched_po'>): boolean {
  return email.status === 'needs_review' && !email.purchase_order_id && !email.matched_po;
}

export function emailHasDateChange(email: Pick<InboundOrderEmail, 'expected_on' | 'matched_po'>): boolean {
  if (!email.expected_on || !email.matched_po) return false;
  return email.matched_po.expected_on !== email.expected_on;
}

export function emailHasConfChange(email: Pick<InboundOrderEmail, 'confirmation_number' | 'matched_po'>): boolean {
  if (!email.confirmation_number || !email.matched_po) return false;
  const current = (email.matched_po.vendor_confirmation ?? '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const next = email.confirmation_number.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  return Boolean(next) && current !== next;
}

export function emailMissingCatalogCount(email: Pick<InboundOrderEmail, 'items'>): number {
  return (email.items ?? []).filter((item) => !item.in_catalog).length;
}

export function emailPoMismatchCount(email: Pick<InboundOrderEmail, 'po_mismatch_count' | 'items' | 'missing_po_lines' | 'matched_po'>): number {
  if (!email.matched_po) return 0;
  if (typeof email.po_mismatch_count === 'number') return email.po_mismatch_count;
  const itemDiffs = (email.items ?? []).filter((i) => i.po_match && i.po_match !== 'matched').length;
  return itemDiffs + (email.missing_po_lines?.length ?? 0);
}

/** Exact status badge label & CSS class matching what differs on the email. */
export function emailBadgeInfo(email: InboundOrderEmail): { label: string; cls: string } {
  if (email.status === 'matched') return { label: 'Verified', cls: 'badge-approved' };
  if (email.status === 'ignored') {
    return email.reviewed_by ? { label: 'Ignored', cls: 'badge-muted' } : { label: 'Other mail', cls: 'badge-muted' };
  }
  if (emailNeedsPo(email)) return { label: 'Not in system yet', cls: 'badge-alert' };
  if (emailMadePo(email) && emailMissingCatalogCount(email) > 0) return { label: 'New items to add', cls: 'badge-pending' };
  if (emailPoMismatchCount(email) > 0) return { label: 'Items differ', cls: 'badge-alert' };
  if (emailHasDateChange(email)) return { label: 'New delivery date', cls: 'badge-pending' };
  if (emailHasConfChange(email)) return { label: 'New confirmation #', cls: 'badge-pending' };
  return { label: 'Ready to confirm', cls: 'badge-info' };
}

export function orderEmailStats(emails: InboundOrderEmail[]): OrderEmailSummary {
  const needsReview = emails.filter((e) => e.status === 'needs_review');
  const missingPo = needsReview.filter((e) => emailNeedsPo(e));
  const dateUpdates = needsReview.filter((e) => emailHasDateChange(e));
  const missingItems = needsReview.filter((e) => emailMissingCatalogCount(e) > 0);
  const newItemsToAdd = needsReview.filter((e) => emailMadePo(e) && emailMissingCatalogCount(e) > 0);
  const itemMismatches = needsReview.filter((e) => !newItemsToAdd.includes(e) && emailPoMismatchCount(e) > 0);
  return {
    total: emails.length,
    needs_review: needsReview.length,
    missing_po: missingPo.length,
    date_updates: dateUpdates.length,
    missing_items: missingItems.length,
    item_mismatches: itemMismatches.length,
    new_items_to_add: newItemsToAdd.length,
    matched: emails.filter((e) => e.status === 'matched').length,
    ignored: emails.filter((e) => e.status === 'ignored' && Boolean(e.reviewed_by)).length,
    other_mail: emails.filter((e) => e.status === 'ignored' && !e.reviewed_by).length,
  };
}

export function orderEmailAttentionCount(summary: OrderEmailSummary | null): number {
  if (!summary) return 0;
  return summary.needs_review > 0 ? 1 : 0;
}
