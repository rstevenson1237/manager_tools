/*
 * Tests for the Wine List backend (every .gs file) against the in-memory Apps
 * Script stand-in from pnl_tracker/tests/gas_mock.js. Run with:
 *   node wine_list/tests/run_tests.js
 * All data is made up (sample.js). Dev-only: not part of the Apps Script deploy.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const mock = require('../../pnl_tracker/tests/gas_mock');
const sample = require('./sample');

const ROOT = path.join(__dirname, '..');
const ADMIN = 'robert.stevenson@atlasrestaurantgroup.com';
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n       ')); process.exitCode = 1; }
}
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);

/** A fresh backend with "Sample Grill" (gm@ admin, somm@ user) and "Harbor House" (other@ admin). */
function app() {
  const ctx = vm.createContext({ console, Math, JSON, Date });
  mock.installGasMock(ctx, { user: ADMIN });
  ['WineRules.gs', 'Code.gs', 'Import.gs', 'Print.gs'].forEach(f => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f }));
  ctx.HtmlService = { createHtmlOutputFromFile: f => ({ getContent: () => fs.readFileSync(path.join(ROOT, f + '.html'), 'utf8') }) };
  ctx.id = ctx.addProperty('Sample Grill').id;
  ctx.otherId = ctx.addProperty('Harbor House').id;
  ctx.saveSettings(ctx.id, { propertyAdmins: ['gm@example.com'], propertyUsers: ['somm@example.com'] });
  ctx.saveSettings(ctx.otherId, { propertyAdmins: ['other@example.com'], propertyUsers: [] });
  ctx.data = () => ctx.getWineListData(ctx.id);
  /** The preview of one file; throws its error. */
  ctx.preview = csv => { const p = ctx.previewUploads(ctx.id, [csv])[0]; if (p.error) throw new Error(p.error); return p; };
  ctx.wine = item => ctx.data().wines.filter(w => w.item === item)[0];
  ctx.sections = list => ctx.saveSections(ctx.id, list, ctx.data().sectionsSaved).sections;
  return ctx;
}
const S = (level, title, more) => Object.assign({ id: '', level, title, subtext: '', newPage: false, hidden: false }, more);
const BEAUJ = 'RED Test Beaujolais 2022', CHABLIS = 'WHITE Sample Chablis 2021';

console.log('Wine List: uploads');

test('inventory adds each wine once, as New, and leaves other items out', () => {
  const a = app();
  const pv = a.preview(sample.inventoryCsv());
  same([pv.kind, pv.rows, pv.updated, pv.added.length], ['inventory', 6, 0, 6]);
  assert.strictEqual(a.data().wines.length, 0, 'the preview writes nothing');
  a.commitUpload(a.id, sample.inventoryCsv(), 'dec.csv');
  const w = a.wine('RED Exemple Pauillac 2015');
  same([w.status, w.name, w.cost, w.count, w.uom, w.cat2], ['New', '', 1105.25, 2, 'BTL (750 ML)', 'Red']);
  same([a.data().uploads[0].last.file, a.data().uploads[0].last.by, a.data().uploads[1].last], ['dec.csv', ADMIN, null]);
});

test('the next inventory replaces every count and keeps what was typed', () => {
  const a = app();
  a.commitUpload(a.id, sample.inventoryCsv(), 'a.csv');
  a.saveWines(a.id, [{ item: BEAUJ, fields: { name: 'Morgon', price: 48, status: 'On list' } }, { item: CHABLIS, fields: { status: 'On list' } }]);
  const next = sample.inventoryCsv(sample.INV.filter(r => r[0] !== CHABLIS).map(r => r[0] === BEAUJ ? [r[0], r[1], 15, 6, r[4], r[5], r[6]] : r));
  same(a.preview(next).missing, [CHABLIS]);
  a.commitUpload(a.id, next, 'b.csv');
  const w = a.wine(BEAUJ);
  same([w.name, w.price, w.status, w.cost, w.count], ['Morgon', 48, 'On list', 15, 6]);
  assert.strictEqual(a.wine(CHABLIS).count, null, 'not in the file: no count, rather than zero');
});

