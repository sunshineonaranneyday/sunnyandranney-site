/**
 * SSR-safe event dispatchers for Preact islands rendered on the server.
 * Components call these from browser event handlers; `src/lib/admin/shell.ts`
 * (loaded once by AdminBase) listens for them and renders toasts or refreshes live sidebar marks.
 */

export const ADMIN_TOAST_EVENT = 'admin:toast';
export const ADMIN_NAV_MARKS_REFRESH_EVENT = 'admin:nav-marks-refresh';

export interface AdminToastDetail {
  message: string;
  tone?: 'ok' | 'error';
}

export function toast(message: string, tone?: 'ok' | 'error'): void {
  document.dispatchEvent(new CustomEvent<AdminToastDetail>(ADMIN_TOAST_EVENT, { detail: { message, tone } }));
}

export function refreshNavMarks(): void {
  document.dispatchEvent(new CustomEvent(ADMIN_NAV_MARKS_REFRESH_EVENT));
}
