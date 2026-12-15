/** Shared types and pure helpers for the Admin Products editor (`/admin/buying/products/*`). */

export type TaxClass = 'standard' | 'food' | 'exempt';

export interface TaxRates {
  standard: number;
  food: number;
  exempt: number;
}

export function taxClassOptions(rates?: TaxRates | null): Array<{ value: TaxClass; label: string }> {
  const pct = (n: number) => `${Number(n.toFixed(2))}%`;
  if (!rates) {
    return [
      { value: 'standard', label: 'Standard' },
      { value: 'food', label: 'Food & beverage' },
      { value: 'exempt', label: 'Tax-exempt' },
    ];
  }
  return [
    { value: 'standard', label: `Standard (${pct(rates.standard)})` },
    { value: 'food', label: `Food & beverage (${pct(rates.food)})` },
    { value: 'exempt', label: `Tax-exempt (${pct(rates.exempt)})` },
  ];
}

export interface AdminProductRow {
  id: string;
  title: string;
  handle: string;
  status: 'published' | 'draft';
  thumbnail: string | null;
  vendor_id: string | null;
  vendor_name: string | null;
  collection_id: string | null;
  collection_title: string | null;
  product_type: string | null;
  website: boolean;
  pos: boolean;
  variant_count: number;
  min_price_cents: number;
  max_price_cents: number;
  unit_cost_cents: number | null;
  tax_class: TaxClass;
  stock_available: number;
  sku: string | null;
  tags: string[];
  updated_at: string | null;
}

export interface AdminProductVariant {
  id?: string;
  title: string;
  sku: string;
  barcode: string;
  price_cents: number;
  compare_at_cents: number | null;
  unit_cost_cents: number | null;
  tax_class: TaxClass;
  open_price: boolean;
  stock_store?: number;
  stock_warehouse?: number;
}

export interface AdminProductDetail {
  id: string;
  title: string;
  handle: string;
  description: string;
  status: 'published' | 'draft';
  thumbnail: string | null;
  images: Array<{ id: string; url: string }>;
  vendor_id: string | null;
  vendor_name: string | null;
  collection_id: string | null;
  collection_title: string | null;
  product_type: string | null;
  category: string | null;
  shopify_handle: string | null;
  website: boolean;
  pos: boolean;
  tags: string[];
  variants: AdminProductVariant[];
  created_at: string | null;
  updated_at: string | null;
}

export interface AdminCatalogMeta {
  vendors: Array<{ id: string; name: string; code: string | null }>;
  collections: Array<{ id: string; title: string; handle: string }>;
  product_types: Array<{ id: string; value: string }>;
  sales_channels: Array<{ id: string; name: string }>;
  tax_rates?: TaxRates;
}

export function slugifyHandle(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

export function dollarsToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/[$,]/g, '');
  if (!cleaned) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, frac = ''] = cleaned.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

export function centsToDollars(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '';
  return (cents / 100).toFixed(2);
}

export function productStatusBadge(status: 'published' | 'draft'): { label: string; cls: string } {
  return status === 'published'
    ? { label: 'Active', cls: 'badge badge-approved' }
    : { label: 'Draft', cls: 'badge badge-pending' };
}

export function formatPriceRange(minCents: number, maxCents: number): string {
  const fmt = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return minCents === maxCents ? fmt(minCents) : `${fmt(minCents)} to ${fmt(maxCents)}`;
}
