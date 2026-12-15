import type { APIRoute } from 'astro';
import {
  CART_CREATE,
  CART_FETCH,
  CART_LINES_ADD,
  CART_LINES_REMOVE,
  CART_LINES_UPDATE,
} from '@/lib/cart/queries';
import type { ShopifyCart, ShopifyUserError } from '@/lib/cart/types';
import {
  isMedusaCatalogEnabled,
  medusaStoreFetch,
  toDrawerCart,
  type MedusaStoreEnv,
  type MedusaWebCart,
} from '@/lib/medusa-store';

// /api/cart — Storefront cart proxy (supports both Shopify until cutover and Medusa after).
export const prerender = false;

const SHOPIFY_API_VERSION = '2025-01';
const MAX_BODY_BYTES = 16 * 1024;
const CART_ID_COOKIE = 'sr_cart_id';
const CART_COUNT_COOKIE = 'sr_cart_n';
const CUSTOMER_SESSION_COOKIE = 'sr_customer_session';
const COOKIE_MAX_AGE = 10 * 24 * 60 * 60;

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
} as const;

type AddLine = { merchandiseId: string; quantity: number };
type UpdateLine = { id: string; quantity: number };

type ProxyOp =
  | { op: 'fetch' }
  | { op: 'create'; lines: AddLine[] }
  | { op: 'add'; lines: AddLine[]; seedIfMissing?: boolean }
  | { op: 'update'; lines: UpdateLine[] }
  | { op: 'remove'; lineIds: string[] }
  | { op: 'buyNow'; merchandiseId: string; quantity: number };

type ProxyResponse = {
  cart: ShopifyCart | null;
  userErrors: ShopifyUserError[];
  ephemeralCheckoutUrl?: string | null;
};

const MAX_LINE_QTY = 20;

const isMedusaVariantId = (id: string) => /^(variant|var)_[A-Za-z0-9_-]+$/.test(id);
const isShopifyVariantId = (id: string) => id.startsWith('gid://shopify/ProductVariant/');
const isMedusaLineId = (id: string) => /^wline_[A-Za-z0-9_-]+$/.test(id);
const isShopifyLineId = (id: string) => id.startsWith('gid://shopify/CartLine/');

export const POST: APIRoute = async ({ request, locals }) => {
  const env = (locals as { runtime?: { env?: Record<string, string | undefined> } }).runtime?.env ?? (process.env as Record<string, string | undefined>);

  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  if (origin && host && new URL(origin).host !== host) {
    return jsonResponse(403, { cart: null, userErrors: [{ field: null, message: 'Cross-origin requests are not allowed.' }] });
  }

  const contentLength = parseInt(request.headers.get('content-length') ?? '0', 10);
  if (contentLength > MAX_BODY_BYTES) {
    return jsonResponse(413, { cart: null, userErrors: [{ field: null, message: 'Request body too large.' }] });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(400, { cart: null, userErrors: [{ field: null, message: 'Invalid JSON body.' }] });
  }

  const useMedusa = isMedusaCatalogEnabled(env as MedusaStoreEnv);
  const parsed = parseRequest(body, useMedusa);
  if ('error' in parsed) {
    return jsonResponse(400, { cart: null, userErrors: [{ field: null, message: parsed.error }] });
  }

  const cookies = parseCookies(request.headers.get('cookie'));
  const cartIdFromCookie = cookies[CART_ID_COOKIE] ?? null;

  if (useMedusa) {
    const customerToken = cookies[CUSTOMER_SESSION_COOKIE] ?? null;
    try {
      const result = await executeMedusa(parsed.op, cartIdFromCookie, customerToken, env as MedusaStoreEnv);
      return jsonResponse(result.status, result.payload, result.setCookies);
    } catch (err) {
      console.error('[api/cart] Medusa handler threw', err);
      return jsonResponse(502, { cart: null, userErrors: [{ field: null, message: 'Could not reach the store server.' }] });
    }
  }

  const domain = env.SHOPIFY_STORE_DOMAIN || env.PUBLIC_SHOPIFY_STORE_DOMAIN;
  const token = env.SHOPIFY_STOREFRONT_TOKEN || env.PUBLIC_SHOPIFY_STOREFRONT_TOKEN;
  if (!domain || !token) {
    console.error('[api/cart] Shopify credentials missing in env');
    return jsonResponse(500, { cart: null, userErrors: [{ field: null, message: 'Cart service is not configured.' }] });
  }

  try {
    const result = await executeShopify(parsed.op, cartIdFromCookie, { domain, token });
    return jsonResponse(result.status, result.payload, result.setCookies);
  } catch (err) {
    console.error('[api/cart] handler threw', err);
    return jsonResponse(500, { cart: null, userErrors: [{ field: null, message: 'Unexpected error.' }] });
  }
};

