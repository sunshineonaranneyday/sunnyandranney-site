/** Shared shapes and display helpers for Admin Operations: cases, stuck sales, bounced checks, customers & tax certificates, and open-to-buy. */

export interface LedgerCaseRow {
  id: string;
  type: string;
  status: 'open' | 'resolved';
  reference: string;
  amount_cents: number;
  detail: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface StuckSaleRow {
  id: string;
  kind: string;
  client_event_id: string;
  device_id: string;
  status: 'dead' | 'pending' | 'done';
  cursor: string;
  attempts: number;
  last_error: string | null;
  receipt_number: string | null;
  total_cents: number | null;
  staff_id: string | null;
  occurred_at: string | null;
  created_at: string;
}

export interface CheckTenderRow {
  tender_id: string;
  sale_id: string;
  receipt_number: string;
  customer_id: string | null;
  customer_name: string | null;
  staff_id: string;
  occurred_at: string;
  amount_cents: number;
  processor_ref: string | null;
  bounced: boolean;
  case_id: string | null;
  case_status: 'open' | 'resolved' | null;
  bank_fee_cents: number;
  bounce_reason: string | null;
  bounced_at: string | null;
  bounced_by: string | null;
}

export const CASE_TYPE_LABELS: Record<string, string> = {
  overdrawn_stored_value: 'Overdrawn gift card or credit',
  unknown_stored_value: 'Unknown gift card',
  money_mismatch: 'Sale total mismatch',
  tender_mismatch: 'Tender or bounced check',
  over_return: 'Returned more than sold',
  oversell: 'Oversold stock',
  missing_cost: 'Missing item cost',
  gift_card_unissued: 'Unissued gift card',
  drawer_variance: 'Cash drawer variance',
  discount_policy: 'Discount over limit',
  approval_lockout: 'Approval PIN lockout',
  customer_duplicate: 'Duplicate customer email',
  tax_exemption: 'Tax exemption review',
  receiving_exception: 'Receiving exception',
  invoice_mismatch: 'Vendor invoice mismatch',
  transfer_discrepancy: 'Transfer discrepancy',
  pickup_exception: 'Pickup exception',
  count_variance: 'Stock count variance',
  vendor_credit_short: 'Short vendor credit',
  card_capture: 'Card capture failed',
  donation_sync: 'Donation handoff failed',
  donation_receipt: 'Donation receipt failed',
  special_order_cancelled: 'Special order cancelled',
  return_policy: 'Return policy exception',
  card_refund: 'Card refund failed',
};

export function caseTypeLabel(type: string): string {
  return CASE_TYPE_LABELS[type] ?? type.replace(/_/g, ' ');
}

export type CertificateStatus = 'active' | 'expiring' | 'expired' | 'revoked';

export interface CustomerSummaryRow {
  id: string;
  name: string;
  first_name: string | null;
  last_name: string | null;
  company_name: string | null;
  email: string | null;
  phone: string | null;
  store_credit_cents: number;
  certificate: {
    id: string;
    kind: string;
    number: string;
    state: string;
    expires_on: string | null;
    status: CertificateStatus;
  } | null;
  certificate_count: number;
}

export interface TaxCertificateDetail {
  id: string;
  client_certificate_id: string;
  kind: 'resale' | 'nonprofit' | 'government' | 'agricultural' | 'other';
  number: string;
  state: string;
  expires_on: string | null;
  captured_by: string;
  captured_at: string;
  revoked_at: string | null;
  photo_url: string | null;
  status: CertificateStatus;
}

export interface AdminCustomerDetail {
  customer: {
    id: string;
    first_name: string | null;
    last_name: string | null;
    company_name: string | null;
    email: string | null;
    phone: string | null;
    email_marketing: string | null;
    tax_exempt: boolean;
    addresses: Array<{
      address_1: string | null;
      address_2: string | null;
      city: string | null;
      province: string | null;
      postal_code: string | null;
    }>;
  };
  notes: Array<{ id: string; staff_id: string; note: string; noted_at: string }>;
  balances: Array<{ id: string; type: string; last4: string | null; balance_cents: number }>;
  purchases: Array<{
    source: string;
    receipt_number: string;
    occurred_at: string;
    total_cents: number;
    refunded_cents: number;
    lines: Array<{ title: string; sku: string | null; quantity: number; net_cents: number }>;
  }>;
  totals: {
    visits: number;
    spent_cents: number;
    purchases_cents: number;
    gifts_cents: number;
    first_at: string | null;
    last_at: string | null;
  };
  certificates: TaxCertificateDetail[];
}

export const CERT_KINDS: Record<string, string> = {
  resale: 'Resale (ST-5)',
  nonprofit: 'Nonprofit',
  government: 'Government',
  agricultural: 'Agricultural',
  other: 'Other exemption',
};

export const CERT_STATUS_BADGE: Record<CertificateStatus, { label: string; badge: string }> = {
  active: { label: 'Active', badge: 'badge badge-approved' },
  expiring: { label: 'Expiring soon', badge: 'badge badge-pending' },
  expired: { label: 'Expired', badge: 'badge badge-rejected' },
  revoked: { label: 'Revoked', badge: 'badge' },
};

export interface OpenToBuyDepartment {
  department: string;
  budget_cents: number;
  received_cents: number;
  received_units: number;
  on_order_cents: number;
  on_order_units: number;
  remaining_cents: number;
}

export interface OpenToBuyReport {
  month: string;
  updated_by: string | null;
  updated_at: string | null;
  departments: OpenToBuyDepartment[];
  totals: {
    budget_cents: number;
    received_cents: number;
    received_units: number;
    on_order_cents: number;
    on_order_units: number;
    remaining_cents: number;
  };
}

export function otbUsedPercent(budgetCents: number, receivedCents: number, onOrderCents: number): number {
  if (budgetCents <= 0) return receivedCents + onOrderCents > 0 ? 100 : 0;
  return Math.min(100, Math.round(((receivedCents + onOrderCents) / budgetCents) * 100));
}
