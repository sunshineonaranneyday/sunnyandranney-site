/**
 * Best's stock lists, which Best posts as news items on its dealer portal and edits by hand
 * (pasted from a spreadsheet, so the layout drifts a little from week to week):
 *
 * - Temporarily Turned Off Models: a table of models that can't be ordered for now, in one or
 *   two MODEL | ETA pairs side by side, each in groups split by blank rows, the ETA on a group's
 *   first row. An older layout's "Turned On" column, named in the title row, lists ones back.
 * - Temporarily Turned Off Fabric/Bundles: an "As of" date, a "TURNED ON:" grid of covers back
 *   on, then COVER/MODEL | DATE OFF | ETA | DELAYED REASON.
 * - Dropped Models <market>: a table whose header row names each column (Chairs, Dining,
 *   Recliners) with the dropped models beneath. One per High Point Market.
 * - Dropped Covers <market>: one paragraph per row, columns split by runs of spaces: SERIES |
 *   MILL | PATTERN, then "The following COLORS ONLY…" and NUMBER | MILL | PATTERN/COLOR.
 *
 * Each reader gives plain data plus `unread`: every row inside a part of the list it knows
 * that it couldn't make sense of, word for word, so a manager sees it instead of it vanishing.
 * A list with nothing it recognises at all throws a ListLayoutError.
 */

/** A list whose layout changed so it can't be read. Its message is written for a manager. */
export class ListLayoutError extends Error {}

