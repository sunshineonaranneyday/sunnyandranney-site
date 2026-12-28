/**
 * Behaviour every admin page shares: short confirmations (toasts), refreshing
 * part of a page without a reload, the ⌘K search, and keyboard shortcuts.
 * Loaded once by AdminBase as a bundled module, so the admin's CSP holds.
 */

import { avatarLoadFailed, shouldPendAvatar } from "./avatar-state.mjs";
import { medusaNavMarks, rollupGroupMark } from "./nav-status.mjs";
import { dedupeByHref } from "./pulse";
import { ADMIN_NAV_MARKS_REFRESH_EVENT, ADMIN_TOAST_EVENT, type AdminToastDetail } from "./toast-event";

// ─── Toasts ──────────────────────────────────────────────────

let region: HTMLElement | null = null;

/** A short confirmation at the bottom of the screen. Screen readers hear it too. */
export function toast(message: string, tone: "ok" | "error" = "ok"): void {
  if (!region) {
    region = document.createElement("div");
    region.className = "toasts";
    region.setAttribute("role", "status");
    region.setAttribute("aria-live", "polite");
    document.body.appendChild(region);
  }
  const item = document.createElement("p");
  item.className = `toast toast-${tone}`;
  item.textContent = message;
  region.appendChild(item);
  setTimeout(
    () => item.classList.add("toast-out"),
    tone === "error" ? 6000 : 3200,
  );
  setTimeout(() => item.remove(), tone === "error" ? 6400 : 3600);
}

document.addEventListener(ADMIN_TOAST_EVENT, (event) => {
  const { message, tone } = (event as CustomEvent<AdminToastDetail>).detail;
  toast(message, tone);
});

// ─── Refresh in place ────────────────────────────────────────

/**
 * Re-renders the parts of this page matching `selectors` from the server, so
 * a change shows without a reload, keeping scroll position and focus where it
 * can. Pages bind their buttons with event delegation, so swapped-in markup
 * works at once.
 */
export async function refreshParts(...selectors: string[]): Promise<boolean> {
  try {
    const res = await fetch(location.href, {
      headers: { Accept: "text/html" },
    });
    if (!res.ok) return false;
    const next = new DOMParser().parseFromString(await res.text(), "text/html");
    const focusedId = document.activeElement?.id;
    for (const selector of selectors) {
      const now = document.querySelector(selector);
      const fresh = next.querySelector(selector);
      if (now && fresh) now.replaceWith(document.importNode(fresh, true));
    }
    if (focusedId)
      document.getElementById(focusedId)?.focus({ preventScroll: true });
    observeHorizontalScrollRows();
    watchAvatarImages();
    return true;
  } catch {
    return false;
  }
}

// ─── Navigation progress bar ─────────────────────────────────

let progressBar: HTMLElement | null = null;

function startNavProgress(): void {
  if (!progressBar) {
    progressBar = document.createElement("div");
    progressBar.className = "nav-progress";
    progressBar.setAttribute("aria-hidden", "true");
    document.body.appendChild(progressBar);
  }
  progressBar.classList.remove("active");
  void progressBar.offsetWidth;
  progressBar.classList.add("active");
}

document.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  const link = (event.target as Element | null)?.closest<HTMLAnchorElement>("a[href]");
  if (!link || link.target || link.hasAttribute("download")) return;
  try {
    const url = new URL(link.href, location.href);
    if (url.origin === location.origin && url.pathname !== location.pathname) startNavProgress();
  } catch {
    // Ignore malformed hrefs.
  }
});
addEventListener("pageshow", () => progressBar?.classList.remove("active"));

// ─── Command palette (⌘K) ────────────────────────────────────

interface Command {
  label: string;
  sub?: string;
  hint: string;
  group: "Quick Actions" | "Pages" | "Purchase Orders" | "Vendors" | "Products" | "Customers" | "Team";
  href: string;
  shortcut?: string;
}

const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);
let palette: HTMLDialogElement | null = null;
let people: Command[] | null = null;
let purchaseOrders: Command[] | null = null;
let vendors: Command[] | null = null;
let customerResults: Command[] = [];
let productResults: Command[] = [];
let remoteSearchState: "idle" | "loading" | "error" = "idle";
let searchTimer = 0;
let searchReqGen = 0;

interface GoTarget {
  href: string;
  label: string;
  managerOnly?: boolean;
}

const GO: Record<string, GoTarget> = {
  t: { href: "/admin/", label: "Today" },
  o: { href: "/admin/sales-tax/books/reports/", label: "Reports", managerOnly: true },
  i: { href: "/admin/buying/products/", label: "Products" },
  b: { href: "/admin/buying/", label: "Purchase orders" },
  r: { href: "/admin/receiving/", label: "Deliveries" },
  v: { href: "/admin/vendors/", label: "Vendors" },
  k: { href: "/admin/customers/", label: "Customers" },
  e: { href: "/admin/email/", label: "Weekly email" },
  c: { href: "/admin/schedule/", label: "Schedule" },
  h: { href: "/admin/hours/", label: "Hours" },
  s: { href: "/admin/staff/", label: "Staff" },
  l: { href: "/admin/sales-tax/books/", label: "Books" },
  p: { href: "/admin/payroll/", label: "Payroll" },
  x: { href: "/admin/sales-tax/", label: "Sales tax" },
};

