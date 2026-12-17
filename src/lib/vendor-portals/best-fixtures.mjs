/** Best's stock lists for tests. */
// Rows copied from Best's real news items (December 16, 2026), trimmed, in Best's own
// markup: a spreadsheet pasted into a table inside <td class="detail_left">, or <p> rows
// whose columns are runs of &nbsp;.
export const cell = (text) => `<td style="border-color:currentcolor; white-space:nowrap"><span><strong>${text}</strong></span></td>`;
export const page = (title, inner) =>
  `<html><body><a href="/bcservice/logoff.do">LOG OFF</a><h3>${title}</h3><table width="100%"><tbody><tr><td colspan="3" class="detail_left">${inner}</td></tr></tbody></table><a href="/x">BEST CHAIRS HOME</a></body></html>`;
export const table = (rows) => `<table cellspacing="0"><tbody>${rows.map((r) => `<tr>${r.map(cell).join('')}</tr>`).join('\n')}</tbody></table>`;
export const paras = (rows) => rows.map((r) => `<p>${r.join('&nbsp;&nbsp;&nbsp; &nbsp;&nbsp;')}</p>`).join('\n');

export const MODEL_ROWS = [
  ['TURNED OFF MODELS:', '&nbsp;', 'Turned On'],
  ['MODEL', 'ETA', '', ''],
  ['2908DW', 'Mid December', '', ''], ['2958DW', '', '', ''], ['2968DW', '', '', ''],
  ['', '', '', ''],
  ['10NZ10', 'Late December', '', ''], ['10NZ20', '', '', ''],
  ['', '', '', ''],
  ['EBM35LLSC', 'NO ETA', '', ''], ['S100CI4DW/E/HB', '', ''], ['EBS23DWSCS1/ESCS1/HBSCS1', '', ''], ['S35', '', '', ''], ['EBS35SC', 'NO ETA', '', ''],
  ['', '', '', ''],
  ['PILLOW 5D', '', '', ''], ['EBPLW 6D', '', '', ''],
];
export const MODELS = page('Temporarily Turned Off Models', table(MODEL_ROWS));

// Since December 16, 2026: two MODEL | ETA pairs side by side, a blank spacer column between
// them, and some rows' first cell spanning two columns (colspan="2"), as Best's page has them.
const td = (text, span = 1) => `<td${span > 1 ? ` colspan="${span}"` : ''}><span>${text}</span></td>`;
const tr = (...cells) => `<tr>${cells.join('')}</tr>`;
const five = (a, b, c, d) => tr(td(a), td(b), td(''), td(c), td(d));
export const MODELS_TWO_PAIRS = page(
  'Temporarily Turned Off Models',
  `<table><tbody>${[
    tr(td('<u>TURNED OFF MODELS:</u>', 5)),
    five('MODEL', 'ETA', 'MODEL', 'ETA'),
    five('2908DW', 'Late December', '9820DW/1', 'Late December'),
    five('2958DW', '', '9820E/1', ''),
    five('', '', '9820R/1', ''),
    five('10NZ10', 'Late December', '9830DW/1', ''),
    five('2978DW', '', '', ''),
    five('', '', '', ''),
    five('EBM35LLSC', 'Early January', '', ''),
    tr(td('S100CI4DW/E/HB', 2), td(''), td('9830E/1'), td('')),
    five('', '', '', ''),
    five('PILLOW 5D', '', '', ''),
  ].join('\n')}</tbody></table>`,
);

export const FABRICS = page('Temporarily Turned Off Fabric/Bundles', table([
  ['As of 12/14/26, the following fabrics/bundles are out of stock and &quot;TURNED ON/OFF.&quot;'],
  ['', '', '', ''],
  ['TURNED ON:', '', '', ''],
  ['18262', '20333B', '22799 32216V', ''],
  ['18263', '20571', '25602', ''],
  ['', '', '', ''],
  ['COVER/MODEL', 'DATE OFF', 'ETA', 'DELAYED REASON'],
  ['18093B', '11/11/2026', 'ETA January', 'Oversold'],
  ['18261', '11/19/2026', 'Mid December', 'Vendor Late'],
  ['19647', '12/9/2026', 'Early January', 'Vedor Late'],
  ['L501_/71295L', '12/3/2026', 'Mid December', 'Vendor Late'],
  ['', '', '', ''],
  ['Red Text = Change in ETA date', '', ''],
  ['Yellow Highlight = Added to List', '', '', ''],
]));

export const DROPPED_MODELS = page('Dropped Models High Point Fall 2026', table([
  ['Dropped Models Fall 2026'],
  ['', '', '', '', '', 'Chairs', 'Dining', 'Recliners', '', ''],
  ['', '', '', '', '', 'C30', '9830/1', '1AI85', '', '', ''],
  ['', '', '', '', '', '4030', '9830/2', '4L88', '', '', ''],
  ['', '', '', '', '', '', '', '9N44', '', '', ''],
]));

export const DROPPED_COVERS = page('Dropped Covers High Point Fall 2026', paras([
  ['Following is the Final dropped covers list for Fall 2026.'],
  [''],
  ['SERIES', 'MILL', 'PATTERN'],
  ['1825_U', 'Nicelink', 'Urban'],
  ['2008_', 'True North', 'Griffin'],
  ['4425_L', 'Gobba Leather', 'Urban'],
  [''],
  ['The following COLORS ONLY are being dropped:'],
  ['NUMBER', 'MILL', 'PATTERN/COLOR'],
  ['18366KU', 'Nicelink', 'San Diego/Chocolate'],
  ['41367BL', 'Gobba Leather', 'San Diego/White'],
  [''],
  ['Harbor Classics'],
]));