const ENTITIES = { '&nbsp;': ' ', '&amp;': '&', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&lt;': '<', '&gt;': '>' };

/** A cell's or paragraph's text with tags dropped, keeping runs of spaces (they split columns). */
const rawText = (html) =>
  html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(nbsp|amp|quot|#39|apos|lt|gt);/g, (m) => ENTITIES[m])
    .replace(/ /g, ' ');

const tidy = (text) => text.replace(/\s+/g, ' ').trim();

/**
 * The news item's own content: from Best's <td class="detail_left"> to its "back to news
 * items" link or the page footer, whichever comes first, so the footer is never read as rows.
 */
export function detailOf(html) {
  const start = html.search(/<td[^>]*class="detail_left"/i);
  const rest = start >= 0 ? html.slice(start) : html;
  const end = rest.search(/-back to news items-|BEST CHAIRS HOME/i);
  return end >= 0 ? rest.slice(0, end) : rest;
}

/** Table rows as arrays of cell text. */
export function tableRows(html) {
  const rows = [];
  for (const tr of detailOf(html).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    // A row holding a nested table is a wrapper, not data.
    if (/<table\b/i.test(tr[1])) continue;
    // A cell spanning columns fills each of them (its text in the first), so a column means the
    // same place in every row.
    rows.push(
      [...tr[1].matchAll(/<t[dh]\b([^>]*)>([\s\S]*?)<\/t[dh]>/gi)].flatMap((td) => {
        const span = Math.min(Math.max(Number(/\bcolspan\s*=\s*["']?(\d+)/i.exec(td[1])?.[1] ?? 1), 1), 20);
        return [tidy(rawText(td[2])), ...Array(span - 1).fill('')];
      }),
    );
  }
  return rows;
}

/** Paragraph rows, columns split by two or more spaces. */
export function paragraphRows(html) {
  return [...detailOf(html).matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((p) =>
    rawText(p[1])
      .trim()
      .split(/\s{2,}/)
      .map(tidy),
  );
}

const blank = (row) => row.every((cell) => !cell);
const asText = (row) => row.filter(Boolean).join(' | ');
const FULL_DATE = /^\d{1,2}\/\d{1,2}\/\d{2,4}$/;
const MARKS = ['DW', 'HB', 'E'];

/**
 * Best writes a model's styles together: S100CI4DW/E/HB is S100CI4DW, S100CI4E and S100CI4HB;
 * EBS23DWSCS1/ESCS1/HBSCS1 is EBS23DWSCS1, EBS23ESCS1 and EBS23HBSCS1. Anything else
 * (9830/1, L501_/71295L) is kept as written.
 */
export function expandCode(raw) {
  const parts = raw.split('/').map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return parts;
  const [first, ...alts] = parts;
  const codes = [first];
  for (const alt of alts) {
    const mark = MARKS.find((m) => alt.startsWith(m));
    if (!mark) return [raw];
    const tail = alt.slice(mark.length);
    let at = -1;
    for (const m of MARKS) {
      for (let i = first.lastIndexOf(m); i > 0; i = first.lastIndexOf(m, i - 1)) {
        if (first.slice(i + m.length) === tail) {
          at = Math.max(at, i);
          break;
        }
      }
    }
    if (at < 0) return [raw];
    codes.push(first.slice(0, at) + alt);
  }
  return codes;
}

/**
 * Temporarily Turned Off Models: [{ code, codes, eta }], the models turned back on, and rows it
 * couldn't read. Best sets the list side by side in MODEL | ETA pairs (one pair, or two since
 * December 16, 2026), each pair its own run of groups: a group's ETA is on its first row and
 * holds until that pair's next blank row. An older layout also had a "Turned On" column, named
 * in the title row above; only that column means a model is back.
 */
export function readTurnedOffModels(html) {
  const rows = tableRows(html);
  const start = rows.findIndex((row) => row.some((cell) => /^MODEL$/i.test(cell)));
  if (start < 0) throw new ListLayoutError('it has no MODEL column');
  const pairs = rows[start].flatMap((cell, i) => (/^MODEL$/i.test(cell) ? [{ model: i, eta: /^ETA$/i.test(rows[start][i + 1] ?? '') ? i + 1 : -1 }] : []));
  const onColumn = rows.slice(0, start + 1).map((row) => row.findIndex((cell) => /^Turned On$/i.test(cell))).find((i) => i >= 0) ?? -1;
  const read = new Set([...pairs.flatMap((p) => [p.model, p.eta]), onColumn]);
  // One list per pair, so the models read in Best's order: down the left side, then the right.
  const offByPair = pairs.map(() => []);
  const on = [];
  const unread = [];
  const etas = pairs.map(() => null);
  for (const row of rows.slice(start + 1)) {
    let odd = row.some((cell, i) => cell && !read.has(i));
    pairs.forEach((pair, n) => {
      const code = row[pair.model] ?? '';
      const eta = pair.eta >= 0 ? (row[pair.eta] ?? '') : '';
      if (!code && !eta) {
        etas[n] = null;
        return;
      }
      if (eta) etas[n] = eta;
      if (code) offByPair[n].push({ code, codes: expandCode(code), eta: etas[n] });
      else odd = true;
    });
    if (onColumn >= 0 && row[onColumn]) on.push(row[onColumn]);
    if (odd) unread.push(asText(row));
  }
  return { off: offByPair.flat(), on, unread };
}

/** Temporarily Turned Off Fabric/Bundles: when it's as of, covers back on, covers off, and rows it couldn't read. */
export function readTurnedOffFabrics(html) {
  const rows = tableRows(html);
  const asOf = /As of (\d{1,2}\/\d{1,2}\/\d{2,4})/i.exec(rows.flat().join(' '))?.[1] ?? null;
  const on = [];
  const off = [];
  const unread = [];
  let section = null;
  for (const row of rows) {
    const first = row[0] ?? '';
    if (/^TURNED ON:?$/i.test(first)) {
      section = 'on';
      on.push(...row.slice(1).flatMap((cell) => cell.split(' ')).filter(Boolean));
      continue;
    }
    if (/^COVER\/MODEL$/i.test(first)) {
      section = 'off';
      continue;
    }
    if (blank(row)) {
      section = null;
      continue;
    }
    if (section === 'on') on.push(...row.flatMap((cell) => cell.split(' ')).filter(Boolean));
    if (section === 'off') {
      if (first && FULL_DATE.test(row[1] ?? '')) off.push({ code: first, date_off: row[1], eta: row[2] || null, reason: row[3] || null });
      else unread.push(asText(row));
    }
  }
  if (!off.length && !on.length && !unread.length) throw new ListLayoutError('it has no covers in it');
  return { as_of: asOf, on, off, unread };
}

/** Dropped Models: [{ code, kind }], kind being the column's name (Chairs, Dining, Recliners), and cells it couldn't place. */
export function readDroppedModels(html) {
  const rows = tableRows(html);
  const headerAt = rows.findIndex(
    (row) => row.filter(Boolean).length >= 2 && row.filter(Boolean).every((cell) => /^[A-Z][a-z]+( [A-Z][a-z]+)*$/.test(cell)),
  );
  if (headerAt < 0) throw new ListLayoutError('it has no column names');
  const header = rows[headerAt];
  const dropped = [];
  const unread = [];
  for (const row of rows.slice(headerAt + 1)) {
    row.forEach((cell, i) => {
      if (!cell) return;
      if (header[i]) dropped.push({ code: cell, kind: header[i] });
      else unread.push(cell);
    });
  }
  return { dropped, unread };
}

/** Dropped Covers: whole series dropped, single colors dropped, and rows it couldn't read. */
export function readDroppedCovers(html) {
  const rows = paragraphRows(html);
  const series = [];
  const colors = [];
  const unread = [];
  let section = null;
  for (const row of rows) {
    const first = row[0] ?? '';
    if (/^SERIES$/i.test(first)) section = 'series';
    else if (/^NUMBER$/i.test(first)) section = 'colors';
    else if (blank(row)) section = null;
    else if (section && row.length === 3) {
      const [code, mill, pattern] = row;
      (section === 'series' ? series : colors).push({ code, mill, pattern });
    } else if (section) unread.push(asText(row));
  }
  if (!series.length && !colors.length && !unread.length) throw new ListLayoutError('it has no covers in it');
  return { series, colors, unread };
}

/**
 * The lists, by the start of the news headline Best gives each. The dropped lists come once
 * per High Point Market, so there can be several at a time, or none between Markets.
 */
export const BEST_LISTS = [
  { key: 'models_off', title: /^Temporarily Turned Off Models/i, read: readTurnedOffModels, seasonal: false },
  { key: 'fabrics_off', title: /^Temporarily Turned Off Fabric/i, read: readTurnedOffFabrics, seasonal: false },
  { key: 'models_dropped', title: /^Dropped Models/i, read: readDroppedModels, seasonal: true },
  { key: 'covers_dropped', title: /^Dropped Covers/i, read: readDroppedCovers, seasonal: true },
];

/** Whether a news headline is one of the stock lists. */
export const isListTitle = (title) => BEST_LISTS.some((list) => list.title.test(title));

/** The news page's links: [{ title, href }]. */
export function newsLinks(html) {
  return [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({
    href: m[1].replace(/&amp;/g, '&'),
    title: tidy(rawText(m[2])),
  }));
}

/** Best writes "NO ETA", "No ETA" or nothing for the same thing. */
const etaLabel = (eta) => (!eta || /^no eta$/i.test(eta) ? 'No ETA' : eta);

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Groups codes that share a label, in first-seen order: "Mid December: 2908DW, 2958DW". */
function grouped(entries, labelOf, codeOf) {
  const groups = new Map();
  for (const entry of entries) {
    const label = labelOf(entry);
    groups.set(label, [...(groups.get(label) ?? []), codeOf(entry)]);
  }
  return [...groups].map(([label, codes]) => `${label}: ${codes.join(', ')}`);
}

/** "Dropped Models High Point Fall 2026" → "High Point Fall 2026". */
const marketOf = (title) => title?.replace(/^Dropped (Models|Covers)\s*/i, '').trim() || null;

/** Each list's name, the same way for all four. */
function nameOf(list) {
  const market = marketOf(list.title);
  switch (list.key) {
    case 'models_off':
      return 'Models turned off for now';
    case 'fabrics_off':
      return 'Fabrics and bundles turned off for now';
    case 'models_dropped':
      return market ? `Models dropped at ${market}` : 'Models dropped at the last Market';
    case 'covers_dropped':
      return market ? `Covers dropped at ${market}` : 'Covers dropped at the last Market';
    default:
      return list.title ?? '';
  }
}

/**
 * The lists as a manager reads them, in Best's order: a name, a one-line summary, the detail
 * lines, and a state: 'ok', 'unread' (read, but some rows couldn't be), 'missing' (Best hasn't
 * posted it) or 'problem' (couldn't be opened or read).
 */
export function describeLists(lists) {
  return lists.map((list) => {
    const title = nameOf(list);
    if (list.missing) return { title, summary: list.missing, lines: [], state: 'missing' };
    if (!list.data) return { title, summary: list.problem, lines: [], state: 'problem' };
    const d = list.data;
    let summary = '';
    let lines = [];
    if (list.key === 'models_off') {
      summary = `${count(d.off.length, 'model')} can’t be ordered${d.on.length ? `, ${count(d.on.length, 'model')} back on` : ''}.`;
      lines = [...grouped(d.off, (m) => etaLabel(m.eta), (m) => m.code), ...(d.on.length ? [`Back on: ${d.on.join(', ')}`] : [])];
    } else if (list.key === 'fabrics_off') {
      summary = `${count(d.off.length, 'cover')} off, ${count(d.on.length, 'cover')} back on${d.as_of ? `, as of ${d.as_of}` : ''}.`;
      lines = [...grouped(d.off, (f) => etaLabel(f.eta), (f) => f.code), ...(d.on.length ? [`Back on: ${d.on.join(', ')}`] : [])];
    } else if (list.key === 'models_dropped') {
      summary = `${count(d.dropped.length, 'model')} dropped for good.`;
      lines = grouped(d.dropped, (m) => m.kind, (m) => m.code);
    } else if (list.key === 'covers_dropped') {
      summary = `${count(d.series.length, 'cover series', 'cover series')} and ${count(d.colors.length, 'color')} dropped for good.`;
      lines = [
        ...d.series.map((c) => `${c.code} ${c.mill} ${c.pattern}`),
        ...(d.colors.length ? ['Colors only:', ...d.colors.map((c) => `${c.code} ${c.mill} ${c.pattern}`)] : []),
      ];
    }
    if (d.unread.length) {
      summary += ` ${count(d.unread.length, 'row')} couldn’t be read.`;
      lines.push(`Couldn’t read: ${d.unread.join('; ')}`);
    }
    return { title, summary, lines, state: d.unread.length ? 'unread' : 'ok' };
  });
}

/**
 * What the register needs from the lists, for Medusa (POST vendor-catalogs/BHF/portal-lists):
 * every style turned off for now with Best's words for when it's back, and every model
 * dropped at a Market. A part whose list couldn't be read is left out, so Medusa keeps what it
 * had. Dropped only ever adds in Medusa, so a Market's post Best has taken down (missing)
 * sends nothing new and brings nothing back. Fabrics aren't sent: the register lists frames,
 * and a fabric is picked at the order.
 */
export function registerLists(lists) {
  const out = {};
  const off = lists.find((l) => l.key === 'models_off');
  if (off?.data) {
    out.off = off.data.off.map((m) => ({ codes: m.codes, back: m.eta || null }));
  }
  const dropped = lists.filter((l) => l.key === 'models_dropped' && l.data);
  if (dropped.length) {
    out.dropped = [...new Set(dropped.flatMap((l) => l.data.dropped.flatMap((m) => expandCode(m.code))))];
  }
  return out;
}

const styles = (n) => (n === 1 ? '1 style' : `${n} styles`);

/** One line for a manager on what the register shows now, from Medusa's answer. */
export function describeRegister(outcome) {
  const parts = [];
  if (outcome.off) {
    const { listed, matched } = outcome.off;
    parts.push(
      listed === 0
        ? 'Nothing is on Best’s turned-off list, so every Best style can be ordered.'
        : `${matched === 0 ? 'None' : matched} of the ${styles(listed)} on Best’s turned-off list ${matched === 1 ? 'is' : 'are'} for sale there${matched ? ', marked “Off”' : ''}.`,
    );
  }
  if (outcome.dropped) {
    const { listed, matched } = outcome.dropped;
    parts.push(`${matched === 0 ? 'None' : matched} of the ${listed} dropped models ${matched === 1 ? 'was' : 'were'} for sale there${matched ? ', and now they’re hidden' : ''}.`);
  }
  if (!parts.length) return 'The register wasn’t changed.';
  return `On the register: ${parts.join(' ')}`;
}