function parseRequest(body: unknown, useMedusa: boolean): { op: ProxyOp } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Body must be a JSON object.' };
  const op = (body as { op?: unknown }).op;
  if (typeof op !== 'string') return { error: 'Missing "op" field.' };

  const validVariant = (v: unknown): v is string =>
    typeof v === 'string' && (useMedusa ? isMedusaVariantId(v) : isShopifyVariantId(v));
  const validLine = (v: unknown): v is string =>
    typeof v === 'string' && (useMedusa ? isMedusaLineId(v) : isShopifyLineId(v));

  switch (op) {
    case 'fetch':
      return { op: { op: 'fetch' } };
    case 'add':
    case 'create': {
      const lines = (body as { lines?: unknown }).lines;
      if (!Array.isArray(lines) || lines.length === 0 || lines.length > 50) {
        return { error: 'Field "lines" must be a non-empty array (max 50).' };
      }
      const out: AddLine[] = [];
      for (const l of lines) {
        const merchandiseId = (l as { merchandiseId?: unknown })?.merchandiseId;
        const quantity = (l as { quantity?: unknown })?.quantity;
        if (!validVariant(merchandiseId)) return { error: 'Invalid merchandiseId.' };
        if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 1 || quantity > MAX_LINE_QTY) {
          return { error: `Quantity must be 1..${MAX_LINE_QTY}.` };
        }
        out.push({ merchandiseId, quantity: Math.floor(quantity) });
      }
      if (op === 'create') return { op: { op: 'create', lines: out } };
      const seedIfMissing = (body as { seedIfMissing?: unknown }).seedIfMissing === true;
      return { op: { op: 'add', lines: out, seedIfMissing } };
    }
    case 'update': {
      const lines = (body as { lines?: unknown }).lines;
      if (!Array.isArray(lines) || lines.length === 0 || lines.length > 50) {
        return { error: 'Field "lines" must be a non-empty array (max 50).' };
      }
      const out: UpdateLine[] = [];
      for (const l of lines) {
        const id = (l as { id?: unknown })?.id;
        const quantity = (l as { quantity?: unknown })?.quantity;
        if (!validLine(id)) return { error: 'Invalid line id.' };
        if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 1 || quantity > MAX_LINE_QTY) {
          return { error: `Quantity must be 1..${MAX_LINE_QTY}.` };
        }
        out.push({ id, quantity: Math.floor(quantity) });
      }
      return { op: { op: 'update', lines: out } };
    }
    case 'remove': {
      const lineIds = (body as { lineIds?: unknown }).lineIds;
      if (!Array.isArray(lineIds) || lineIds.length === 0 || lineIds.length > 50) {
        return { error: 'Field "lineIds" must be a non-empty array (max 50).' };
      }
      for (const id of lineIds) {
        if (!validLine(id)) return { error: 'Invalid line id.' };
      }
      return { op: { op: 'remove', lineIds: lineIds as string[] } };
    }
    case 'buyNow': {
      const merchandiseId = (body as { merchandiseId?: unknown }).merchandiseId;
      const quantity = (body as { quantity?: unknown }).quantity;
      if (!validVariant(merchandiseId)) return { error: 'Invalid merchandiseId.' };
      if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 1 || quantity > MAX_LINE_QTY) {
        return { error: `Quantity must be 1..${MAX_LINE_QTY}.` };
      }
      return { op: { op: 'buyNow', merchandiseId, quantity: Math.floor(quantity) } };
    }
    default:
      return { error: `Unknown op: ${op}` };
  }
}

type ExecuteResult = { status: number; payload: ProxyResponse; setCookies: string[] };

