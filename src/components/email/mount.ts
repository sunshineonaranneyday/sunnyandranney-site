import { h, hydrate } from 'preact';
import { usePhotoOrigin } from '@/lib/sunny-side/email.mjs';
import EmailApp from './EmailApp';
import type { AppProps } from './model';

/**
 * Takes over the page the server already drew. Not an Astro island: islands start from an
 * inline script, which the admin's CSP refuses. Toasts flow through `@/lib/admin/toast-event`
 * to the listener registered by `AdminBase`.
 */
export function mountEmail(): void {
  const root = document.getElementById('email-root');
  const data = document.getElementById('email-data');
  if (!root || !data?.textContent) return;
  const props = JSON.parse(data.textContent) as AppProps;
  // On a developer's machine the uploads are in the local bucket, not on the live site: the
  // preview shows them from here, as they are
  if (props.local) usePhotoOrigin(location.origin, { direct: true });
  hydrate(h(EmailApp, props), root);
}
