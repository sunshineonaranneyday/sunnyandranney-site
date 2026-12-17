/** Shared shapes, validation, and status helpers for Faire/PDF vendor invoice import. */

export interface MatchedInvoiceLine {
  sku: string | null;
  description: string;
  quantity: number;
  unit_cost_cents: number;
  line_total_cents: number;
  purchase_order_id: string | null;
  purchase_order_number: number | null;
  po_unit_cost_cents: number | null;
  match_status: 'matched' | 'cost_differs' | 'unmatched';
}

export interface RecordedInvoiceItem {
  purchase_order_id: string;
  created: boolean;
  invoice: { number: string; total_cents: number; invoice_date?: string | null };
  cases: unknown[];
}

export interface InvoiceImportResponse {
  error?: string;
  parsed: {
    source: 'faire' | 'pdf';
    invoice_number: string | null;
    invoice_date: string | null;
    due_date: string | null;
    po_numbers: number[];
    vendor_hint: string | null;
    freight_cents: number;
    tax_cents: number;
    discount_cents: number;
    total_cents: number | null;
  };
  purchase_orders: { id: string; number: number; vendor_name: string }[];
  lines: MatchedInvoiceLine[];
  summary: {
    total_lines: number;
    matched_lines: number;
    cost_differs_lines: number;
    unmatched_lines: number;
  };
  recorded_invoices?: RecordedInvoiceItem[];
}

/** Guards against malformed or unexpected backend responses before the page renders them. */
export function validateInvoiceImportResponse(raw: unknown): InvoiceImportResponse | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!r.parsed || typeof r.parsed !== 'object') return null;
  const parsed = r.parsed as Record<string, unknown>;
  if (parsed.source !== 'faire' && parsed.source !== 'pdf') return null;
  if (!r.summary || typeof r.summary !== 'object') return null;
  const summary = r.summary as Record<string, unknown>;
  if (
    typeof summary.total_lines !== 'number' ||
    typeof summary.matched_lines !== 'number' ||
    typeof summary.cost_differs_lines !== 'number' ||
    typeof summary.unmatched_lines !== 'number'
  ) {
    return null;
  }
  if (!Array.isArray(r.lines) || !Array.isArray(r.purchase_orders)) return null;
  return raw as InvoiceImportResponse;
}

export interface RecordedSummary {
  created: RecordedInvoiceItem[];
  alreadyRecorded: RecordedInvoiceItem[];
}

export function splitRecordedInvoices(items: RecordedInvoiceItem[] | undefined): RecordedSummary {
  const list = items ?? [];
  return {
    created: list.filter((i) => i.created),
    alreadyRecorded: list.filter((i) => !i.created),
  };
}

export interface InvoiceImportStatus {
  canCommit: boolean;
  title: string;
  badgeText: string;
  badgeClass: string;
}

/**
 * Computes whether a preview can be committed and the exact human-readable status badge.
 * Checks failure reasons in order so zero lines never masquerades as a missing PO.
 */
export function invoiceImportStatus(
  data: InvoiceImportResponse,
  opts: { committed?: boolean; stale?: boolean } = {},
): InvoiceImportStatus {
  if (opts.committed) {
    const { created, alreadyRecorded } = splitRecordedInvoices(data.recorded_invoices);
    if (created.length === 0 && alreadyRecorded.length > 0) {
      return {
        canCommit: false,
        title: 'Vendor invoice already recorded',
        badgeText: 'Already recorded',
        badgeClass: 'badge badge-approved',
      };
    }
    return {
      canCommit: false,
      title: 'Vendor invoice recorded',
      badgeText: alreadyRecorded.length > 0 ? `${created.length} new · ${alreadyRecorded.length} existing` : 'Recorded',
      badgeClass: 'badge badge-approved',
    };
  }
  if (opts.stale) {
    return {
      canCommit: false,
      title: '2. Matched preview (out of date)',
      badgeText: 'Changed since preview. Preview again.',
      badgeClass: 'badge badge-pending',
    };
  }
  if (data.summary.total_lines === 0) {
    return {
      canCommit: false,
      title: '2. Matched preview',
      badgeText: 'No invoice lines found',
      badgeClass: 'badge badge-warn',
    };
  }
  if (!data.parsed.invoice_number) {
    return {
      canCommit: false,
      title: '2. Matched preview',
      badgeText: 'No invoice # found',
      badgeClass: 'badge badge-pending',
    };
  }
  if (data.purchase_orders.length === 0) {
    return {
      canCommit: false,
      title: '2. Matched preview',
      badgeText: 'No PO matched',
      badgeClass: 'badge badge-pending',
    };
  }
  if (data.summary.unmatched_lines > 0) {
    return {
      canCommit: false,
      title: '2. Matched preview',
      badgeText: `${data.summary.unmatched_lines} unmatched`,
      badgeClass: 'badge badge-warn',
    };
  }
  return {
    canCommit: true,
    title: '2. Matched preview',
    badgeText: 'Ready to record',
    badgeClass: 'badge badge-approved',
  };
}
