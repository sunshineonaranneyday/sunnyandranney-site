import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DROPPED_COVERS, DROPPED_MODELS, FABRICS, MODEL_ROWS, MODELS, page, paras, table } from './best-fixtures.mjs';
import { describeLists, expandCode, readDroppedCovers, readDroppedModels, readTurnedOffFabrics, readTurnedOffModels } from './best-lists.mjs';

test('expands the styles Best writes together, and leaves other slashes alone', () => {
  assert.deepEqual(expandCode('S100CI4DW/E/HB'), ['S100CI4DW', 'S100CI4E', 'S100CI4HB']);
  assert.deepEqual(expandCode('EBS120RI4DWSC/ESC/HBSC'), ['EBS120RI4DWSC', 'EBS120RI4ESC', 'EBS120RI4HBSC']);
  assert.deepEqual(expandCode('EBS23DWSCS1/ESCS1/HBSCS1'), ['EBS23DWSCS1', 'EBS23ESCS1', 'EBS23HBSCS1']);
  assert.deepEqual(expandCode('9830/1'), ['9830/1']);
  assert.deepEqual(expandCode('L501_/71295L'), ['L501_/71295L']);
  assert.deepEqual(expandCode('2908DW'), ['2908DW']);
});

test('turned-off models carry their group’s ETA until the next blank row', () => {
  const { off, on, unread } = readTurnedOffModels(MODELS);
  assert.deepEqual(on, []);
  assert.deepEqual(unread, []);
  const eta = Object.fromEntries(off.map((m) => [m.code, m.eta]));
  assert.equal(eta['2968DW'], 'Mid December');
  assert.equal(eta['10NZ20'], 'Late December');
  assert.equal(eta['S100CI4DW/E/HB'], 'NO ETA');
  assert.equal(eta['PILLOW 5D'], null);
  assert.equal(off.length, 12);
  assert.deepEqual(off.find((m) => m.code === 'S100CI4DW/E/HB').codes, ['S100CI4DW', 'S100CI4E', 'S100CI4HB']);
});

test('only the Turned On column means a model is back; a note elsewhere is shown as unread', () => {
  // The title row puts "Turned On" in the third column (index 2), as Best's does.
  const rows = MODEL_ROWS.map((row) => (row[0] === '2958DW' ? ['2958DW', '', '2208DW', 'call Jamie'] : row));
  const d = readTurnedOffModels(page('Temporarily Turned Off Models', table(rows)));
  assert.deepEqual(d.on, ['2208DW']);
  assert.deepEqual(d.unread, ['2958DW | 2208DW | call Jamie']);
});

test('the page footer is never read as rows, even inside a table or a paragraph', () => {
  const footer = `${table([['BEST CHAIRS HOME', 'HELP']])}<p>Copyright © 2026 Best Chairs, Inc.</p>`;
  const html = MODELS.replace('<a href="/x">BEST CHAIRS HOME</a>', footer);
  assert.equal(readTurnedOffModels(html).off.length, 12);
  const withBackLink = MODELS.replace('</td></tr></tbody></table><a href="/x">', `<p>-back to news items-</p>${table([['STRAY', 'Mid December']])}</td></tr></tbody></table><a href="/x">`);
  assert.equal(readTurnedOffModels(withBackLink).off.some((m) => m.code === 'STRAY'), false);
});

test('turned-off fabrics: the date, the covers back on, and each cover off with its ETA and reason', () => {
  const d = readTurnedOffFabrics(FABRICS);
  assert.equal(d.as_of, '12/14/26');
  assert.deepEqual(d.on, ['18262', '20333B', '22799', '32216V', '18263', '20571', '25602']);
  assert.equal(d.off.length, 4);
  assert.deepEqual(d.unread, []);
  assert.deepEqual(d.off[0], { code: '18093B', date_off: '11/11/2026', eta: 'ETA January', reason: 'Oversold' });
});