test('purchases: the latest purchase counts, and a case price does not become the cost', () => {
  const a = app();
  a.commitUpload(a.id, sample.inventoryCsv(), 'inv.csv');
  same([a.preview(sample.purchasesCsv()).otherUnit, a.preview(sample.purchasesCsv()).added], [[CHABLIS], ['WHITE Muster Riesling 2023']]);
  assert.match(a.preview(sample.purchasesCsv()).warnings[0], /Split Case Fee.*charge/);
  a.commitUpload(a.id, sample.purchasesCsv(), 'buy.csv');
  const b = a.wine(BEAUJ), c = a.wine(CHABLIS);
  same([b.vendor, b.lastPurchase, b.cost, b.count], ['Example Wine Co', '2026-12-09', 16.5, 18]);
  same([c.vendor, c.lastPurchase, c.cost, c.uom], ['Example Wine Co', '2026-12-02', 24, 'BTL (750 ML)']);
  const old = sample.purchasesCsv([[BEAUJ, 'Wine', 'Long Ago', '1/2/2025', 'BTL (750 ML)', 9]]);
  assert.strictEqual(a.preview(old).older, 1);
  a.commitUpload(a.id, old, 'old.csv');
  same([a.wine(BEAUJ).vendor, a.wine(BEAUJ).cost], ['Example Wine Co', 16.5]);
});

test('Toast: live buttons set the Toast price, never the menu price', () => {
  const a = app();
  a.commitUpload(a.id, sample.inventoryCsv(), 'inv.csv');
  a.saveWines(a.id, [{ item: BEAUJ, fields: { price: 50 } }]);
  const pv = a.preview(sample.toastCsv());
  same([pv.kind, pv.updated, pv.unmatched, pv.warnings.length], ['toast', 4, ['Unknown Wine'], 1]);
  assert.match(pv.warnings[0], /\$62 and \$58\. \$62 is used/);
  a.commitUpload(a.id, sample.toastCsv(), 'toast.csv');
  same([a.wine('RED Exemple Pauillac 2015').toastPrice, a.wine('SPARK Maison Exemple Brut').toastPrice], [2400, 125], 'the exact name, and BTL before it');
  same([a.wine(BEAUJ).toastPrice, a.wine(BEAUJ).price, a.wine('RED Muestra Rioja 2017').toastPrice, a.wine(CHABLIS).toastPrice], [48, 50, 62, null]);
  a.commitUpload(a.id, sample.toastCsv([['BTL ' + CHABLIS, 80, '']]), 'toast2.csv');
  same([a.wine(BEAUJ).toastPrice, a.wine(CHABLIS).toastPrice], [null, 80], 'a button that is gone loses its price');
});

test('files chosen together build on each other, whatever their order', () => {
  const a = app();
  const [toast, buy, bad, inv, again] = a.previewUploads(a.id, [sample.toastCsv(), sample.purchasesCsv(), 'a,b\n1,2\n', sample.inventoryCsv(), sample.inventoryCsv()]);
  same([inv.added.length, buy.added.length, buy.updated, toast.updated, toast.wines], [6, 1, 2, 4, 7]);
  assert.match(bad.error, /not one of the three/);
  assert.match(again.error, /Another inventory file/);
  assert.strictEqual(a.data().wines.length, 0);
});

test('a file that is none of the three is refused', () => {
  const a = app();
  assert.throws(() => a.preview('Report,Date\nP&L,Oct\n'), /not one of the three reports/);
  assert.throws(() => a.preview(''), /not one of the three reports/);
  assert.throws(() => a.preview(sample.inventoryCsv(sample.INV.slice(-1))), /has no wine/);
});

console.log('Wine List: costs that look wrong');

const inv = (cost, count) => sample.inventoryCsv([[BEAUJ, 'BTL (750 ML)', cost, count == null ? 3 : count, 'Wine', '', '']]);