async function executeMedusa(
  op: ProxyOp,
  existingCartId: string | null,
  customerToken: string | null,
  env: MedusaStoreEnv,
): Promise<ExecuteResult> {
  const validExisting = existingCartId && existingCartId.startsWith('wcart_') ? existingCartId : null;

  if (op.op === 'fetch') {
    if (!validExisting) {
      return { status: 200, payload: { cart: null, userErrors: [] }, setCookies: [clearCountCookie()] };
    }
    const res = await medusaStoreFetch(env, 'checkout/cart', {
      method: 'POST',
      token: customerToken,
      body: { op: 'fetch', cart_id: validExisting },
    });
    const data = (await res.json().catch(() => null)) as { cart?: MedusaWebCart | null; userErrors?: ShopifyUserError[] } | null;
    if (!res.ok || !data?.cart) {
      return { status: 200, payload: { cart: null, userErrors: [] }, setCookies: clearCartCookies() };
    }
    return wrap(200, toDrawerCart(data.cart), data.userErrors ?? [], data.cart.id);
  }

  let body: Record<string, unknown>;
  if (op.op === 'create') {
    body = { op: 'create', lines: op.lines.map((l) => ({ variant_id: l.merchandiseId, quantity: l.quantity })) };
  } else if (op.op === 'add') {
    body = {
      op: 'add',
      cart_id: validExisting,
      seed_if_missing: op.seedIfMissing,
      lines: op.lines.map((l) => ({ variant_id: l.merchandiseId, quantity: l.quantity })),
    };
  } else if (op.op === 'update') {
    if (!validExisting) {
      return { status: 409, payload: { cart: null, userErrors: [{ field: null, message: 'No cart to update.' }] }, setCookies: [] };
    }
    body = { op: 'update', cart_id: validExisting, lines: op.lines };
  } else if (op.op === 'remove') {
    if (!validExisting) {
      return { status: 200, payload: { cart: null, userErrors: [] }, setCookies: clearCartCookies() };
    }
    body = { op: 'remove', cart_id: validExisting, line_ids: op.lineIds };
  } else {
    // buyNow: create a fresh cart with this item and direct straight to /checkout/
    const res = await medusaStoreFetch(env, 'checkout/cart', {
      method: 'POST',
      token: customerToken,
      body: { op: 'create', lines: [{ variant_id: op.merchandiseId, quantity: op.quantity }] },
    });
    const data = (await res.json().catch(() => null)) as { cart?: MedusaWebCart | null; userErrors?: ShopifyUserError[] } | null;
    const cart = data?.cart ?? null;
    return {
      status: res.status,
      payload: {
        cart: toDrawerCart(cart),
        userErrors: data?.userErrors ?? [],
        ephemeralCheckoutUrl: cart ? '/checkout/' : null,
      },
      setCookies: cart ? [setCartIdCookie(cart.id), setCountCookie(cart.total_quantity)] : [],
    };
  }

  const res = await medusaStoreFetch(env, 'checkout/cart', { method: 'POST', token: customerToken, body });
  const data = (await res.json().catch(() => null)) as {
    cart?: MedusaWebCart | null;
    userErrors?: ShopifyUserError[];
    message?: string;
  } | null;
  const userErrors = data?.userErrors ?? (data?.message ? [{ field: null, message: data.message }] : []);
  const drawerCart = toDrawerCart(data?.cart ?? null);
  return wrap(res.status, drawerCart, userErrors, drawerCart?.id ?? null);
}

// ─── Shopify fallback (until flip weekend) ───────────────────────────

type ShopifyCreds = { domain: string; token: string };

async function executeShopify(op: ProxyOp, existingCartId: string | null, creds: ShopifyCreds): Promise<ExecuteResult> {
  switch (op.op) {
    case 'fetch': {
      if (!existingCartId) {
        return { status: 200, payload: { cart: null, userErrors: [] }, setCookies: [clearCountCookie()] };
      }
      const { cart, userErrors, status } = await runQuery(creds, CART_FETCH, { cartId: existingCartId }, 'cart');
      if (status === 404 || (status === 200 && !cart && userErrors.length === 0)) {
        return { status: 200, payload: { cart: null, userErrors: [] }, setCookies: clearCartCookies() };
      }
      return wrap(status, cart, userErrors, existingCartId);
    }
    case 'create': {
      const { cart, userErrors, status } = await runMutation(creds, CART_CREATE, { input: { lines: op.lines } }, 'cartCreate');
      return wrap(status, cart, userErrors, cart?.id ?? null);
    }
    case 'add': {
      if (!existingCartId) {
        if (!op.seedIfMissing) {
          return { status: 409, payload: { cart: null, userErrors: [{ field: null, message: 'No cart exists; pass seedIfMissing.' }] }, setCookies: [] };
        }
        const { cart, userErrors, status } = await runMutation(creds, CART_CREATE, { input: { lines: op.lines } }, 'cartCreate');
        return wrap(status, cart, userErrors, cart?.id ?? null);
      }
      const { cart, userErrors, status } = await runMutation(creds, CART_LINES_ADD, { cartId: existingCartId, lines: op.lines }, 'cartLinesAdd');
      if (cartGoneError(userErrors)) {
        const { cart: created, userErrors: createErrors, status: createStatus } = await runMutation(creds, CART_CREATE, { input: { lines: op.lines } }, 'cartCreate');
        return wrap(createStatus, created, createErrors, created?.id ?? null);
      }
      return wrap(status, cart, userErrors, existingCartId);
    }
    case 'update': {
      if (!existingCartId) {
        return { status: 409, payload: { cart: null, userErrors: [{ field: null, message: 'No cart to update.' }] }, setCookies: [] };
      }
      const { cart, userErrors, status } = await runMutation(creds, CART_LINES_UPDATE, { cartId: existingCartId, lines: op.lines }, 'cartLinesUpdate');
      return wrap(status, cart, userErrors, existingCartId);
    }
    case 'remove': {
      if (!existingCartId) {
        return { status: 200, payload: { cart: null, userErrors: [] }, setCookies: clearCartCookies() };
      }
      const { cart, userErrors, status } = await runMutation(creds, CART_LINES_REMOVE, { cartId: existingCartId, lineIds: op.lineIds }, 'cartLinesRemove');
      return wrap(status, cart, userErrors, existingCartId);
    }
    case 'buyNow': {
      const { cart, userErrors, status } = await runMutation(
        creds,
        CART_CREATE,
        { input: { lines: [{ merchandiseId: op.merchandiseId, quantity: op.quantity }] } },
        'cartCreate',
      );
      return { status, payload: { cart: null, userErrors, ephemeralCheckoutUrl: cart?.checkoutUrl ?? null }, setCookies: [] };
    }
  }
}

