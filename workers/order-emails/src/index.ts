import { parseRawEmail } from './parse-raw.ts';

export interface Env {
  MEDUSA_BACKEND_URL?: string;
  MEDUSA_ADMIN_KEY?: string;
  FORWARD_TO_EMAIL?: string;
}

export interface EmailMessage {
  readonly from: string;
  readonly to: string;
  readonly raw: ReadableStream<Uint8Array>;
  forward(rcptTo: string): Promise<void>;
  setReject?(reason: string): void;
}

/**
 * Cloudflare Email Worker for inbound vendor and Faire order/confirmation/shipping emails.
 * Always forwards to FORWARD_TO_EMAIL when configured so a Medusa outage or misconfiguration
 * never silently drops a vendor confirmation, and logs loudly on any ingest error.
 */
export async function handleOrderEmail(message: EmailMessage, env: Env, fetchImpl: typeof fetch = fetch): Promise<void> {
  const rawText = await new Response(message.raw).text();
  const parsed = parseRawEmail(rawText, message.from);

  // Forward first so the mailbox always receives the vendor email even if Medusa is down or unconfigured.
  let forwarded = false;
  if (env.FORWARD_TO_EMAIL) {
    try {
      await message.forward(env.FORWARD_TO_EMAIL);
      forwarded = true;
    } catch (err) {
      console.error('Order email forward failed:', { message_id: parsed.message_id, to: env.FORWARD_TO_EMAIL, err });
    }
  }

  if (!env.MEDUSA_BACKEND_URL || !env.MEDUSA_ADMIN_KEY) {
    console.error('Order email worker missing MEDUSA_BACKEND_URL or MEDUSA_ADMIN_KEY', {
      message_id: parsed.message_id,
      from: parsed.from_email,
      forwarded,
    });
    if (!forwarded) {
      message.setReject?.('Order email intake is not configured');
      throw new Error('Order email worker missing MEDUSA_BACKEND_URL or MEDUSA_ADMIN_KEY and no FORWARD_TO_EMAIL set');
    }
    return;
  }

  const url = `${env.MEDUSA_BACKEND_URL.replace(/\/+$/, '')}/admin/purchasing/order-emails/ingest`;
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${btoa(`${env.MEDUSA_ADMIN_KEY}:`)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...parsed,
        envelope_from: message.from,
        envelope_to: message.to,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error('Order email ingest failed:', {
        message_id: parsed.message_id,
        status: res.status,
        body: errText.slice(0, 200),
        forwarded,
      });
      if (!forwarded) {
        throw new Error(`Order email ingest failed (${res.status}): ${errText.slice(0, 200)}`);
      }
    }
  } catch (err) {
    console.error('Order email ingest error:', { message_id: parsed.message_id, forwarded, err });
    if (!forwarded) throw err;
  }
}

export default {
  async email(message: EmailMessage, env: Env): Promise<void> {
    await handleOrderEmail(message, env);
  },
};