test('a cost that jumps like a case price is called out until it is corrected or confirmed', () => {
  const a = app(), issue = () => a.wine(BEAUJ).costIssue;
  a.commitUpload(a.id, inv(20), '1.csv');
  same([issue(), a.preview(inv(45)).costs], ['', []]);
  assert.match(a.preview(inv(240)).costs[0], /Beaujolais 2022: Cost went from \$20 to \$240 \(×12\)\. Looks like a case price/);
  const buy = sample.purchasesCsv([[BEAUJ, 'Wine', 'V', '12/2/2026', 'BTL (750 ML)', 240]]);
  assert.strictEqual(a.preview(buy).costs.length, 1, 'purchases too');
  a.commitUpload(a.id, inv(240), '2.csv');
  a.commitUpload(a.id, inv(236), '3.csv');
  assert.match(issue(), /from \$20 to \$236/, 'still compared with the last good cost');
  a.commitUpload(a.id, inv(21), '4.csv');
  assert.strictEqual(issue(), '');
  a.commitUpload(a.id, inv(3.5), '5.csv');
  assert.match(issue(), /÷6\.0\)\. Looks like a bottle price split as a case of 6/);
  a.__setUser('somm@example.com');
  assert.throws(() => a.confirmCost(a.id, BEAUJ, 21), /changed since/);
  same(a.confirmCost(a.id, BEAUJ, 3.5).map(r => r.costIssue), ['']);
  a.__setUser(ADMIN);
  a.commitUpload(a.id, inv(3.6), '6.csv');
  assert.strictEqual(issue(), '');
  a.commitUpload(a.id, inv(0), '7.csv');
  assert.match(issue(), /Counted 3 but the cost is \$0 \(was \$3\.60\)/);
});

test('a cost that does not fit the price is called out, and its correction is not', () => {
  const a = app();
  a.commitUpload(a.id, inv(248.04), '1.csv');
  assert.strictEqual(a.wine(BEAUJ).costIssue, '', 'no price yet');
  const price = p => a.saveWines(a.id, [{ item: BEAUJ, fields: { price: p } }]).results[0].costIssue;
  assert.match(price(135), /\$248\.04 is above the \$135 menu price/);
  assert.match(price(300), /83% of/);
  assert.match(price(2500), /very low/);
  price(135);
  a.commitUpload(a.id, inv(20.67), '2.csv');
  assert.strictEqual(a.wine(BEAUJ).costIssue, '');
  a.commitUpload(a.id, inv(100), '3.csv');
  a.confirmCost(a.id, BEAUJ, 100);
  a.commitUpload(a.id, inv(104), '4.csv');
  assert.strictEqual(a.wine(BEAUJ).costIssue, '', 'confirmed, and hardly moved since');
});

console.log('Wine List: several vintages of one item');

test('another vintage has its own list fields and shares what reports say', () => {
  const a = app();
  a.commitUpload(a.id, sample.inventoryCsv(), 'inv.csv');
  a.saveWines(a.id, [{ item: BEAUJ, fields: { price: 50, name: 'Morgon', vintage: '2021', status: 'On list' } }]);
  a.__setUser('somm@example.com');
  const w = a.addVintage(a.id, BEAUJ);
  same([w.item, w.r365, w.name, w.price, w.status, w.count], [BEAUJ + ' (2)', BEAUJ, 'Morgon', null, 'On list', a.wine(BEAUJ).count]);
  assert.strictEqual(a.addVintage(a.id, w.item).item, BEAUJ + ' (3)');
  a.__setUser(ADMIN);
  const pv = a.preview(inv(15, 7));
  same([pv.updated, pv.added, pv.missing], [1, [], []]);
  a.commitUpload(a.id, inv(15, 7), 'b.csv');
  a.commitUpload(a.id, sample.toastCsv([['BTL ' + BEAUJ, 60, '']]), 't.csv');
  same([a.wine(w.item).cost, a.wine(w.item).count, a.wine(w.item).toastPrice, a.wine(BEAUJ).price], [15, 7, 60, 50]);
  a.deleteWines(a.id, [BEAUJ]);
  assert.strictEqual(a.preview(inv(15, 7)).added.length, 0);
});

console.log('Wine List: linking to Toast buttons');

