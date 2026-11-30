/**
 * The store's look for the emails its workers send
 * ===========================================================================
 * The sales tax emails (sales-tax/report.mjs) and the Apple Maps hours emails
 * (apple-hours.mjs) are built from these: cream ground, charcoal type, gold
 * for the one panel that matters, DM Sans where the mail app has it. Tables
 * and inline styles only, so Gmail and Outlook draw them as sent.
 * No Node or browser APIs: the workers and the tests both use it.
 */

/** The store's colors (src/styles/global.css) */
export const C = {
  ground: '#FAF7F2',
  card: '#FFFFFF',
  ink: '#2C2C2C',
  muted: '#625D57',
  line: '#ECE6DC',
  gold: '#FFD400',
  goldWash: '#FFF8D6',
  teal: '#1A6580',
};
export const SANS = "'DM Sans', 'Helvetica Neue', Helvetica, Arial, sans-serif";
const LOGO = 'https://imagedelivery.net/ROYFuPmfN2vPS6mt5sCkZQ/logo-tagline-light-bg/w=320,h=128,fit=scale-down,format=png';

/** The store's address, at the foot of every email */
export const STORE_ADDRESS = 'Sunny & Ranney · 109A Oak Street, Roswell, Georgia';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

/** A small capitals label over a panel or a heading */
export const label = (t, color = C.ink) =>
  `<p style="margin:0 0 10px;font-family:${SANS};font-size:12px;line-height:16px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${color};">${esc(t)}</p>`;

/** One panel of the card. accent: a gold bar down the left, for what the email is about. wash: gold-tinted, for a caution */
export function panel(inner, { accent = false, wash = false } = {}) {
  const bg = wash ? C.goldWash : C.card;
  const edge = accent || wash ? `border-left:4px solid ${C.gold};` : '';
  return `<tr><td style="padding:0 0 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr><td style="background:${bg};border:1px solid ${C.line};${edge}border-radius:10px;padding:18px 20px 12px;">${inner}</td></tr></table></td></tr>`;
}

/** A button mail apps draw as one: the store's gold, charcoal type, 8px corners */
export function button(href, text) {
  return `<tr><td style="padding:4px 0 22px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${C.gold}" style="background:${C.gold};border-radius:8px;">` +
    `<a href="${esc(href)}" style="display:inline-block;padding:15px 26px;font-family:${SANS};font-size:14px;line-height:18px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${C.ink};text-decoration:none;border-radius:8px;">${esc(text)}</a>` +
    `</td></tr></table></td></tr>`;
}

/**
 * The whole email around its panels: logo, kicker, heading and intro, then the body's rows, a footnote and the address.
 * Every argument but body is text and is escaped here; body is rows already built (panel(), button()).
 */
export function shell({ kicker, title, preheader, heading, intro, body, footnote, address = STORE_ADDRESS }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(title)}</title>
</head>
<body style="margin:0;padding:0;background:${C.ground};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.ground};">
<tr><td align="center" style="padding:28px 12px 32px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
<tr><td style="padding:0 4px 22px;"><img src="${LOGO}" width="160" height="64" alt="Sunny &amp; Ranney" style="display:block;border:0;outline:none;width:160px;height:64px;font-family:${SANS};font-size:20px;font-weight:700;color:${C.ink};"></td></tr>
<tr><td style="padding:0 4px 20px;">
${label(kicker, C.teal)}
<h1 style="margin:0 0 10px;font-family:${SANS};font-size:28px;line-height:34px;font-weight:700;color:${C.ink};">${esc(heading)}</h1>
<p style="margin:0;font-family:${SANS};font-size:16px;line-height:24px;color:${C.ink};">${esc(intro)}</p>
</td></tr>
${body}
<tr><td style="padding:4px 4px 0;font-family:${SANS};font-size:13px;line-height:20px;color:${C.muted};">${esc(footnote)}</td></tr>
<tr><td style="padding:20px 4px 0;font-family:${SANS};font-size:12px;line-height:18px;color:${C.muted};">${esc(address)}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