function wrap(status: number, cart: ShopifyCart | null, userErrors: ShopifyUserError[], cartId: string | null): ExecuteResult {
  const setCookies: string[] = [];
  if (cart) {
    setCookies.push(setCartIdCookie(cart.id));
    setCookies.push(setCountCookie(cart.totalQuantity ?? 0));
  } else if (cartId === null) {
    setCookies.push(...clearCartCookies());
  }
  return { status, payload: { cart, userErrors }, setCookies };
}

function cartGoneError(userErrors: ShopifyUserError[]): boolean {
  return userErrors.some((e) => /cart .* (not found|does not exist|invalid)/i.test(e.message));
}

async function runMutation(
  creds: ShopifyCreds,
  query: string,
  variables: Record<string, unknown>,
  rootField: 'cartCreate' | 'cartLinesAdd' | 'cartLinesUpdate' | 'cartLinesRemove',
): Promise<{ cart: ShopifyCart | null; userErrors: ShopifyUserError[]; status: number }> {
  const { json, status } = await shopifyFetch(creds, query, variables);
  if (!json || status >= 500) return { cart: null, userErrors: [], status };
  if (json.errors?.length) {
    return { cart: null, userErrors: json.errors.map((e: { message: string }) => ({ field: null, message: e.message })), status: status === 200 ? 502 : status };
  }
  const root = (json.data as { [k: string]: { cart: ShopifyCart | null; userErrors: ShopifyUserError[] } } | undefined)?.[rootField];
  if (!root) return { cart: null, userErrors: [], status: status === 200 ? 502 : status };
  return { cart: root.cart, userErrors: root.userErrors ?? [], status };
}

async function runQuery(
  creds: ShopifyCreds,
  query: string,
  variables: Record<string, unknown>,
  rootField: 'cart',
): Promise<{ cart: ShopifyCart | null; userErrors: ShopifyUserError[]; status: number }> {
  const { json, status } = await shopifyFetch(creds, query, variables);
  if (!json || status >= 500) return { cart: null, userErrors: [], status };
  if (json.errors?.length) {
    return { cart: null, userErrors: json.errors.map((e: { message: string }) => ({ field: null, message: e.message })), status: status === 200 ? 502 : status };
  }
  const cart = (json.data as { cart?: ShopifyCart | null } | undefined)?.[rootField] ?? null;
  return { cart, userErrors: [], status };
}

async function shopifyFetch(
  creds: ShopifyCreds,
  query: string,
  variables: Record<string, unknown>,
): Promise<{ json: { data?: unknown; errors?: { message: string }[] } | null; status: number }> {
  const url = `https://${creds.domain}/api/${SHOPIFY_API_VERSION}/graphql.json`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Shopify-Storefront-Access-Token': creds.token },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 429 || res.status >= 500) {
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          continue;
        }
        return { json: null, status: res.status };
      }
      const json = (await res.json()) as { data?: unknown; errors?: { message: string }[] };
      return { json, status: res.status };
    } catch (err) {
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      console.error('[api/cart] Shopify fetch failed', err);
      return { json: null, status: 502 };
    }
  }
  return { json: null, status: 502 };
}

function parseCookies(header: string | null): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(/;\s*/)) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function setCartIdCookie(id: string): string {
  return `${CART_ID_COOKIE}=${encodeURIComponent(id)}; Path=/; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
}

function setCountCookie(count: number): string {
  return `${CART_COUNT_COOKIE}=${count}; Path=/; Max-Age=${COOKIE_MAX_AGE}; Secure; SameSite=Lax`;
}

function clearCartCookies(): string[] {
  return [
    `${CART_ID_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
    `${CART_COUNT_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Lax`,
  ];
}

function clearCountCookie(): string {
  return `${CART_COUNT_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Lax`;
}

function jsonResponse(status: number, body: ProxyResponse, setCookies: string[] = []): Response {
  const headers = new Headers(JSON_HEADERS);
  for (const c of setCookies) headers.append('Set-Cookie', c);
  return new Response(JSON.stringify(body), { status, headers });
}