test('a wine named differently in Toast gets suggestions: right size, right vintage, not already taken', () => {
  const a = app();
  const names = ['Pauillac Château Exemple 2015', 'Pauillac Château Exemple 2016', 'Pauillac Château Exemple 2015 1.5L', 'Rioja Muestra', 'BTL ' + BEAUJ, 'Beaujolais Test 3oz'];
  a.commitUpload(a.id, sample.inventoryCsv([['PAUILLAC Exemple 15', 'BTL (750 ML)', 90, 1, 'Wine', '', ''], ['PAUILLAC Exemple 15 1.5 L', 'BTL (1.5 L)', 190, 1, 'Wine', '', ''],
    ['RIOJA Muestra 2017', 'BTL (750 ML)', 20, 1, 'Wine', '', ''], ['RIOJA Muestra 2018', 'BTL (750 ML)', 20, 1, 'Wine', '', ''], [BEAUJ, 'BTL (750 ML)', 14, 1, 'Wine', '', '']]), 'inv.csv');
  same(a.getToastSuggestions(a.id), { suggestions: {}, buttons: [] }, 'before any Toast upload');
  a.commitUpload(a.id, sample.toastCsv(names.map((n, i) => [n, 100 + i, '1/1/2025'])), 'toast.csv');
  const s = a.getToastSuggestions(a.id).suggestions;
  same(Object.keys(s).map(k => [k, s[k].map(x => x.name)]), [['PAUILLAC Exemple 15', [names[0]]], ['PAUILLAC Exemple 15 1.5 L', [names[2]]], ['RIOJA Muestra 2017', [names[3]]], ['RIOJA Muestra 2018', [names[3]]]]);
  same([s['RIOJA Muestra 2017'][0].close, s['RIOJA Muestra 2018'][0].close], [true, false], 'one button is a clear match for one wine only');
});

test('a link sets the price at once, survives the next upload, and can be taken away', () => {
  const a = app(), C = 'Chablis Sample Domaine 2021';
  a.commitUpload(a.id, sample.inventoryCsv(), 'inv.csv');
  a.commitUpload(a.id, sample.toastCsv([[C, 85, '']]), 't1.csv');
  assert.strictEqual(a.wine(CHABLIS).toastPrice, null);
  a.__setUser('somm@example.com');
  same(a.saveToastLinks(a.id, [{ item: CHABLIS, button: C.toLowerCase() }]), [{ item: CHABLIS, toastName: C, toastPrice: 85, costIssue: '' }]);
  assert.throws(() => a.saveToastLinks(a.id, [{ item: CHABLIS, button: 'Nope' }]), /no live button/);
  a.__setUser(ADMIN);
  a.commitUpload(a.id, sample.toastCsv([[C, 90, '']]), 't2.csv');
  same([a.wine(CHABLIS).toastPrice, a.wine(CHABLIS).price], [90, null]);
  a.commitUpload(a.id, sample.toastCsv([['BTL ' + CHABLIS, 70, '']]), 't3.csv');
  same([a.wine(CHABLIS).toastPrice, a.wine(CHABLIS).toastName], [null, C], 'the linked button is gone: no price, and the link stays visible');
  same(a.saveToastLinks(a.id, [{ item: CHABLIS, button: '' }]), [{ item: CHABLIS, toastName: '', toastPrice: 70, costIssue: '' }]);
});

console.log('Wine List: editing');

test('edits change only the fields given; a bad one does not stop the others', () => {
  const a = app();
  a.commitUpload(a.id, sample.inventoryCsv(), 'inv.csv');
  a.saveWines(a.id, [{ item: BEAUJ, fields: { bin: '012', vintage: '2022' } }]);
  a.__setUser('somm@example.com');
  const r = a.saveWines(a.id, [{ item: BEAUJ, fields: { price: '1,250.50' } }, { item: CHABLIS, fields: { price: -1 } }, { item: 'Gone', fields: { bin: 'x' } },
    { item: CHABLIS, fields: { cost: 1 } }, { item: CHABLIS, fields: { status: 'Maybe' } }, { item: CHABLIS, fields: { section: 'nope' } }, { item: CHABLIS, fields: { par: 'six' } }]).results;
  same(r.map(x => x.ok), [true, false, false, false, false, false, false]);
  const w = a.wine(BEAUJ);
  same([w.bin, w.price, w.editedBy], ['012', 1250.5, 'somm@example.com']);
  a.saveWines(a.id, [{ item: BEAUJ, fields: { price: null } }]);
  assert.strictEqual(a.wine(BEAUJ).price, null);
});

