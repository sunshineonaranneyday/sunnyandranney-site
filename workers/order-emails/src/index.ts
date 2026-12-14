import { parseRawEmail } from './parse-raw';

interface Env {
  MEDUSA_BACKEND_URL: string;
  MEDUSA_ADMIN_KEY: string;
  FORWARD_TO_EMAIL?: string;
}

interface EmailMessage {
  readonly from: string;
  readonly to: string;
  readonly raw: ReadableStream<Uint8Array>;
  forward(rcptTo: string): Promise<void>;
}

/**
 * Cloudflare Email Worker for inbound vendor and Faire order/confirmation/shipping emails.
 * Receives emails forwarded or CC'd to orders@sunnyandranney.com, parses headers and body,
 * and posts them to Medusa's /admin/purchasing/order-emails/ingest endpoint.
 */
export default {
  async email(message: EmailMessage, env: Env): Promise<void> {
    const rawText = await new Response(message.raw).text();
    const parsed = parseRawEmail(rawText, message.from);

    if (env.MEDUSA_BACKEND_URL && env.MEDUSA_ADMIN_KEY) {
      const url = `${env.MEDUSA_BACKEND_URL.replace(/\/+$/, '')}/admin/purchasing/order-emails/ingest`;
      const res = await fetch(url, {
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
        throw new Error(`Order email ingest failed (${res.status}): ${errText.slice(0, 200)}`);
      }
    }

    if (env.FORWARD_TO_EMAIL) {
      await message.forward(env.FORWARD_TO_EMAIL);
    }
  },
};
