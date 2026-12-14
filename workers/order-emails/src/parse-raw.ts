/**
 * Lightweight RFC 5322 + MIME parser for Cloudflare Email Workers.
 * Pulls From, To, Cc, Reply-To, Subject, Message-ID, Date, and plain text (or stripped HTML)
 * with charset decoding and forwarded-message unwrapping. Zero external dependencies.
 */

export interface ParsedRawEmail {
  message_id: string | null;
  from_email: string;
  from_name: string | null;
  to_emails: string[];
  cc_emails: string[];
  reply_to: string | null;
  subject: string;
  received_at: string;
  text_body: string;
}

function decodeBytes(bytes: Uint8Array, charset?: string): string {
  const cleaned = (charset ?? 'utf-8').trim().replace(/^["']|["']$/g, '').toLowerCase();
  try {
    return new TextDecoder(cleaned || 'utf-8', { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
}

function unfoldHeaders(rawHeaderBlock: string): Map<string, string> {
  const lines = rawHeaderBlock.replace(/\r\n/g, '\n').split('\n');
  const unfolded: string[] = [];
  for (const line of lines) {
    if (/^[ \t]/.test(line) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += ' ' + line.trim();
    } else {
      unfolded.push(line);
    }
  }
  const map = new Map<string, string>();
  for (const line of unfolded) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (!map.has(key)) map.set(key, val);
  }
  return map;
}

function decodeMimeWord(input: string): string {
  return input.replace(/=\?([^?]+)\?([BQ])\?([^?]+)\?=/gi, (_all, charset: string, enc: string, text: string) => {
    try {
      if (enc.toUpperCase() === 'B') {
        const bytes = Uint8Array.from(atob(text.replace(/\s+/g, '')), (c) => c.charCodeAt(0));
        return decodeBytes(bytes, charset);
      }
      const qp = text.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
      const bytes = Uint8Array.from(qp, (c) => c.charCodeAt(0));
      return decodeBytes(bytes, charset);
    } catch {
      return text;
    }
  });
}

function decodeQuotedPrintable(input: string, charset?: string): string {
  const softJoined = input.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < softJoined.length; i++) {
    if (softJoined[i] === '=' && /^[0-9A-F]{2}$/i.test(softJoined.slice(i + 1, i + 3))) {
      bytes.push(parseInt(softJoined.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(softJoined.charCodeAt(i) & 0xff);
    }
  }
  return decodeBytes(new Uint8Array(bytes), charset);
}

function decodeTransfer(body: string, encoding: string | undefined, charset?: string): string {
  const enc = (encoding ?? '').trim().toLowerCase();
  if (enc === 'quoted-printable') return decodeQuotedPrintable(body, charset);
  if (enc === 'base64') {
    try {
      const cleaned = body.replace(/\s+/g, '');
      const bytes = Uint8Array.from(atob(cleaned), (c) => c.charCodeAt(0));
      return decodeBytes(bytes, charset);
    } catch {
      return body;
    }
  }
  if (charset && !/^utf-?8|us-ascii$/i.test(charset.trim())) {
    const bytes = Uint8Array.from(body, (c) => c.charCodeAt(0) & 0xff);
    return decodeBytes(bytes, charset);
  }
  return body;
}

export function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|table)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, '  ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractCharset(contentType: string): string | undefined {
  const m = /charset=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  return (m?.[1] ?? m?.[2])?.trim();
}

function extractBody(headers: Map<string, string>, rawBody: string): { plain: string | null; html: string | null } {
  const contentType = headers.get('content-type') ?? 'text/plain';
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (/^multipart\//i.test(contentType) && boundaryMatch) {
    const boundary = boundaryMatch[1] ?? boundaryMatch[2];
    const parts = rawBody.split(new RegExp(`\\r?\\n?--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?\\r?\\n?`));
    let plain: string | null = null;
    let html: string | null = null;
    for (const part of parts.slice(1)) {
      if (!part.trim() || part.trim() === '--') continue;
      const split = part.search(/\r?\n\r?\n/);
      if (split < 0) continue;
      const partHeaders = unfoldHeaders(part.slice(0, split));
      const disposition = partHeaders.get('content-disposition') ?? '';
      if (/^attachment\b/i.test(disposition)) continue;
      const partBody = part.slice(split).replace(/^\r?\n\r?\n/, '');
      const nested = extractBody(partHeaders, partBody);
      if (nested.plain && !plain) plain = nested.plain;
      if (nested.html && !html) html = nested.html;
    }
    return { plain, html };
  }
  const charset = extractCharset(contentType);
  const decoded = decodeTransfer(rawBody, headers.get('content-transfer-encoding'), charset);
  if (/text\/html/i.test(contentType)) return { plain: null, html: decoded };
  if (/text\/plain/i.test(contentType) || !contentType.includes('/')) return { plain: decoded, html: null };
  return { plain: null, html: null };
}

function parseAddress(raw: string, fallback = ''): { email: string; name: string | null } {
  const decoded = decodeMimeWord(raw).trim();
  const angle = /^(.*)<([^<>@\s]+@[^<>@\s]+)>/.exec(decoded);
  if (angle) {
    const name = angle[1].trim().replace(/^["']|["']$/g, '').trim() || null;
    return { email: angle[2].trim().toLowerCase(), name };
  }
  const bare = /([^\s<>,"']+@[^\s<>,"']+)/.exec(decoded);
  return { email: (bare?.[1] ?? fallback).trim().toLowerCase(), name: null };
}

function parseAddressList(raw: string | undefined): string[] {
  if (!raw) return [];
  const decoded = decodeMimeWord(raw);
  const found: string[] = [];
  for (const m of decoded.matchAll(/([^\s<>,"';()]+@[^\s<>,"';()]+)/g)) {
    const email = m[1].trim().toLowerCase();
    if (email && !found.includes(email)) found.push(email);
  }
  return found;
}

/** Unwraps Gmail/Outlook forwarded header blocks so original vendor sender, date, and subject are preserved. */
function unwrapForwarded(
  subject: string,
  textBody: string
): {
  from?: { email: string; name: string | null };
  to?: string[];
  subject?: string;
  date?: string;
  messageId?: string;
  body: string;
} | null {
  const isFwdSubject = /^(?:fwd|fw)\s*:/i.test(subject.trim());
  const fwdMarker =
    /(?:^|\n)[ \t]*-{2,}\s*forwarded message\s*-{2,}[ \t]*\n([\s\S]{10,800}?)(?:\n\s*\n|$)/i.exec(textBody) ??
    /(?:^|\n)[ \t]*(?:begin forwarded message:)[ \t]*\n([\s\S]{10,800}?)(?:\n\s*\n|$)/i.exec(textBody) ??
    (isFwdSubject ? /(?:^|\n)(From:\s*[^\n]+\n(?:Sent|Date):[^\n]+[\s\S]{0,400}?)(?:\n\s*\n|$)/i.exec(textBody) : null);

  if (!fwdMarker) return null;

  const block = fwdMarker[1];
  const headers = new Map<string, string>();
  for (const line of block.split('\n')) {
    const cleanLine = line.replace(/^>+\s*/, '').trim();
    const m = /^(from|date|sent|subject|to|message-id)\s*:\s*(.+)$/i.exec(cleanLine);
    if (m) headers.set(m[1].toLowerCase(), m[2].trim());
  }

  const rawFrom = headers.get('from');
  if (!rawFrom || !/@/.test(rawFrom)) return null;

  const from = parseAddress(rawFrom);
  const origSubject = headers.get('subject') ?? subject.replace(/^(?:fwd|fw)\s*:\s*/i, '').trim();
  const rawDate = headers.get('date') ?? headers.get('sent');
  const parsedDate = rawDate ? new Date(rawDate) : null;
  const date = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : undefined;
  const messageId = headers.get('message-id')?.replace(/^<|>$/g, '').trim() || undefined;
  const to = parseAddressList(headers.get('to'));
  const afterIdx = (fwdMarker.index ?? 0) + fwdMarker[0].length;
  const innerBody = textBody.slice(afterIdx).trim();

  return {
    from,
    to,
    subject: origSubject || undefined,
    date,
    messageId,
    body: innerBody || textBody,
  };
}

export function parseRawEmail(raw: string, envelopeFrom = ''): ParsedRawEmail {
  const split = raw.search(/\r?\n\r?\n/);
  const headerBlock = split >= 0 ? raw.slice(0, split) : raw;
  const bodyBlock = split >= 0 ? raw.slice(split).replace(/^\r?\n\r?\n/, '') : '';
  const headers = unfoldHeaders(headerBlock);

  let from = parseAddress(headers.get('from') ?? '', envelopeFrom);
  let subject = decodeMimeWord(headers.get('subject') ?? '(No subject)').trim() || '(No subject)';
  let messageId = (headers.get('message-id') ?? '').trim().replace(/^<|>$/g, '') || null;
  const parsedDate = headers.get('date') ? new Date(headers.get('date')!) : null;
  let receivedAt = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : new Date().toISOString();
  let toEmails = parseAddressList(headers.get('to'));
  const ccEmails = parseAddressList(headers.get('cc'));
  const replyToHeader = headers.get('reply-to');
  const replyTo = replyToHeader ? parseAddress(replyToHeader).email || null : null;

  const extracted = extractBody(headers, bodyBlock);
  let textBody = (extracted.plain?.trim() || (extracted.html ? stripHtml(extracted.html) : '')).slice(0, 32_000);

  // If forwarded by staff, unwrap the original vendor sender, subject, date, and body.
  const unwrapped = unwrapForwarded(subject, textBody);
  if (unwrapped?.from?.email) {
    from = unwrapped.from;
    if (unwrapped.subject) subject = unwrapped.subject;
    if (unwrapped.date) receivedAt = unwrapped.date;
    if (unwrapped.messageId) messageId = unwrapped.messageId;
    if (unwrapped.to?.length) toEmails = [...new Set([...unwrapped.to, ...toEmails])];
    textBody = unwrapped.body.slice(0, 32_000);
  }

  return {
    message_id: messageId,
    from_email: from.email,
    from_name: from.name,
    to_emails: toEmails,
    cc_emails: ccEmails,
    reply_to: replyTo,
    subject,
    received_at: receivedAt,
    text_body: textBody,
  };
}
