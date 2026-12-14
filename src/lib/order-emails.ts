/** Shared by the Order Emails admin page and Admin Today: shapes, status labels, and stats. */

export type OrderEmailKind = 'order_confirmation' | 'shipping_notice' | 'delivery_update' | 'invoice' | 'unknown';
export type OrderEmailReviewStatus = 'needs_review' | 'matched' | 'ignored';

export interface ParsedOrderEmailItem {
  sku: string | null;
  title: string | null;
  quantity: number | null;
  unit_cost_cents: number | null;
  variant_id: string | null;
  in_catalog: boolean;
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
  } | null;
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
  matched: number;
  ignored: number;
}

export const KIND_LABEL: Record<OrderEmailKind, string> = {
  order_confirmation: 'Order confirmation',
  shipping_notice: 'Shipping notice',
  delivery_update: 'Delivery update',
  invoice: 'Invoice',
  unknown: 'Vendor email',
};

export function emailNeedsPo(email: Pick<InboundOrderEmail, 'status' | 'purchase_order_id' | 'matched_po'>): boolean {
  return email.status === 'needs_review' && !email.purchase_order_id && !email.matched_po;
}

export function emailHasDateChange(email: Pick<InboundOrderEmail, 'expected_on' | 'matched_po'>): boolean {
  if (!email.expected_on) return false;
  if (!email.matched_po) return true;
  return email.matched_po.expected_on !== email.expected_on;
}

export function emailMissingCatalogCount(email: Pick<InboundOrderEmail, 'items'>): number {
  return (email.items ?? []).filter((item) => !item.in_catalog).length;
}

export function orderEmailStats(emails: InboundOrderEmail[]): OrderEmailSummary {
  const needsReview = emails.filter((e) => e.status === 'needs_review');
  const missingPo = needsReview.filter((e) => emailNeedsPo(e));
  const dateUpdates = needsReview.filter((e) => Boolean(e.matched_po) && emailHasDateChange(e));
  const missingItems = needsReview.filter((e) => emailMissingCatalogCount(e) > 0);
  return {
    total: emails.length,
    needs_review: needsReview.length,
    missing_po: missingPo.length,
    date_updates: dateUpdates.length,
    missing_items: missingItems.length,
    matched: emails.filter((e) => e.status === 'matched').length,
    ignored: emails.filter((e) => e.status === 'ignored').length,
  };
}

export function orderEmailAttentionCount(summary: OrderEmailSummary | null): number {
  if (!summary) return 0;
  return summary.needs_review > 0 ? 1 : 0;
}