function reachable(go: GoTarget): boolean {
  if (document.querySelector(`.side-link[href="${go.href}"]`)) return true;
  return Boolean(go.managerOnly && document.querySelector("[data-open-palette]"));
}

const SHORTCUT_FOR_HREF: Record<string, string> = Object.fromEntries(
  Object.entries(GO).map(([key, go]) => [go.href, `G ${key.toUpperCase()}`]),
);

const QUICK_ACTIONS: Command[] = [
  { label: "Store reports", sub: "Sales, margin by vendor, discounts, team & donations", hint: "Report", group: "Quick Actions", href: "/admin/sales-tax/books/reports/", shortcut: SHORTCUT_FOR_HREF["/admin/sales-tax/books/reports/"] },
  { label: "What to buy", sub: "Restock suggestions across vendors", hint: "Action", group: "Quick Actions", href: "/admin/buying/to-buy/" },
  { label: "Customer pickups", sub: "Ready pickups & damaged special orders", hint: "Action", group: "Quick Actions", href: "/admin/receiving/pickups/" },
  { label: "Start a transfer", sub: "Move stock between warehouse & store", hint: "Action", group: "Quick Actions", href: "/admin/receiving/transfers/new/" },
  { label: "Add a product", sub: "Create item in Medusa catalog", hint: "Action", group: "Quick Actions", href: "/admin/buying/products/new/" },
  { label: "Daily tie-out", sub: "Check that the day’s sales add up to the penny", hint: "Action", group: "Quick Actions", href: "/admin/sales-tax/books/tie-out/" },
  { label: "Ledger cases & stuck sales", sub: "Resolve exceptions and retry syncs", hint: "Action", group: "Quick Actions", href: "/admin/sales-tax/books/cases/" },
  { label: "Bought at a store", sub: "Record an off-PO store run receipt", hint: "Action", group: "Quick Actions", href: "/admin/receiving/store-buy/" },
];

function pageCommands(): Command[] {
  const seen = new Set<string>();
  const links = [...document.querySelectorAll<HTMLAnchorElement>(".side-link")]
    .filter((link) => !seen.has(link.href) && seen.add(link.href))
    .map((link) => {
      const pathname = new URL(link.href, location.origin).pathname;
      return {
        // The label alone, not the work waiting beside it.
        label: link.querySelector(".side-label")?.textContent?.trim() ?? "",
        hint: "Page",
        group: "Pages" as const,
        href: link.href,
        shortcut: SHORTCUT_FOR_HREF[pathname],
        found: JSON.parse(link.dataset.found ?? "[]") as { href: string; label: string }[],
      };
    });
  // Each page, then the ones opened from a button on it.
  return links.flatMap(({ found, ...page }) => [
    page,
    ...found.map((each) => ({ ...each, hint: "Page", group: "Pages" as const })),
  ]);
}

async function loadPeople(): Promise<Command[]> {
  if (people) return people;
  try {
    const res = await fetch("/api/admin/people/", {
      headers: { Accept: "application/json" },
    });
    const data = res.ok
      ? ((await res.json()) as { people: Array<{ id: string; name: string }> })
      : { people: [] };
    people = data.people.map((p) => ({
      label: p.name,
      hint: "Team",
      group: "Team",
      href: `/admin/staff/${encodeURIComponent(p.id)}/`,
    }));
  } catch {
    people = [];
  }
  return people;
}

async function loadCatalogIndexes(): Promise<void> {
  const tasks: Promise<void>[] = [];
  if (!purchaseOrders) {
    tasks.push(
      fetch("/api/admin/medusa/purchasing/orders/", { headers: { Accept: "application/json" } })
        .then((res) => (res.ok ? (res.json() as Promise<{ purchase_orders?: Array<{ id: string; display_number?: string; vendor_name?: string; status?: string; vendor_confirmation?: string | null }> }>) : { purchase_orders: [] }))
        .then((data) => {
          purchaseOrders = (data.purchase_orders ?? []).slice(0, 80).map((po) => ({
            label: po.display_number || po.id,
            sub: [po.vendor_name, po.vendor_confirmation ? `#${po.vendor_confirmation}` : null].filter(Boolean).join(" · "),
            hint: (po.status ?? "PO").replace(/_/g, " "),
            group: "Purchase Orders" as const,
            href: `/admin/buying/${encodeURIComponent(po.id)}/`,
          }));
        })
        .catch(() => {
          purchaseOrders = [];
        }),
    );
  }
  if (!vendors) {
    tasks.push(
      fetch("/api/admin/medusa/purchasing/vendors/", { headers: { Accept: "application/json" } })
        .then((res) => (res.ok ? (res.json() as Promise<{ vendors?: Array<{ id: string; name: string; code?: string | null; active?: boolean }> }>) : { vendors: [] }))
        .then((data) => {
          vendors = (data.vendors ?? [])
            .filter((v) => v.active !== false)
            .map((v) => ({
              label: v.name,
              sub: v.code ? `Code ${v.code}` : "Vendor",
              hint: "Vendor",
              group: "Vendors" as const,
              href: `/admin/vendors/?q=${encodeURIComponent(v.name)}`,
            }));
        })
        .catch(() => {
          vendors = [];
        }),
    );
  }
  await Promise.all(tasks);
}

