/**
 * SSR-safe toast dispatcher for Preact islands rendered on the server.
 * Components call `toast(...)` from browser event handlers; `src/lib/admin/shell.ts`
 * (loaded once by AdminBase) listens for `ADMIN_TOAST_EVENT` and renders the toast.
 */

export const ADMIN_TOAST_EVENT = 'admin:toast';

export interface AdminToastDetail {
  message: string;
  tone?: 'ok' | 'error';
}

export function toast(message: string, tone?: 'ok' | 'error'): void {
  document.dispatchEvent(new CustomEvent<AdminToastDetail>(ADMIN_TOAST_EVENT, { detail: { message, tone } }));
}
