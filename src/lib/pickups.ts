/** Shared by Customer Pickups and Admin Today: shapes, status helpers, and stats. */

export interface PickupNoticeRow {
  kind: 'confirm' | 'ready' | 'reminder' | 'staff_ready';
  channel: 'email' | 'text' | 'call';
  status: 'sending' | 'sent' | 'failed' | 'skipped';
  address?: string | null;
  reason: string | null;
  sent_at: string | null;
}

export interface PickupLineItem {
  id: string;
  title: string;
  quantity: number;
  picked: number;
  handed_over: number;
  unit_tracked: boolean;
}

export interface AdminPickup {
  id: string;
  number: number;
  receipt_number: string;
  status: 'open' | 'handed_over' | 'cancelled';
  method: 'pickup' | 'partner';
  due_on: string | null;
  due_window: string | null;
  text_ok: boolean;
  location_id: string;
  location_name: string;
  collect_location_id: string;
  collect_location_name: string;
  ready: boolean;
  ready_at?: string | null;
  waiting_transfer: boolean;
  notes: string | null;
  created_at: string;
  customer: {
    id: string;
    name: string | null;
    email: string | null;
    phone: string | null;
  } | null;
  lines: PickupLineItem[];
  notices: PickupNoticeRow[];
}

export interface DamagedSpecialOrder {
  case_id: string;
  reference: string;
  created_at: string;
  title: string;
  damaged: number;
  receipt_number: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  purchase_order_id: string | null;
  purchase_order_number: string | null;
}

export interface PickupSummary {
  total: number;
  ready: number;
  needs_call: number;
  waiting_transfer: number;
  damaged: number;
}

export interface PickupNoticeSummary {
  tone: 'good' | 'warn' | 'muted';
  label: string;
  needsCall: boolean;
  textSent: boolean;
  emailSent: boolean;
  calledSent: boolean;
  staffAlerted: boolean;
  staffAlertFailed: boolean;
}

export function pickupNoticeSummary(pickup: Pick<AdminPickup, 'ready' | 'waiting_transfer' | 'text_ok' | 'notices'>): PickupNoticeSummary {
  const readyNotices = pickup.notices.filter((n) => n.kind === 'ready');
  const textNotice = readyNotices.find((n) => n.channel === 'text');
  const emailNotice = readyNotices.find((n) => n.channel === 'email');
  const callNotice = readyNotices.find((n) => n.channel === 'call');
  const staffNotice = pickup.notices.find((n) => n.kind === 'staff_ready');

  const textSent = textNotice?.status === 'sent';
  const emailSent = emailNotice?.status === 'sent';
  const calledSent = callNotice?.status === 'sent';
  const staffAlerted = staffNotice?.status === 'sent';
  const staffAlertFailed = staffNotice?.status === 'failed' || staffNotice?.status === 'skipped';

  if (pickup.waiting_transfer) {
    return { tone: 'muted', label: 'Waiting for store truck', needsCall: false, textSent, emailSent, calledSent, staffAlerted, staffAlertFailed };
  }
  if (!pickup.ready) {
    return { tone: 'muted', label: 'Being staged', needsCall: false, textSent, emailSent, calledSent, staffAlerted, staffAlertFailed };
  }
  if (calledSent) {
    return { tone: 'good', label: 'Called', needsCall: false, textSent, emailSent, calledSent, staffAlerted, staffAlertFailed };
  }
  if (textSent && emailSent) {
    return { tone: 'good', label: 'Texted and emailed', needsCall: false, textSent, emailSent, calledSent, staffAlerted, staffAlertFailed };
  }
  if (textSent) {
    return { tone: 'good', label: 'Texted', needsCall: false, textSent, emailSent, calledSent, staffAlerted, staffAlertFailed };
  }
  if (emailSent) {
    if (pickup.text_ok && (textNotice?.status === 'failed' || textNotice?.status === 'skipped')) {
      return { tone: 'warn', label: 'Emailed, text failed', needsCall: false, textSent, emailSent, calledSent, staffAlerted, staffAlertFailed };
    }
    const textPending = pickup.text_ok && (!textNotice || textNotice.status === 'sending');
    return {
      tone: 'good',
      label: textPending ? 'Emailed (text pending)' : 'Emailed',
      needsCall: false,
      textSent,
      emailSent,
      calledSent,
      staffAlerted,
      staffAlertFailed,
    };
  }
  const failedOrSkipped = readyNotices.some((n) => n.status === 'failed' || n.status === 'skipped');
  return {
    tone: 'warn',
    label: failedOrSkipped ? 'Needs call' : 'Notice queued',
    needsCall: failedOrSkipped,
    textSent,
    emailSent,
    calledSent,
    staffAlerted,
    staffAlertFailed,
  };
}

export function pickupStats(pickups: AdminPickup[], damaged: DamagedSpecialOrder[]) {
  const open = pickups.filter((p) => p.status === 'open');
  const ready = open.filter((p) => p.ready);
  const waitingTransfer = open.filter((p) => p.waiting_transfer);
  const needsCall = ready.filter((p) => pickupNoticeSummary(p).needsCall);
  const notified = ready.filter((p) => {
    const s = pickupNoticeSummary(p);
    return s.textSent || s.emailSent || s.calledSent;
  });
  return {
    total: open.length,
    ready: ready.length,
    notified: notified.length,
    needsCall: needsCall.length,
    waitingTransfer: waitingTransfer.length,
    damaged: damaged.length,
  };
}

/**
 * How many actionable Today cards pickups contribute: damaged special orders and
 * ready pickups needing a phone call. Informational ready pickups (already notified)
 * do not keep Today from saying "All caught up".
 */
export function pickupAttentionCount(summary: PickupSummary | null): number {
  if (!summary) return 0;
  return (summary.damaged > 0 ? 1 : 0) + (summary.needs_call > 0 ? 1 : 0);
}

export function pickupItemsText(lines: Pick<PickupLineItem, 'title' | 'quantity'>[]): string {
  if (!lines.length) return 'Order items';
  const [first, ...rest] = lines;
  const firstLabel = first.quantity > 1 ? `${first.title} (×${first.quantity})` : first.title;
  return rest.length ? `${firstLabel} + ${rest.length} more` : firstLabel;
}