function scheduleRemoteSearch(dialog: HTMLDialogElement, rawQuery: string): void {
  clearTimeout(searchTimer);
  const gen = ++searchReqGen;
  customerResults = [];
  productResults = [];
  const q = rawQuery.trim();
  if (q.length < 2) {
    remoteSearchState = "idle";
    return;
  }
  remoteSearchState = "loading";
  render(dialog, rawQuery);
  searchTimer = window.setTimeout(async () => {
    try {
      const [custRes, prodRes] = await Promise.all([
        fetch(`/api/admin/medusa/operations/customers/?q=${encodeURIComponent(q)}&limit=4`, { headers: { Accept: "application/json" } }).catch(() => null),
        fetch(`/api/admin/medusa/catalog/products/?q=${encodeURIComponent(q)}&limit=4`, { headers: { Accept: "application/json" } }).catch(() => null),
      ]);
      if (gen !== searchReqGen || !dialog.open) return;

      const bothFailed = !custRes?.ok && !prodRes?.ok;
      remoteSearchState = bothFailed ? "error" : "idle";

      if (custRes?.ok) {
        const data = (await custRes.json()) as {
          customers?: Array<{ id: string; name?: string; email?: string; phone?: string; company_name?: string; store_credit_cents?: number }>;
        };
        customerResults = (data.customers ?? []).map((c) => {
          const credit = c.store_credit_cents && c.store_credit_cents > 0 ? `$${(c.store_credit_cents / 100).toFixed(2)} credit` : null;
          return {
            label: c.name || c.company_name || c.email || "Customer",
            sub: [c.phone, c.email, credit].filter(Boolean).join(" · "),
            hint: "Customer",
            group: "Customers" as const,
            href: `/admin/customers/${encodeURIComponent(c.id)}/`,
          };
        });
      }

      if (prodRes?.ok) {
        const data = (await prodRes.json()) as {
          products?: Array<{ id: string; title: string; vendor_name?: string | null; status?: string; min_price_cents?: number | null }>;
        };
        productResults = (data.products ?? []).map((p) => {
          const price = typeof p.min_price_cents === "number" && p.min_price_cents > 0 ? `$${(p.min_price_cents / 100).toFixed(2)}` : null;
          return {
            label: p.title,
            sub: [p.vendor_name, price].filter(Boolean).join(" · "),
            hint: p.status === "draft" ? "Draft" : "Product",
            group: "Products" as const,
            href: `/admin/buying/products/${encodeURIComponent(p.id)}/`,
          };
        });
      }

      const input = dialog.querySelector<HTMLInputElement>("input");
      if (dialog.open && input) render(dialog, input.value);
    } catch {
      if (gen === searchReqGen && dialog.open) {
        remoteSearchState = "error";
        const input = dialog.querySelector<HTMLInputElement>("input");
        if (input) render(dialog, input.value);
      }
    }
  }, 200);
}

/** Matches every typed word against the start of a word in the label or subtitle. */
function matches(command: Command, query: string): boolean {
  const haystack = `${command.label} ${command.sub ?? ""}`.toLowerCase();
  const words = haystack.split(/[\s&-]+/);
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((part) => words.some((word) => word.startsWith(part)) || haystack.includes(part));
}

function openPalette(): void {
  if (!palette) palette = buildPalette();
  const input = palette.querySelector<HTMLInputElement>("input")!;
  input.value = "";
  clearTimeout(searchTimer);
  searchReqGen += 1;
  customerResults = [];
  productResults = [];
  remoteSearchState = "idle";
  palette.showModal();
  render(palette, "");
  void Promise.all([loadPeople(), loadCatalogIndexes()]).then(() => palette?.open && render(palette, input.value));
}

function buildPalette(): HTMLDialogElement {
  const dialog = document.createElement("dialog");
  dialog.className = "palette";
  dialog.setAttribute("aria-label", "Command palette");
  dialog.innerHTML = `
    <div class="palette-box">
      <div class="palette-head">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
        <input type="text" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-autocomplete="list"
          placeholder="Search pages, POs, vendors, products, staff, or customers…" autocomplete="off" spellcheck="false" />
        <kbd>Esc</kbd>
      </div>
      <ul id="palette-list" role="listbox"></ul>
      <p class="palette-foot"><kbd>↑</kbd><kbd>↓</kbd> navigate · <kbd>Enter</kbd> open · <kbd>?</kbd> shortcuts</p>
    </div>`;
  document.body.appendChild(dialog);
  const input = dialog.querySelector<HTMLInputElement>("input")!;
  input.addEventListener("input", () => {
    render(dialog, input.value);
    scheduleRemoteSearch(dialog, input.value);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "?" && !input.value.trim()) {
      event.preventDefault();
      dialog.close();
      openHelp();
      return;
    }
    const options = [...dialog.querySelectorAll<HTMLElement>('[role="option"]')];
    const current = options.findIndex((option) => option.getAttribute("aria-selected") === "true");
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (options.length === 0) return;
      const next = (current + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
      select(input, options, next);
    } else if (event.key === "Enter" && options[current]) {
      event.preventDefault();
      startNavProgress();
      location.href = options[current].dataset.href!;
    }
  });
  dialog.addEventListener("click", (event) => {
    const option = (event.target as HTMLElement).closest<HTMLElement>('[role="option"]');
    if (option) {
      startNavProgress();
      location.href = option.dataset.href!;
    } else if (event.target === dialog) {
      dialog.close();
    }
  });
  return dialog;
}

