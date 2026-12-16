export const CART_ID_COOKIE = 'sr_cart_id';
export const BUY_NOW_CART_COOKIE = 'sr_buy_now_cart_id';
export const CART_COUNT_COOKIE = 'sr_cart_n';
export const CUSTOMER_SESSION_COOKIE = 'sr_customer_session';

export const CART_COOKIE_MAX_AGE = 10 * 24 * 60 * 60;
export const BUY_NOW_COOKIE_MAX_AGE = 30 * 60;
export const SESSION_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

export function parseCookies(header: string | null): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(/;\s*/)) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const raw = part.slice(eq + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(raw);
    } catch {
      out[k] = raw;
    }
  }
  return out;
}

export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  if (!origin || !host) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function setHttpOnlyCookie(name: string, value: string, maxAge: number): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

export function clearHttpOnlyCookie(name: string): string {
  return `${name}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

export function setCartIdCookie(id: string): string {
  return setHttpOnlyCookie(CART_ID_COOKIE, id, CART_COOKIE_MAX_AGE);
}

export function setBuyNowCartCookie(id: string): string {
  return setHttpOnlyCookie(BUY_NOW_CART_COOKIE, id, BUY_NOW_COOKIE_MAX_AGE);
}

export function clearBuyNowCartCookie(): string {
  return clearHttpOnlyCookie(BUY_NOW_CART_COOKIE);
}

export function setCountCookie(count: number): string {
  return `${CART_COUNT_COOKIE}=${count}; Path=/; Max-Age=${CART_COOKIE_MAX_AGE}; Secure; SameSite=Lax`;
}

export function clearCountCookie(): string {
  return `${CART_COUNT_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Lax`;
}

export function clearCartCookies(): string[] {
  return [clearHttpOnlyCookie(CART_ID_COOKIE), clearCountCookie()];
}

export function jsonReply(status: number, data: unknown, setCookies: string[] = []): Response {
  const headers = new Headers({
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  });
  for (const c of setCookies) headers.append('Set-Cookie', c);
  return new Response(JSON.stringify(data), { status, headers });
}
