/**
 * The Books pages' file downloads, in the browser. A download is fetched first, so a refusal
 * or a timeout shows as words beside its button instead of saving as the file.
 */
import { downloadName } from './books';

interface Options {
  /** What the button says while it works, or null to keep its label and only mark it busy. */
  busyLabel: string | null;
  /** Where a link's error shows: next to it, so it's seen where the person pressed. */
  errorFor: (link: HTMLAnchorElement) => HTMLElement | null;
}

export function wireDownloads({ busyLabel, errorFor }: Options) {
  document.querySelectorAll<HTMLAnchorElement>('[data-download]').forEach((link) => {
    link.addEventListener('click', async (event) => {
      event.preventDefault();
      if (link.getAttribute('aria-disabled') === 'true') return;
      const label = link.textContent;
      const error = errorFor(link);
      link.setAttribute('aria-disabled', 'true');
      link.setAttribute('aria-busy', 'true');
      if (busyLabel) link.textContent = busyLabel;
      if (error) error.textContent = '';
      try {
        const res = await fetch(link.href);
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `The file couldn’t be made (${res.status}). Try again in a minute.`);
        }
        const url = URL.createObjectURL(await res.blob());
        const save = document.createElement('a');
        save.href = url;
        save.download = downloadName(res.headers.get('content-disposition'), 'journal');
        document.body.appendChild(save);
        save.click();
        save.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      } catch (err) {
        if (error) error.textContent = err instanceof Error ? err.message : 'The file couldn’t be made.';
      } finally {
        link.removeAttribute('aria-disabled');
        link.removeAttribute('aria-busy');
        link.textContent = label;
      }
    });
  });
}