function select(input: HTMLInputElement, options: HTMLElement[], index: number): void {
  options.forEach((option, i) => option.setAttribute("aria-selected", String(i === index)));
  const chosen = options[index];
  if (chosen) {
    input.setAttribute("aria-activedescendant", chosen.id);
    chosen.scrollIntoView({ block: "nearest" });
  }
}

function groupIcon(group: Command["group"]): string {
  switch (group) {
    case "Quick Actions":
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
    case "Purchase Orders":
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/></svg>';
    case "Vendors":
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>';
    case "Products":
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>';
    case "Team":
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
    case "Customers":
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/></svg>';
    default:
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
  }
}

function render(dialog: HTMLDialogElement, query: string): void {
  const list = dialog.querySelector("ul")!;
  const trimmed = query.trim();
  const pages = dedupeByHref(QUICK_ACTIONS, pageCommands());
  const found: Command[] = trimmed
    ? [
        ...QUICK_ACTIONS.filter((c) => matches(c, trimmed)).slice(0, 3),
        ...pages.filter((c) => matches(c, trimmed)).slice(0, 4),
        ...(purchaseOrders ?? []).filter((c) => matches(c, trimmed)).slice(0, 3),
        ...(vendors ?? []).filter((c) => matches(c, trimmed)).slice(0, 3),
        ...productResults.slice(0, 3),
        ...customerResults.slice(0, 3),
        ...(people ?? []).filter((c) => matches(c, trimmed)).slice(0, 3),
      ]
    : [...QUICK_ACTIONS.slice(0, 5), ...pages];

  list.textContent = "";
  let optionIndex = 0;
  let lastGroup = "";
  for (const command of found) {
    if (command.group !== lastGroup) {
      lastGroup = command.group;
      const heading = document.createElement("li");
      heading.className = "palette-group";
      heading.setAttribute("role", "presentation");
      heading.textContent = command.group;
      list.appendChild(heading);
    }
    const li = document.createElement("li");
    li.id = `palette-${optionIndex++}`;
    li.setAttribute("role", "option");
    li.dataset.href = command.href;

    const main = document.createElement("span");
    main.className = "palette-item-main";
    main.innerHTML = groupIcon(command.group);
    const label = document.createElement("span");
    label.textContent = command.label;
    main.appendChild(label);
    if (command.sub) {
      const sub = document.createElement("span");
      sub.className = "palette-item-sub";
      sub.textContent = `· ${command.sub}`;
      main.appendChild(sub);
    }

    const right = document.createElement("span");
    right.className = "palette-right";
    if (command.shortcut) {
      for (const key of command.shortcut.split(" ")) {
        const kbd = document.createElement("kbd");
        kbd.textContent = key;
        right.appendChild(kbd);
      }
    } else {
      const hint = document.createElement("span");
      hint.className = "palette-hint";
      hint.textContent = command.hint;
      right.appendChild(hint);
    }

    li.appendChild(main);
    li.appendChild(right);
    list.appendChild(li);
  }
  if (found.length === 0) {
    const empty = document.createElement("li");
    empty.className = "palette-empty";
    empty.textContent =
      remoteSearchState === "loading"
        ? "Searching customers and products…"
        : remoteSearchState === "error"
          ? "Nothing matches locally. Couldn’t search customers and products."
          : "Nothing matches.";
    list.appendChild(empty);
  }
  select(dialog.querySelector("input")!, [...list.querySelectorAll<HTMLElement>('[role="option"]')], 0);
}

// ─── Keyboard shortcuts ──────────────────────────────────────

let help: HTMLDialogElement | null = null;

function openHelp(): void {
  if (!help) {
    help = document.createElement("dialog");
    help.className = "shortcuts";
    help.setAttribute("aria-labelledby", "shortcuts-title");
    const available = Object.entries(GO).filter(([, go]) => reachable(go));
    help.innerHTML = `
      <h2 id="shortcuts-title">Keyboard shortcuts</h2>
      <dl>
        <dt><kbd>${isMac ? "⌘" : "Ctrl"}</kbd><kbd>K</kbd></dt><dd>Find a page, action, PO, product, person or customer</dd>
        <dt><kbd>${isMac ? "⌘" : "Ctrl"}</kbd><kbd>\\</kbd></dt><dd>Collapse or expand navigation rail</dd>
        ${available.map(([key, go]) => `<dt><kbd>G</kbd><kbd>${key.toUpperCase()}</kbd></dt><dd>${go.label}</dd>`).join("")}
        <dt><kbd>?</kbd></dt><dd>This list</dd>
      </dl>
      <form method="dialog"><button class="btn">Close</button></form>`;
    document.body.appendChild(help);
  }
  help.showModal();
}

function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(
    el?.closest('input, textarea, select, [contenteditable="true"]'),
  );
}

let pendingG = 0;
if (!isMac)
  document
    .querySelectorAll(".search-kbd")
    .forEach((kbd) => (kbd.textContent = "Ctrl K"));