test('a wine added by hand is found by the next upload', () => {
  const a = app();
  assert.strictEqual(a.addWine(a.id, '  ' + BEAUJ + ' ').status, 'New');
  assert.throws(() => a.addWine(a.id, BEAUJ.toLowerCase()), /already in the list/);
  assert.strictEqual(a.preview(sample.inventoryCsv()).updated, 1);
});

test('sections keep their wines when renamed and moved; a deleted one lets them go', () => {
  const a = app();
  a.commitUpload(a.id, sample.inventoryCsv(), 'inv.csv');
  const [red, france, white] = a.sections([S(1, 'Red', { newPage: true }), S(2, 'France'), S(1, 'White')]);
  a.saveWines(a.id, [{ item: BEAUJ, fields: { section: france.id } }, { item: CHABLIS, fields: { section: white.id } }]);
  a.sections([white, red, Object.assign({}, france, { title: 'French Reds' })]);
  same(a.data().sections.map(s => [s.id, s.title, s.newPage]), [[white.id, 'White', false], [red.id, 'Red', true], [france.id, 'French Reds', false]]);
  same([a.wine(BEAUJ).section, a.wine(CHABLIS).section], [france.id, white.id]);
  a.sections([red, france]);
  same([a.wine(BEAUJ).section, a.wine(CHABLIS).section], [france.id, '']);
  assert.throws(() => a.sections([S(1, ' ')]), /no title/);
  assert.throws(() => a.sections([S(7, 'Odd')]), /no heading level/);
});

test('sections changed by someone else are not overwritten', () => {
  const a = app();
  a.saveSections(a.id, [S(1, 'Red')], '');
  assert.throws(() => a.saveSections(a.id, [S(1, 'White')], ''), /Someone else changed the sections/);
  same(a.data().sections.map(s => s.title), ['Red']);
});

test('deleting leaves no stray rows behind', () => {
  const a = app();
  a.commitUpload(a.id, sample.inventoryCsv(), 'inv.csv');
  assert.strictEqual(a.deleteWines(a.id, [BEAUJ, CHABLIS, 'Gone']).deleted, 2);
  same([a.data().wines.length, a.getSpreadsheetForProperty_(a.id).getSheetByName('Wine List').getLastRow()], [4, 5]);
});

console.log('Wine List: the old spreadsheet');

function withOld(a) {
  const old = a.SpreadsheetApp.create();
  [['List', sample.OLD_LIST], ['Sections', sample.OLD_SECTIONS]].forEach(([name, v]) => old.insertSheet(name).getRange(1, 1, v.length, v[0].length).setValues(v));
  return 'https://docs.google.com/spreadsheets/d/' + old.getId() + '/edit#gid=0';
}

test('wines, sections and statuses come over, by title when a code is stale', () => {
  const a = app(), link = withOld(a);
  const pv = a.previewOldWorkbook(a.id, link);
  same([pv.wines, pv.sections, pv.onList, pv.offList, pv.isNew, pv.replacesWines], [7, 7, 5, 1, 1, 0]);
  same(pv.warnings.map(w => /Odd|heading|Portugal|separate vintages|left out|NewPrice/.exec(w)[0]), ['Odd', 'heading', 'Portugal', 'separate vintages', 'left out', 'NewPrice']);
  a.commitOldWorkbook(a.id, link);
  const d = a.data(), title = item => (d.sections.filter(s => s.id === a.wine(item).section)[0] || {}).title;
  same(['SPARK Maison Exemple Brut', 'RED Exemple Pauillac 2015', BEAUJ, 'RED Muestra Rioja 2017'].map(title), ['Champagne', 'Bordeaux', 'Beaujolais', null]);
  same(d.sections.map(s => [s.level, s.newPage, s.hidden]).slice(0, 3).concat([[d.sections[6].title, d.sections[6].hidden]]), [[1, true, false], [3, false, false], [1, true, false], ['Spain', true]]);
  const w = a.wine('SPARK Maison Exemple Brut'), off = a.wine('RED Old Stock 2009');
  same([w.name, w.vintage, w.bin, w.price, w.par, w.storage, w.lastPurchase, w.status], ['Maison Exemple, Brut', 'NV', '012', 125, 6, 'Cellar A', '2026-11-05', 'On list']);
  same([off.status, off.notes, a.wine(CHABLIS).status, a.wine('RED Exemple Pauillac 2015').vendor], ['Off list', '86 until spring', 'New', '']);
});