test('a fabric row with no full date off is shown as unread, not dropped', () => {
  const html = FABRICS.replace('11/19/2026', 'TBD');
  const d = readTurnedOffFabrics(html);
  assert.equal(d.off.length, 3);
  assert.deepEqual(d.unread, ['18261 | TBD | Mid December | Vendor Late']);
  const line = describeLists([{ key: 'fabrics_off', title: 'x', data: d }])[0];
  assert.equal(line.state, 'unread');
  assert.match(line.summary, /1 row couldn’t be read\./);
  assert.equal(line.lines.at(-1), 'Couldn’t read: 18261 | TBD | Mid December | Vendor Late');
});

test('dropped models are read by their column', () => {
  assert.deepEqual(readDroppedModels(DROPPED_MODELS).dropped, [
    { code: 'C30', kind: 'Chairs' }, { code: '9830/1', kind: 'Dining' }, { code: '1AI85', kind: 'Recliners' },
    { code: '4030', kind: 'Chairs' }, { code: '9830/2', kind: 'Dining' }, { code: '4L88', kind: 'Recliners' },
    { code: '9N44', kind: 'Recliners' },
  ]);
  assert.deepEqual(readDroppedModels(DROPPED_MODELS).unread, []);
});

test('dropped covers: whole series, then single colors', () => {
  const d = readDroppedCovers(DROPPED_COVERS);
  assert.deepEqual(d.series.map((c) => c.code), ['1825_U', '2008_', '4425_L']);
  assert.deepEqual(d.series[1], { code: '2008_', mill: 'True North', pattern: 'Griffin' });
  assert.deepEqual(d.colors, [
    { code: '18366KU', mill: 'Nicelink', pattern: 'San Diego/Chocolate' },
    { code: '41367BL', mill: 'Gobba Leather', pattern: 'San Diego/White' },
  ]);
  assert.deepEqual(d.unread, []);
});

test('a cover row missing a column is shown as unread', () => {
  const html = page('Dropped Covers High Point Fall 2026', paras([['SERIES', 'MILL', 'PATTERN'], ['1825_U', 'Nicelink', 'Urban'], ['2008_', 'Griffin']]));
  assert.deepEqual(readDroppedCovers(html).unread, ['2008_ | Griffin']);
});

test('a list whose layout changed says so instead of coming back empty', () => {
  assert.throws(() => readTurnedOffModels(page('Temporarily Turned Off Models', '<p>See attached.</p>')), /no MODEL column/);
  assert.throws(() => readTurnedOffFabrics(page('x', '<p>See attached.</p>')), /no covers/);
  assert.throws(() => readDroppedModels(page('x', table([['C30']]))), /no column names/);
  assert.throws(() => readDroppedCovers(page('x', '<p>See attached.</p>')), /no covers/);
});

test('describes each list in a line, with its codes grouped', () => {
  const [models, fabrics, dropped, covers] = describeLists([
    { key: 'models_off', title: 'Temporarily Turned Off Models', data: readTurnedOffModels(MODELS) },
    { key: 'fabrics_off', title: 'Temporarily Turned Off Fabric/Bundles', problem: 'Couldn’t read it: it has no covers in it.' },
    { key: 'models_dropped', title: 'Dropped Models High Point Fall 2026', data: readDroppedModels(DROPPED_MODELS) },
    { key: 'covers_dropped', title: null, missing: 'Best hasn’t posted one since the last Market.' },
  ]);
  assert.equal(models.summary, '12 models can’t be ordered.');
  assert.equal(models.lines[0], 'Mid December: 2908DW, 2958DW, 2968DW');
  assert.equal(models.lines.at(-1), 'No ETA: EBM35LLSC, S100CI4DW/E/HB, EBS23DWSCS1/ESCS1/HBSCS1, S35, EBS35SC, PILLOW 5D, EBPLW 6D');
  assert.equal(models.state, 'ok');
  assert.equal(fabrics.state, 'problem');
  assert.equal(dropped.title, 'Models dropped at High Point Fall 2026');
  assert.equal(dropped.lines[0], 'Chairs: C30, 4030');
  assert.deepEqual([covers.title, covers.state], ['Covers dropped at the last Market', 'missing']);
});