if (document.querySelector(".side-link")) {
  document.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      // Search is for managers: the button is only drawn for them.
      if (!document.querySelector("[data-open-palette]")) return;
      event.preventDefault();
      if (palette?.open) palette.close();
      else openPalette();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === "\\") {
      if (matchMedia("(min-width: 1024px) and (pointer: fine)").matches && document.querySelector("[data-toggle-rail]")) {
        event.preventDefault();
        toggleRail();
      }
      return;
    }
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      typing(event.target) ||
      document.querySelector("dialog[open]")
    )
      return;
    if (event.key === "?") {
      event.preventDefault();
      openHelp();
    } else if (event.key === "g") {
      pendingG = Date.now();
    } else if (Date.now() - pendingG < 1200 && GO[event.key]) {
      const go = GO[event.key];
      if (reachable(go)) {
        startNavProgress();
        location.href = go.href;
      }
      pendingG = 0;
    }
  });
  document
    .querySelector("[data-open-palette]")
    ?.addEventListener("click", openPalette);
}

// ─── Navigation, collapsible rail, tooltips & live ops marks ─

function syncCollapsedTitles(collapsed: boolean): void {
  for (const el of document.querySelectorAll<HTMLElement>(".who-out, .brand")) {
    if (collapsed) {
      if (el.title) {
        el.dataset.nativeTitle = el.title;
        el.removeAttribute("title");
      }
    } else if (el.dataset.nativeTitle) {
      el.title = el.dataset.nativeTitle;
    }
  }
}

function setRailCollapsed(collapsed: boolean): void {
  document.documentElement.classList.toggle("rail-collapsed", collapsed);
  const btn = document.querySelector<HTMLButtonElement>("[data-toggle-rail]");
  if (btn) {
    btn.setAttribute("aria-pressed", String(collapsed));
    btn.setAttribute("aria-label", collapsed ? "Expand navigation rail" : "Collapse navigation rail");
    btn.title = collapsed ? `Expand sidebar (${isMac ? "⌘\\" : "Ctrl+\\"})` : `Collapse sidebar (${isMac ? "⌘\\" : "Ctrl+\\"})`;
  }
  syncCollapsedTitles(collapsed);
  hideRailTip();
  document.cookie = `sr_rail=${collapsed ? "1" : "0"}; path=/admin; max-age=31536000; SameSite=Lax`;
}

function toggleRail(): void {
  setRailCollapsed(!document.documentElement.classList.contains("rail-collapsed"));
}

const railToggle = document.querySelector<HTMLButtonElement>("[data-toggle-rail]");
if (railToggle) {
  const collapsed = document.documentElement.classList.contains("rail-collapsed");
  if (!isMac) {
    railToggle.title = collapsed ? "Expand sidebar (Ctrl+\\)" : "Collapse sidebar (Ctrl+\\)";
  }
  syncCollapsedTitles(collapsed);
  railToggle.addEventListener("click", toggleRail);
}

// Add quiet hover shortcut hints on desktop links and floating tooltips when collapsed.
let railTip: HTMLDivElement | null = null;
function showRailTip(
  anchor: HTMLElement,
  label: string,
  sub?: string,
  shortcut?: string,
  badge?: { text: string; tone?: string },
): void {
  if (!document.documentElement.classList.contains("rail-collapsed")) return;
  if (!matchMedia("(min-width: 1024px) and (pointer: fine)").matches) return;
  if (!railTip) {
    railTip = document.createElement("div");
    railTip.className = "rail-tip";
    railTip.setAttribute("role", "tooltip");
    document.body.appendChild(railTip);
  }
  railTip.textContent = "";
  const head = document.createElement("div");
  head.className = "rail-tip-head";
  const titleEl = document.createElement("span");
  titleEl.textContent = label;
  head.appendChild(titleEl);
  if (badge?.text) {
    const badgeEl = document.createElement("span");
    badgeEl.className = "rail-tip-badge";
    if (badge.tone) badgeEl.dataset.tone = badge.tone;
    badgeEl.textContent = badge.text;
    head.appendChild(badgeEl);
  }
  if (shortcut) {
    const kbd = document.createElement("kbd");
    kbd.textContent = shortcut;
    head.appendChild(kbd);
  }
  railTip.appendChild(head);
  if (sub) {
    const subEl = document.createElement("span");
    subEl.className = "rail-tip-sub";
    subEl.textContent = sub;
    railTip.appendChild(subEl);
  }
  const rect = anchor.getBoundingClientRect();
  railTip.style.left = `${rect.right + 10}px`;
  railTip.style.top = `${rect.top + rect.height / 2}px`;
  railTip.classList.add("visible");
}

function hideRailTip(): void {
  railTip?.classList.remove("visible");
}

function setGroupOpen(group: HTMLElement, open: boolean): void {
  group.classList.toggle("is-open", open);
  group.querySelector<HTMLButtonElement>(".side-group-btn")?.setAttribute("aria-expanded", String(open));
  const wrap = group.querySelector<HTMLElement>(".side-children-wrap");
  if (wrap) wrap.inert = !open;
}

for (const link of document.querySelectorAll<HTMLAnchorElement>(".side-link")) {
  const pathname = new URL(link.href, location.origin).pathname;
  const shortcut = SHORTCUT_FOR_HREF[pathname];
  if (shortcut) {
    const hint = document.createElement("span");
    hint.className = "side-kbd";
    hint.setAttribute("aria-hidden", "true");
    hint.textContent = shortcut;
    link.appendChild(hint);
  }
  const show = () => {
    const label = link.dataset.label || link.querySelector(".side-label")?.textContent?.trim() || "";
    const mark = link.querySelector<HTMLElement>(".nav-mark");
    const spoken = mark?.title || undefined;
    const badge = mark?.textContent?.trim() ? { text: mark.textContent.trim(), tone: mark.dataset.tone } : undefined;
    if (label) showRailTip(link, label, spoken, shortcut, badge);
  };
  link.addEventListener("mouseenter", show);
  link.addEventListener("focus", show);
  link.addEventListener("mouseleave", hideRailTip);
  link.addEventListener("blur", hideRailTip);
}

