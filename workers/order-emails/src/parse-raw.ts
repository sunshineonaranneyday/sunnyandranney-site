/**
 * Lightweight RFC 5322 + MIME parser for Cloudflare Email Workers.
 * Pulls From, Subject, Message-ID, Date, and plain text (or stripped HTML) with zero external deps.
 */

export interface ParsedRawEmail {
  message_id: string | null;
  from_email: string;
  from_name: string | null;
  subject: string;
  received_at: string;
  text_body: string;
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
  return input.replace(/=\?([^?]+)\?([BQ])\?([^?]+)\?=/gi, (_all, _charset, enc: string, text: string) => {
    try {
      if (enc.toUpperCase() === 'B') {
        const bytes = Uint8Array.from(atob(text.replace(/\s+/g, '')), (c) => c.charCodeAt(0));
        return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      }
      const qp = text.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
      const bytes = Uint8Array.from(qp, (c) => c.charCodeAt(0));
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    } catch {
      return text;
    }
  });
}

function decodeQuotedPrintable(input: string): string {
  const softJoined = input.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < softJoined.length; i++) {
    if (softJoined[i] === '=' && /^[0-9A-F]{2}$/i.test(softJoined.slice(i + 1, i + 3))) {
      bytes.push(parseInt(softJoined.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(softJoined.charCodeAt(i));
    }
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes));
}

function decodeTransfer(body: string, encoding: string | undefined): string {
  const enc = (encoding ?? '').trim().toLowerCase();
  if (enc === 'quoted-printable') return decodeQuotedPrintable(body);
  if (enc === 'base64') {
    try {
      const cleaned = body.replace(/\s+/g, '');
      const bytes = Uint8Array.from(atob(cleaned), (c) => c.charCodeAt(0));
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    } catch {
      return body;
    }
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
      const partBody = part.slice(split).replace(/^\r?\n\r?\n/, '');
      const nested = extractBody(partHeaders, partBody);
      if (nested.plain && !plain) plain = nested.plain;
      if (nested.html && !html) html = nested.html;
    }
    return { plain, html };
  }
  const decoded = decodeTransfer(rawBody, headers.get('content-transfer-encoding'));
  if (/text\/html/i.test(contentType)) return { plain: null, html: decoded };
  if (/text\/plain/i.test(contentType) || !contentType.includes('/')) return { plain: decoded, html: null };
  return { plain: null, html: null };
}

function parseFrom(raw: string, fallback: string): { email: string; name: string | null } {
  const decoded = decodeMimeWord(raw).trim();
  const angle = /^(.*)<([^<>@\s]+@[^<>@\s]+)>/.exec(decoded);
  if (angle) {
    const name = angle[1].trim().replace(/^["']|["']$/g, '').trim() || null;
    return { email: angle[2].trim().toLowerCase(), name };
  }
  const bare = /([^\s<>]+@[^\s<>]+)/.exec(decoded);
  return { email: (bare?.[1] ?? fallback).trim().toLowerCase(), name: null };
}

export function parseRawEmail(raw: string, envelopeFrom = ''): ParsedRawEmail {
  const split = raw.search(/\r?\n\r?\n/);
  const headerBlock = split >= 0 ? raw.slice(0, split) : raw;
  const bodyBlock = split >= 0 ? raw.slice(split).replace(/^\r?\n\r?\n/, '') : '';
  const headers = unfoldHeaders(headerBlock);

  const from = parseFrom(headers.get('from') ?? '', envelopeFrom);
  const subject = decodeMimeWord(headers.get('subject') ?? '(No subject)').trim() || '(No subject)';
  const messageId = (headers.get('message-id') ?? '').trim().replace(/^<|>$/g, '') || null;
  const parsedDate = headers.get('date') ? new Date(headers.get('date')!) : null;
  const receivedAt = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : new Date().toISOString();

  const extracted = extractBody(headers, bodyBlock);
  const textBody = (extracted.plain?.trim() || (extracted.html ? stripHtml(extracted.html) : '')).slice(0, 32_000);

  return {
    message_id: messageId,
    from_email: from.email,
    from_name: from.name,
    subject,
    received_at: receivedAt,
    text_body: textBody,
  };
}
