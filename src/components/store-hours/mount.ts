import { h, hydrate } from 'preact';
import StoreHoursApp, { type AppProps } from './StoreHoursApp';

/**
 * Hydrates the server-rendered Store Hours editor without inline scripts (CSP-safe).
 * Toasts flow through `@/lib/admin/toast-event` to the listener registered by `AdminBase`.
 */
export function mountStoreHours(): void {
  const root = document.getElementById('store-hours-root');
  const data = document.getElementById('store-hours-data');
  if (!root || !data?.textContent) return;
  const props = JSON.parse(data.textContent) as AppProps;
  hydrate(h(StoreHoursApp, props), root);
}