// Expandable top-level domain hubs (Inventory, Purchasing, Customers, Team, Finance).
// Accordion keeps only one hub open at a time and marks closed drawers inert so keyboard Tab skips hidden children.
for (const btn of document.querySelectorAll<HTMLButtonElement>(".side-group-btn")) {
  const group = btn.closest<HTMLElement>(".side-group");
  if (!group) continue;
  btn.addEventListener("click", () => {
    const collapsed = document.documentElement.classList.contains("rail-collapsed") && matchMedia("(min-width: 1024px) and (pointer: fine)").matches;
    if (collapsed) {
      setRailCollapsed(false);
      for (const other of document.querySelectorAll<HTMLElement>(".side-group.is-open")) {
        if (other !== group) setGroupOpen(other, false);
      }
      setGroupOpen(group, true);
      return;
    }
    const nextOpen = !group.classList.contains("is-open");
    if (nextOpen) {
      for (const other of document.querySelectorAll<HTMLElement>(".side-group.is-open")) {
        if (other !== group) setGroupOpen(other, false);
      }
    }
    setGroupOpen(group, nextOpen);
  });
  const show = () => {
    const label = btn.dataset.label || btn.querySelector(".side-group-label")?.textContent?.trim() || "";
    const mark = btn.querySelector<HTMLElement>(".group-mark");
    const spoken = mark?.title || undefined;
    const badge = mark?.textContent?.trim() ? { text: mark.textContent.trim(), tone: mark.dataset.tone } : undefined;
    if (label) showRailTip(btn, label, spoken, undefined, badge);
  };
  btn.addEventListener("mouseenter", show);
  btn.addEventListener("focus", show);
  btn.addEventListener("mouseleave", hideRailTip);
  btn.addEventListener("blur", hideRailTip);
}

for (const [selector, label, shortcut] of [
  ["[data-open-palette]", "Search", isMac ? "⌘K" : "Ctrl K"],
  [".brand", "Sunny & Ranney Admin", undefined],
  [".who-out", "Sign out", undefined],
] as const) {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) continue;
  const show = () => showRailTip(el, label, undefined, shortcut);
  el.addEventListener("mouseenter", show);
  el.addEventListener("focus", show);
  el.addEventListener("mouseleave", hideRailTip);
  el.addEventListener("blur", hideRailTip);
}

// Live Medusa operational badges on Customer pickups, Order emails, and Books.
// Cached in sessionStorage for 45s so page-to-page navigation stays instant with zero pop-in.
type LiveNavMark = { text: string; spoken: string; tone: "alert" | "plain"; count?: number };
const OPS_MARKS_KEY = "sr_nav_ops_marks_v1";
const OPS_MARKS_TTL = 45_000;

function applyLiveNavMarks(marks: Record<string, LiveNavMark>): void {
  for (const link of document.querySelectorAll<HTMLAnchorElement>(".side-link")) {
    const pathname = new URL(link.href, location.origin).pathname;
    if (link.dataset.serverMark === "1") continue;
    const mark = marks[pathname];
    const existing = link.querySelector<HTMLElement>(".nav-mark[data-live='1']");
    if (!mark) {
      existing?.remove();
      const baseLabel = link.dataset.label;
      if (baseLabel && link.getAttribute("aria-label")?.startsWith(`${baseLabel}, `)) {
        link.removeAttribute("aria-label");
      }
      continue;
    }
    const pill = existing ?? document.createElement("span");
    pill.className = "nav-mark";
    pill.dataset.live = "1";
    pill.dataset.tone = mark.tone;
    if (mark.count) pill.dataset.count = String(mark.count);
    else delete pill.dataset.count;
    pill.title = mark.spoken;
    pill.setAttribute("aria-hidden", "true");
    pill.textContent = mark.text;
    if (!existing) link.appendChild(pill);
    const baseLabel = link.dataset.label || link.querySelector(".side-label")?.textContent?.trim();
    if (baseLabel) link.setAttribute("aria-label", `${baseLabel}, ${mark.spoken}`);
  }
  // Roll up child marks (server D1 + live Medusa) onto each closed domain hub button.
  for (const group of document.querySelectorAll<HTMLElement>(".side-group")) {
    const btn = group.querySelector<HTMLButtonElement>(".side-group-btn");
    if (!btn) continue;
    const childMarks = [...group.querySelectorAll<HTMLElement>(".side-children .nav-mark")].map((m) => ({
      text: m.textContent?.trim() ?? "",
      spoken: m.title || "",
      tone: (m.dataset.tone === "alert" ? "alert" : "plain") as "alert" | "plain",
      count: m.dataset.count ? Number(m.dataset.count) : undefined,
    }));
    const rolled = rollupGroupMark(childMarks);
    let gMark = btn.querySelector<HTMLElement>(".group-mark");
    if (!rolled) {
      gMark?.remove();
      const base = btn.dataset.label;
      if (base) btn.setAttribute("aria-label", base);
      continue;
    }
    if (!gMark) {
      gMark = document.createElement("span");
      gMark.className = "nav-mark group-mark";
      gMark.setAttribute("aria-hidden", "true");
      const chevron = btn.querySelector(".side-chevron");
      if (chevron) btn.insertBefore(gMark, chevron);
      else btn.appendChild(gMark);
    }
    gMark.dataset.tone = rolled.tone;
    gMark.title = rolled.spoken;
    gMark.textContent = rolled.text;
    const base = btn.dataset.label || btn.querySelector(".side-group-label")?.textContent?.trim();
    if (base) btn.setAttribute("aria-label", `${base}, ${rolled.spoken}`);
  }
  const menuBtn = document.querySelector<HTMLButtonElement>(".menu-button");
  if (menuBtn) {
    const allMarks = [...document.querySelectorAll<HTMLElement>(".side-nav .nav-mark")];
    const hasAlert = allMarks.some((m) => m.dataset.tone === "alert");
    const hasAny = allMarks.length > 0;
    let dot = menuBtn.querySelector<HTMLElement>(".menu-mark");
    if (hasAny) {
      if (!dot) {
        dot = document.createElement("span");
        dot.className = "menu-mark";
        dot.setAttribute("aria-hidden", "true");
        menuBtn.appendChild(dot);
      }
      dot.dataset.tone = hasAlert ? "alert" : "plain";
      menuBtn.setAttribute("aria-label", "Menu, has work waiting");
    } else {
      dot?.remove();
      menuBtn.setAttribute("aria-label", "Menu");
    }
  }
}

