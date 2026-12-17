/**
 * Behaviour every admin page shares: short confirmations (toasts), refreshing
 * part of a page without a reload, the ⌘K search, and keyboard shortcuts.
 * Loaded once by AdminBase as a bundled module, so the admin's CSP holds.
 */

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
  group: "Quick Actions" | "Pages" | "Team" | "Customers";
  href: string;
  shortcut?: string;
}

const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);
let palette: HTMLDialogElement | null = null;
let people: Command[] | null = null;
let customerResults: Command[] = [];
let customerTimer = 0;
let customerReqGen = 0;

const QUICK_ACTIONS: Command[] = [
  { label: "What to buy", sub: "Restock suggestions across vendors", hint: "Action", group: "Quick Actions", href: "/admin/buying/to-buy/" },
  { label: "Customer pickups", sub: "Ready pickups & damaged special orders", hint: "Action", group: "Quick Actions", href: "/admin/receiving/pickups/" },
  { label: "Start a transfer", sub: "Move stock between warehouse & store", hint: "Action", group: "Quick Actions", href: "/admin/receiving/transfers/new/" },
  { label: "Add a product", sub: "Create item in Medusa catalog", hint: "Action", group: "Quick Actions", href: "/admin/buying/products/new/" },
  { label: "Daily Shopify tie-out", sub: "Check penny-exact sales reconciliation", hint: "Action", group: "Quick Actions", href: "/admin/sales-tax/books/tie-out/" },
  { label: "Ledger cases & stuck sales", sub: "Resolve exceptions and retry syncs", hint: "Action", group: "Quick Actions", href: "/admin/sales-tax/books/cases/" },
  { label: "Bought at a store", sub: "Record an off-PO store run receipt", hint: "Action", group: "Quick Actions", href: "/admin/receiving/store-buy/" },
];

const SHORTCUT_FOR_HREF: Record<string, string> = {
  "/admin/": "G T",
  "/admin/schedule/": "G C",
  "/admin/hours/": "G H",
  "/admin/staff/": "G S",
  "/admin/buying/": "G B",
  "/admin/receiving/": "G R",
  "/admin/vendors/": "G V",
  "/admin/email/": "G E",
  "/admin/customers/": "G K",
  "/admin/payroll/": "G P",
  "/admin/sales-tax/": "G X",
};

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

function scheduleCustomerSearch(dialog: HTMLDialogElement, rawQuery: string): void {
  clearTimeout(customerTimer);
  const q = rawQuery.trim();
  if (q.length < 2) {
    customerResults = [];
    return;
  }
  const gen = ++customerReqGen;
  customerTimer = window.setTimeout(async () => {
    try {
      const res = await fetch(`/api/admin/medusa/operations/customers/?q=${encodeURIComponent(q)}&limit=5`, {
        headers: { Accept: "application/json" },
      });
      if (!res.ok || gen !== customerReqGen || !dialog.open) return;
      const data = (await res.json()) as {
        customers?: Array<{ id: string; name?: string; email?: string; phone?: string; company_name?: string }>;
      };
      customerResults = (data.customers ?? []).map((c) => ({
        label: c.name || c.company_name || c.email || "Customer",
        sub: [c.email, c.phone].filter(Boolean).join(" · "),
        hint: "Customer",
        group: "Customers",
        href: `/admin/customers/${encodeURIComponent(c.id)}/`,
      }));
      const input = dialog.querySelector<HTMLInputElement>("input");
      if (dialog.open && input) render(dialog, input.value);
    } catch {
      // Ignore search errors if Medusa isn't connected.
    }
  }, 220);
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
  customerResults = [];
  palette.showModal();
  render(palette, "");
  void loadPeople().then(() => palette?.open && render(palette, input.value));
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
          placeholder="Jump to a page, action, staff member, or customer..." autocomplete="off" spellcheck="false" />
        <kbd>Esc</kbd>
      </div>
      <ul id="palette-list" role="listbox"></ul>
      <p class="palette-foot"><kbd>↑</kbd><kbd>↓</kbd> navigate · <kbd>Enter</kbd> open · <kbd>?</kbd> shortcuts</p>
    </div>`;
  document.body.appendChild(dialog);
  const input = dialog.querySelector<HTMLInputElement>("input")!;
  input.addEventListener("input", () => {
    render(dialog, input.value);
    scheduleCustomerSearch(dialog, input.value);
  });
  input.addEventListener("keydown", (event) => {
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
  const pages = pageCommands();
  const found: Command[] = trimmed
    ? [
        ...QUICK_ACTIONS.filter((c) => matches(c, trimmed)),
        ...pages.filter((c) => matches(c, trimmed)),
        ...(people ?? []).filter((c) => matches(c, trimmed)),
        ...customerResults,
      ].slice(0, 14)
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
    empty.textContent = "Nothing matches.";
    list.appendChild(empty);
  }
  select(dialog.querySelector("input")!, [...list.querySelectorAll<HTMLElement>('[role="option"]')], 0);
}

// ─── Keyboard shortcuts ──────────────────────────────────────

const GO: Record<string, { href: string; label: string }> = {
  t: { href: "/admin/", label: "Today" },
  c: { href: "/admin/schedule/", label: "Schedule" },
  h: { href: "/admin/hours/", label: "Hours" },
  s: { href: "/admin/staff/", label: "Staff" },
  b: { href: "/admin/buying/", label: "Purchase orders" },
  r: { href: "/admin/receiving/", label: "Receiving" },
  v: { href: "/admin/vendors/", label: "Vendors" },
  e: { href: "/admin/email/", label: "Weekly email" },
  k: { href: "/admin/customers/", label: "Customers" },
  p: { href: "/admin/payroll/", label: "Payroll" },
  x: { href: "/admin/sales-tax/", label: "Sales tax" },
};

let help: HTMLDialogElement | null = null;

function openHelp(): void {
  if (!help) {
    help = document.createElement("dialog");
    help.className = "shortcuts";
    help.setAttribute("aria-labelledby", "shortcuts-title");
    const available = Object.entries(GO).filter(([, go]) =>
      document.querySelector(`.side-link[href="${go.href}"]`),
    );
    help.innerHTML = `
      <h2 id="shortcuts-title">Keyboard shortcuts</h2>
      <dl>
        <dt><kbd>${isMac ? "⌘" : "Ctrl"}</kbd><kbd>K</kbd></dt><dd>Go to a page or a person</dd>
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
      const link = document.querySelector<HTMLAnchorElement>(
        `.side-link[href="${GO[event.key].href}"]`,
      );
      if (link) location.href = link.href;
      pendingG = 0;
    }
  });
  document
    .querySelector("[data-open-palette]")
    ?.addEventListener("click", openPalette);
}

// ─── Navigation ──────────────────────────────────────────────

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
