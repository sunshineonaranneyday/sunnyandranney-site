import { h, hydrate } from 'preact';
import { toast } from '@/lib/admin/shell';
import StoreHoursApp, { type AppProps } from './StoreHoursApp';

/**
 * Hydrates the server-rendered Store Hours editor without inline scripts (CSP-safe).
 * StoreHoursApp renders on the server too, so it asks for toasts with an event instead
 * of importing the browser-only admin shell.
 */
export function mountStoreHours(): void {
  const root = document.getElementById('store-hours-root');
  const data = document.getElementById('store-hours-data');
  if (!root || !data?.textContent) return;
  document.addEventListener('admin:toast', (e) => {
    const { message, tone } = (e as CustomEvent<{ message: string; tone?: 'ok' | 'error' }>).detail;
    toast(message, tone);
  });
  const props = JSON.parse(data.textContent) as AppProps;
  hydrate(h(StoreHoursApp, props), root);
}