let opsMarksGen = 0;

async function hydrateLiveNavMarks(force = false): Promise<void> {
  if (!document.querySelector("[data-open-palette]")) return;
  const gen = ++opsMarksGen;
  if (!force) {
    try {
      const raw = sessionStorage.getItem(OPS_MARKS_KEY);
      if (raw) {
        const cached = JSON.parse(raw) as { at: number; marks: Record<string, LiveNavMark> };
        if (cached?.marks && Date.now() - cached.at < OPS_MARKS_TTL) {
          applyLiveNavMarks(cached.marks);
          return;
        }
      }
    } catch {
      // Ignore storage read errors.
    }
  }

  const getJson = async <T,>(url: string): Promise<T | null> => {
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      return res.ok ? ((await res.json()) as T) : null;
    } catch {
      return null;
    }
  };

  const [pickupsRes, emailsRes, casesRes, stuckRes, hoursRes] = await Promise.all([
    getJson<{ summary?: { needs_call?: number; damaged?: number } }>("/api/admin/medusa/warehouse/pickups/?summary=1"),
    getJson<{ summary?: { needs_review?: number; missing_po?: number; item_mismatches?: number } }>("/api/admin/medusa/purchasing/order-emails/?summary=1"),
    getJson<{ all_counts?: { open?: number } }>("/api/admin/medusa/operations/cases/?status=open&limit=1"),
    getJson<{ counts?: { dead?: number; pending?: number } }>("/api/admin/medusa/operations/stuck-sales/?limit=1"),
    getJson<{ summary?: { outOfSyncCount?: number; failedCount?: number; staleCount?: number; awaitingInitialSave?: boolean } }>("/api/admin/store-hours/?summary=1"),
  ]);

  if (gen !== opsMarksGen) return;

  const marks = medusaNavMarks({
    pickups: pickupsRes?.summary ?? null,
    orderEmails: emailsRes?.summary ?? null,
    openCases: casesRes?.all_counts?.open ?? null,
    stuckSales: stuckRes?.counts ? (stuckRes.counts.dead ?? 0) + (stuckRes.counts.pending ?? 0) : null,
    storeHours: hoursRes?.summary ?? null,
  }) as Record<string, LiveNavMark>;

  applyLiveNavMarks(marks);
  const allLoaded = [pickupsRes, emailsRes, casesRes, stuckRes, hoursRes].every((r) => r !== null);
  if (allLoaded) {
    try {
      sessionStorage.setItem(OPS_MARKS_KEY, JSON.stringify({ at: Date.now(), marks }));
    } catch {
      // Ignore storage write errors.
    }
  }
}
void hydrateLiveNavMarks();
document.addEventListener(ADMIN_NAV_MARKS_REFRESH_EVENT, () => {
  try {
    sessionStorage.removeItem(OPS_MARKS_KEY);
  } catch {
    // Ignore storage write errors.
  }
  void hydrateLiveNavMarks(true);
});

// The sidebar list scrolls on an iPad or a short window. Bring the current page
// into view, and mark the edges that have more, since Safari hides scrollbars.
const sideNav = document.querySelector<HTMLElement>(".side-nav");
if (sideNav) {
  const current = sideNav.querySelector<HTMLElement>('[aria-current="page"]');
  if (current) {
    const box = sideNav.getBoundingClientRect();
    const row = current.getBoundingClientRect();
    if (row.bottom > box.bottom) sideNav.scrollTop += row.bottom - box.bottom + box.height / 3;
  }
  // The list scrolls beside the page; on a phone the whole slide-in menu does (.side-menu).
  for (const scroller of [sideNav, document.getElementById("side-menu")]) {
    if (!scroller) continue;
    const markEdges = () => {
      scroller.classList.toggle("more-above", scroller.scrollTop > 1);
      scroller.classList.toggle(
        "more-below",
        scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1,
      );
    };
    scroller.addEventListener("scroll", markEdges, { passive: true });
    new ResizeObserver(markEdges).observe(scroller);
    markEdges();
  }
}