test('only a global admin can name a spreadsheet to read', () => {
  const a = app(), link = withOld(a);
  a.__setUser('gm@example.com');
  assert.throws(() => a.previewOldWorkbook(a.id, link), /Global administrator/);
  assert.throws(() => a.commitOldWorkbook(a.id, link), /Global administrator/);
});

console.log('Wine List: print');

/** Print data from short rows: section [id, level, title, more], wine [item, section, name, more]. */
function printed(a, sections, wines, order) {
  return a.wlPrintList_(sections.map(s => S(s[1], s[2], Object.assign({ id: s[0] }, s[3]))),
    wines.map(w => Object.assign({ item: w[0], section: w[1], name: w[2], status: 'On list', vintage: '', bin: '', price: 50 }, w[3])), order);
}

test('the printed list follows the outline and leaves out what is off, unnamed, unplaced, hidden or empty', () => {
  const r = printed(app(), [['a', 1, 'Red'], ['b', 2, 'France', { subtext: 'mostly south', newPage: true }], ['c', 3, 'Empty'], ['d', 2, 'Spain', { hidden: true }], ['e', 3, 'Rioja'], ['f', 1, 'Dessert', { newPage: true }], ['g', 1, 'Port']],
    [['1', 'b', 'Morgon', { vintage: '2022', bin: '12' }], ['2', 'b', 'Cahors 2020', { vintage: '2020', price: null }], ['3', 'b', 'Off', { status: 'Off list' }], ['4', 'e', 'In hidden'],
      ['5', 'b', ''], ['6', '', 'Nowhere'], ['7', 'gone', 'Lost'], ['8', 'g', 'Tawny']]);
  same(r.items, [{ h: 1, t: 'Red', s: '', page: false }, { h: 2, t: 'France', s: 'mostly south', page: true }, { n: 'Cahors 2020', b: '', p: null }, { n: 'Morgon 2022', b: '12', p: 50 },
    { h: 1, t: 'Port', s: '', page: true }, { n: 'Tawny', b: '', p: 50 }]);
  same(r.left, { noName: ['5'], noSection: ['6', '7'], hidden: ['4'] });
});

test('wines print by name, price or bin; blanks last, and numbers as numbers', () => {
  const a = app(), names = order => printed(a, [['a', 1, 'Red']], [['1', 'a', 'B', { price: 90, bin: '9' }], ['2', 'a', 'A', { price: null, bin: '' }], ['3', 'a', 'C', { price: 40, bin: '100' }]], order).items.slice(1).map(x => x.n).join('');
  same(['name', 'price', 'bin', 'other'].map(names), ['ABC', 'CBA', 'BCA', 'ABC']);
});

test('a design is kept whole in the workbook, replaced by a shorter one, and removed', () => {
  const a = app(), sheet = () => a.getSpreadsheetForProperty_(a.id).getSheetByName('_Print Design');
  const design = css => ({ format: 1, name: 'Sample', paper: { width: 576, height: 936 }, css, art: { x: 'data:image/png;base64,AAAA' }, money: '1025' });
  assert.strictEqual(a.getPrintSetup(a.id).design, null);
  assert.match(a.getPrintSetup(a.id).page, /function layOut/);
  const long = design('=é "123" 😀 '.repeat(12000));
  a.savePrintDesign(a.id, '\uFEFF' + JSON.stringify(long));
  same(a.getPrintSetup(a.id).design.css, long.css);
  assert.ok(sheet().isSheetHidden() && sheet().getLastRow() > 2 && sheet()._data().every(r => r[0].length < 50000));
  a.savePrintDesign(a.id, JSON.stringify(design('.page{}')));
  same([a.getPrintSetup(a.id).design.css, sheet().getLastRow()], ['.page{}', 1]);
  [['nonsense', /not a print design/], ['{"format":2}', /not a print design/], [JSON.stringify(Object.assign(design(''), { paper: {} })), /paper size/],
    [JSON.stringify(Object.assign(design(''), { art: { x: 'https://example.com/x.png' } })), /picture "x"/]].forEach(c => assert.throws(() => a.savePrintDesign(a.id, c[0]), c[1]));
  same(a.getPrintSetup(a.id).design.css, '.page{}', 'a refused file changes nothing');
  a.savePrintDesign(a.id, '');
  same([a.getPrintSetup(a.id).design, sheet()], [null, null]);
});