// On a phone or an upright iPad the sidebar is a menu that slides in below the top bar, from
// the menu button (a disclosure, as in WAI-ARIA's navigation pattern). While it's open the page
// under it can't be scrolled, tapped or tabbed to. It closes from the button again, a tap
// anywhere outside it (the dimmed page or the top bar), Escape (back to the button), a wider
// window, or going to a page.
const menuButton = document.querySelector<HTMLButtonElement>(".menu-button");
const sideMenu = document.getElementById("side-menu");
if (menuButton && sideMenu) {
  const root = document.documentElement;
  const header = menuButton.closest<HTMLElement>(".sidebar");
  const isOpen = () => menuButton.getAttribute("aria-expanded") === "true";
  const setOpen = (open: boolean) => {
    root.classList.toggle("menu-open", open);
    menuButton.setAttribute("aria-expanded", String(open));
    for (const el of document.querySelectorAll<HTMLElement>(".main, .skip-link, .brand, .search-button")) el.inert = open;
    if (open) {
      // The current page in view, as the sidebar does on a short window.
      const current = sideMenu.querySelector<HTMLElement>('[aria-current="page"], .side-parent-current');
      if (current) {
        const box = sideMenu.getBoundingClientRect();
        const row = current.getBoundingClientRect();
        if (row.bottom > box.bottom || row.top < box.top) sideMenu.scrollTop += row.top - box.top - box.height / 3;
      }
    }
  };
  menuButton.addEventListener("click", () => setOpen(!isOpen()));
  document.querySelector(".menu-scrim")?.addEventListener("click", () => setOpen(false));
  // The logo and search are inert while it's open, so a tap on them lands on the bar itself.
  header?.addEventListener("click", (event) => {
    if (isOpen() && !sideMenu.contains(event.target as Node) && !menuButton.contains(event.target as Node)) setOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    // Search's own Escape closes search first.
    if (event.key !== "Escape" || !isOpen() || document.querySelector("dialog[open]")) return;
    setOpen(false);
    menuButton.focus();
  });
  // The page's keyboard shortcuts are as inert as the page while the menu is open (the schedule's
  // ] would change the week out of sight). This runs first, on the way down to the page's own
  // listeners; Escape and ⌘K search still pass, and so does typing in an open dialog. Tab, Enter
  // and Space still move through and open the menu's links: those are the browser's, not listeners'.
  addEventListener(
    "keydown",
    (event) => {
      if (!isOpen() || event.key === "Escape") return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") return;
      if (event.target instanceof Element && event.target.closest("dialog[open]")) return;
      event.stopImmediatePropagation();
    },
    true,
  );
  matchMedia("(min-width: 1024px)").addEventListener("change", (event) => event.matches && setOpen(false));
  // Back to a page from the browser's memory, it opens closed, as the page would.
  addEventListener("pageshow", (event) => event.persisted && setOpen(false));
}

const HORIZONTAL_SCROLL_ROWS = ".subnav, .quick-dock, .pulse-presets, .report-presets, .seg, .staff-filters";
const observedHorizontalRows = new WeakSet<HTMLElement>();

function observeHorizontalScrollRows(): void {
  for (const scroller of document.querySelectorAll<HTMLElement>(HORIZONTAL_SCROLL_ROWS)) {
    if (observedHorizontalRows.has(scroller)) continue;
    observedHorizontalRows.add(scroller);
    const markEdges = () => {
      scroller.classList.toggle("more-left", scroller.scrollLeft > 1);
      scroller.classList.toggle(
        "more-right",
        scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1,
      );
    };
    scroller.addEventListener("scroll", markEdges, { passive: true });
    new ResizeObserver(markEdges).observe(scroller);
    markEdges();
  }
}

// Center the current section subnav tab horizontally without scrolling the page vertically.
const subnav = document.querySelector<HTMLElement>(".subnav");
const activeSubnav = subnav?.querySelector<HTMLElement>('.subnav-link[aria-current="page"]');
if (subnav && activeSubnav) {
  subnav.scrollLeft = Math.max(0, activeSubnav.offsetLeft - (subnav.clientWidth - activeSubnav.offsetWidth) / 2);
}
observeHorizontalScrollRows();

// Fade in still-loading avatar photos once loaded, and hide only on a genuine load error so
// initials stay visible (CSP blocks inline onerror). Default opacity is 1, so cached images or
// unstarted fetches never get stuck invisible.
export function watchAvatarImages(root: Document | Element = document): void {
  for (const img of root.querySelectorAll<HTMLImageElement>(".avatar-img, .who-avatar img")) {
    if (img.dataset.avatarBound) continue;
    img.dataset.avatarBound = "1";
    if (shouldPendAvatar(img)) img.classList.add("pending");
    img.addEventListener("load", () => {
      img.hidden = false;
      img.classList.remove("pending");
    });
    img.addEventListener("error", () => {
      img.classList.remove("pending");
      img.hidden = true;
    });
    if (avatarLoadFailed(img)) {
      img.hidden = true;
    }
  }
}
watchAvatarImages();