test('anyone with access prints; only admins change the design and the order kept for the property', () => {
  const a = app();
  a.__setUser('gm@example.com');
  assert.strictEqual(a.savePrintOrder(a.id, 'bin'), 'bin');
  same(a.getSettings(a.id).propertyAdmins, ['gm@example.com'], 'the other settings stay');
  a.__setUser('somm@example.com');
  same([a.getPrintList(a.id).order, a.getPrintList(a.id, 'price').order, a.getPrintSetup(a.id).design], ['bin', 'price', null]);
  [() => a.savePrintDesign(a.id, ''), () => a.savePrintOrder(a.id, 'name')].forEach(f => assert.throws(f, /administrator access required/i));
  a.__setUser('other@example.com');
  [() => a.getPrintSetup(a.id), () => a.getPrintList(a.id), () => a.savePrintDesign(a.id, ''), () => a.savePrintOrder(a.id, 'name')].forEach(f => assert.throws(f, /do not have access|Access denied/));
});

test('sections go five levels deep', () => {
  const a = app();
  same(a.sections([1, 2, 3, 4, 5].map(n => S(n, 'Level ' + n))).map(s => s.level), [1, 2, 3, 4, 5]);
  assert.throws(() => a.sections([S(6, 'Too deep')]));
});

console.log('Wine List: access');

test('users edit wines; only admins upload, delete, and change sections and settings', () => {
  const a = app();
  a.commitUpload(a.id, sample.inventoryCsv(), 'inv.csv');
  const adminOnly = [() => a.preview(sample.inventoryCsv()), () => a.commitUpload(a.id, sample.inventoryCsv(), 'x'), () => a.deleteWines(a.id, [BEAUJ]),
    () => a.saveSections(a.id, [], ''), () => a.getSettings(a.id), () => a.saveSettings(a.id, {}), () => a.getGlobalAdmins()];
  a.__setUser('somm@example.com');
  same([a.getBootstrap().properties, a.data().session.isAdmin], [[{ id: a.id, name: 'Sample Grill', role: 'user' }], false]);
  assert.ok(a.saveWines(a.id, [{ item: BEAUJ, fields: { bin: '7' } }]).results[0].ok);
  adminOnly.forEach(f => assert.throws(f, /administrator access required/i));
  ['other@example.com', 'stranger@example.com', ''].forEach(user => {
    a.__setUser(user);
    [a.data, () => a.saveWines(a.id, []), () => a.getToastSuggestions(a.id), () => a.saveToastLinks(a.id, []), () => a.addWine(a.id, 'X'), () => a.addVintage(a.id, BEAUJ), () => a.confirmCost(a.id, BEAUJ, 1)].concat(adminOnly.slice(0, 6)).forEach(f => assert.throws(f, /do not have access|Access denied/));
  });
});

test('the access code is the inventory audit\'s, unchanged', () => {
  const block = dir => {
    const s = fs.readFileSync(path.join(ROOT, '..', dir, 'Code.gs'), 'utf8');
    return s.slice(s.indexOf('ADMIN / AUTH */'), s.indexOf('return list;\n}', s.indexOf('function saveGlobalAdmins(')));
  };
  assert.ok(block('wine_list').length > 2000);
  assert.strictEqual(block('wine_list'), block('inventory_audit'));
});

test('adopting a workbook leaves its own sheets alone', () => {
  const a = app();
  const ss = a.SpreadsheetApp.create();
  ss.getSheetByName('Sheet1').getRange(1, 1).setValue('mine');
  a.addExistingProperty('Adopted', ss.getId());
  same(ss.getSheets().map(s => s.getName()), ['Sheet1', 'Wine List', 'List Sections', '_Config']);
});

console.log('\n' + passed + ' passed');
