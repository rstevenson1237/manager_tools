/*
 * Tests for the beverage menu audit: MenuAudit.gs on its own, then the
 * endpoints (MenuAuditApi.gs with Code.gs, Store.gs …) against the in-memory
 * Apps Script stand-in. Run with:
 *   node pnl_tracker/tests/menu_audit_tests.js
 * (run_tests.js runs it too). All data is made up (menu_audit_sample.js).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const h = require('./harness');
const mock = require('./gas_mock');
const S = require('./menu_audit_sample');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n       ')); process.exitCode = 1; }
}
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);

const g = h.loadGs(['MenuAudit.gs']);
const parse = text => h.parseCsv(text.replace(/^﻿/, ''));
const inv = () => g.maParseInventory_(parse(S.inventoryCsv())).items;
const toast = () => g.maParseToast_(parse(S.toastCsv())).items;
const recipes = () => g.maParseMenu_(parse(S.menuCsv())).recipes;
const guide = () => g.maCleanGuidelines_(S.guidelines());
/** The list after all three uploads, as the sheet would hold it. */
const list = () => g.maApplyRecipes_(g.maApplyToast_(g.maApplyInventory_([], inv()).items, toast()).items, recipes()).items;
const audit = over => g.maBuildAudit_(Object.assign({ property: 'TST1', items: list(), guidelines: guide() }, over || {}));
const names = (rows, f) => rows.map(f || (r => r.item)).sort();
const flags = items => { const o = {}; items.forEach(i => { o[i.name] = i.recipe + '/' + i.toast + (i.price !== '' ? ' $' + i.price : ''); }); return o; };
const buttons = items => { const o = {}; items.forEach(i => { if (i.button) o[i.name] = i.button; }); return o; };

/* ------------------------------------------------------------------ reading */
console.log('Menu audit: reading the files');

test('each export is recognised by its columns', () => {
  same([S.inventoryCsv(), S.toastCsv(), S.menuCsv(), 'a,b\n1,2\n'].map(t => g.maDetectPart_(parse(t))), ['inventory', 'toast', 'menu', null]);
});

test('inventory: beverage items only, with cost, quantity and categories', () => {
  const p = g.maParseInventory_(parse(S.inventoryCsv()));
  same([p.items.length, p.skipped], [18, 2]);
  const i = p.items.filter(x => x.name === 'SCOTCH Used Untracked')[0];
  same(i, { name: 'SCOTCH Used Untracked', uom: 'BTL (750 ML)', cost: 50.8, qty: 1, cat1: 'Liquor', cat2: 'Scotch', cat3: '' });
  assert.throws(() => g.maParseInventory_(parse('Item Name,Unit of Measure\nX,BTL\n')), /no cost column/);
});

test('Toast: archived items and modifiers are dropped as the file is read', () => {
  const t = g.maParseToast_(parse(S.toastCsv()));
  same([t.total, t.archived, t.modifiers, t.items.length], [19, 1, 1, 17]);
  assert.ok(!t.items.some(i => i.name === 'VODKA Missing Toast' || i.name === 'ADD SHOT'));
  same(t.items[0], { name: 'TEQ Alpha Blanco', price: 12, created: '2025-02-10' });
  assert.ok(/wrong encoding/.test(g.maParseToast_(parse(S.toastCsv([['1', 'TEQ Patr�n Silver', 20, '1/1/2025']]))).warnings[0]));
});

test('R365 menu items: assigned recipes of this location only', () => {
  const m = g.maParseMenu_(parse(S.menuCsv()));
  same([m.prefix, m.recipes.length], ['Sample', 14]);
  assert.ok(m.recipes.indexOf('MI RUM No Recipe 2oz') === -1, 'another location');
  assert.ok(/1 rows belong to another location/.test(m.warnings[0]));
  same([g.maRecipeItemNames_('MI TEQ X 1oz'), g.maRecipeItemNames_('MI GL RED Y'), g.maRecipeItemNames_('MI DRAFT Z 16oz')],
    [['teq x'], ['gl red y', 'red y'], ['draft z']]);
});

/* ------------------------------------------------------------------ the list */
console.log('Menu audit: the list');

test('a first inventory: every item needs a recipe link and a Toast update', () => {
  const r = g.maApplyInventory_([], inv());
  same([r.items.length, r.added.length, r.dropped.length, r.kept], [18, 18, 0, 0]);
  same(r.items[0], Object.assign({}, inv()[0], { recipe: 'No', toast: 'Needs update', button: '', price: '', added: '' }), 'a first upload has no new products');
});

test('Toast: OK with its price when a live button has the exact name, otherwise Needs update', () => {
  const r = g.maApplyToast_(g.maApplyInventory_([], inv()).items, toast());
  same([r.ok, r.update.sort()], [12, ['CORD Ingredient Only', 'GIN Do Not Use', 'SHERRY Cheap', 'TEQ Cazcanes Extra Anejo', 'TEQ Weird Unit', 'VODKA Missing Toast']]);
  const f = flags(r.items);
  same([f['TEQ Alpha Blanco'], f['VODKA Missing Toast'], f['TEQ Cazcanes Extra Anejo'], f['RED Sample Malbec'], f['BEER Sample Lager']],
    ['No/OK $12', 'No/Needs update', 'No/Needs update', 'No/OK $50', 'No/OK $7'],
    'the newest of two same-named buttons; archived and other names do not count');
  same([buttons(r.items)['RED Sample Malbec'], buttons(r.items)['BEER Sample Lager'], buttons(r.items)['TEQ Alpha Blanco']], ['BTL RED Sample Malbec', 'BTL Sample Lager', 'TEQ Alpha Blanco']);
});

test('Toast names: liquor exact, wine BTL or GLS + the item, beer BTL or CAN without BEER', () => {
  const it = (name, cat1, cat2, uom) => ({ name: name, cat1: cat1, cat2: cat2 || '', uom: uom || '' });
  same([g.maToastNames_(it('TEQ X', 'Liquor')), g.maToastNames_(it('RED Y', 'Wine')), g.maToastNames_(it('BEER Z', 'Beer', 'Bottle or Can', 'BTL')),
    g.maToastNames_(it('DRAFT W', 'Beer', 'Draft', 'Keg 1/2 Barrel (15.5 GAL)'))].map(l => l.map(n => n.name + ' ' + n.fmt).join(', ')),
    ['TEQ X POUR', 'BTL RED Y BTL, GLS RED Y GL', 'BEER Z EACH, BTL Z EACH, CAN Z EACH', 'DRAFT W DRAFT, BTL DRAFT W EACH, CAN DRAFT W EACH']);
  const items = [it('RED Y', 'Wine', 'Spain', 'BTL (750 ML)'), it('BEER Z', 'Beer', 'Bottle or Can', 'CAN'), it('WHITE V', 'Wine'), it('TEQ X', 'Liquor')]
    .map(i => Object.assign(i, { cost: 15, qty: 1, recipe: 'Yes', toast: 'Needs update', button: '', price: '' }));
  const r = g.maApplyToast_(items, [{ name: 'GLS RED Y', price: 13 }, { name: 'CAN Z', price: 6 }, { name: 'WHITE V', price: 40 }, { name: 'teq  x', price: 12 }]);
  same(r.items.map(i => i.toast + ' ' + i.button + ' ' + i.price), ['OK GLS RED Y 13', 'OK CAN Z 6', 'Needs update  ', 'OK teq  x 12'], 'a wine named as the item alone does not count');
  same(g.maButtonPour_(r.items[0], guide().settings).label, '5 oz glass', 'a glass button is priced as a glass');
});

test('R365: linked when an assigned recipe is named for the item', () => {
  const r = g.maApplyRecipes_(g.maApplyInventory_([], inv()).items, recipes());
  same([r.linked, r.unlinked.sort()], [12, ['CORD Ingredient Only', 'RUM No Recipe', 'SHERRY Cheap', 'TEQ Cazcanes Extra Anejo', 'TEQ Weird Unit', 'VODKA Missing Toast']]);
  same(flags(r.items)['RED Sample Malbec'], 'Yes/Needs update', 'MI BTL RED … links the wine');
  same(g.maRecipeItemNames_('MI CAN Y'), ['can y', 'y']);
});

test('a new inventory keeps the flags of items still stocked', () => {
  const before = list();
  const next = g.maParseInventory_(parse(S.inventoryCsv(S.INV.filter(r => r[0] !== 'TEQ Old Stock').concat([['MEZCAL New One', 'BTL (750 ML)', 60, 2, 0, 0, 'Liquor', 'Mezcal']])))).items;
  const r = g.maApplyInventory_(before, next, '2026-12-01T10:00:00.000Z');
  same([r.added, r.dropped, r.kept], [['MEZCAL New One'], ['TEQ Old Stock'], 17]);
  const f = flags(r.items);
  same([f['TEQ Alpha Reposado'], f['MEZCAL New One']], ['Yes/OK $20', 'No/Needs update']);
  const added = n => r.items.filter(i => i.name === n)[0].added;
  same([added('MEZCAL New One'), added('TEQ Alpha Reposado')], ['2026-12-01T10:00:00.000Z', ''], 'only the new item is stamped');
  // The stamp stays with the item through the next upload.
  same(g.maApplyInventory_(r.items, next, '2027-01-01T10:00:00.000Z').items.filter(i => i.name === 'MEZCAL New One')[0].added, '2026-12-01T10:00:00.000Z');
});

test('list rows round-trip through the sheet', () => {
  const L = list();
  same(L.map(i => g.maItemFromRow_(g.maItemRow_('TST1', i))), L);
});

/* ------------------------------------------------------------------ guidelines */
console.log('Menu audit: guidelines');

test('guidelines: settings and lists, the rest from the defaults', () => {
  const G = guide();
  same([G.settings.pour, G.settings.cogs, G.settings.rail, G.settings.tolerance, G.settings.wineBtlPct, G.settings.r365Prefix], [2, 0.17, 12, 1, 0.3, 'Sample']);
  same([G.lists.set, Object.keys(G.lists.d86), G.lists.unit], [{ 'TEQ Set Anejo': 15, 'TEQ Old Stock': 7 }, ['TEQ Old Stock'], { 'BTL (1 L)': 33.8, 'BTL (750 ML)': 25.4 }]);
});

test('guidelines round-trip through sheet rows', () => {
  const G = guide();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(g.maGuidelinesFromRows_(g.maGuidelinesToRows_('TST1', G)))), JSON.parse(JSON.stringify(G)));
});

test('edited guidelines are checked', () => {
  assert.throws(() => g.maCleanGuidelines_({ settings: { cogs: 17 } }), /decimal between 0 and 1/);
  assert.throws(() => g.maCleanGuidelines_({ settings: { pour: 0 } }), /more than 0/);
  assert.throws(() => g.maCleanGuidelines_({ lists: { set: { 'TEQ X': 'abc' } } }), /needs a number/);
  same(g.maCleanGuidelines_({ settings: { pour: 1.5 }, lists: { d86: { ' TEQ X ': true } } }).lists.d86, { 'TEQ X': true });
});

test('guideline changes are listed', () => {
  const a = guide(), b = JSON.parse(JSON.stringify(a));
  b.settings.rail = 14; b.lists.set['TEQ Set Anejo'] = 16; delete b.lists.d86['TEQ Old Stock']; b.lists.dnu['RUM X'] = true;
  same(g.maDiffGuidelines_(a, b).map(c => c.kind + ': ' + c.item + ' ' + c.before + '→' + c.after),
    ['setting: rail 12→14', 'Set prices (per oz) changed: TEQ Set Anejo 15→16', 'removed from 86 list: TEQ Old Stock →', 'added to Do not use: RUM X →']);
});

/* ------------------------------------------------------------------ pricing */
console.log('Menu audit: pricing');

test('liquor: set price, allocated, high value, rail and 17%, in that order', () => {
  const G = guide(), I = {};
  inv().forEach(i => { I[i.name] = i; });
  const per = n => { const p = g.maLiquorPerOz_(I[n], G); return p.perOz + ' ' + p.basis; };
  same(['TEQ Set Anejo', 'BOUR Allocated 10yr', 'MEZCAL Grand Reserve', 'TEQ Rail Blanco', 'TEQ Alpha Blanco', 'TEQ Alpha Reposado'].map(per),
    ['15 set price', '20 allocated 15%', '200 high value 25%', '6 rail', '6 17%', '12 17%']);
  same(g.maGuidePrice_(I['TEQ Alpha Reposado'], { kind: 'liquor', fmt: 'POUR', oz: 3 }, G).price, 36, 'the pour is the price per oz times the oz');
  same(g.maLiquorPerOz_(I['TEQ Weird Unit'], G), null, 'no bottle size: no price');
});

test('wine and beer: bottle, glass, each and draft', () => {
  const G = guide(), I = {};
  inv().forEach(i => { I[i.name] = i; });
  same([g.maGuidePrice_(I['RED Sample Malbec'], { kind: 'wine', fmt: 'BTL' }, G).price, g.maGuidePrice_(I['RED Sample Malbec'], { kind: 'wine', fmt: 'GL', oz: 5 }, G).price,
    g.maGuidePrice_(I['BEER Sample Lager'], { kind: 'beer', fmt: 'EACH' }, G).price, g.maGuidePrice_(I['DRAFT Sample IPA'], { kind: 'beer', fmt: 'DRAFT', oz: 16 }, G).price],
    [50, 12, 6, 8]);
  same([g.maOzPerUnit_('Keg 1/2 Barrel (15.5 GAL)', {}), g.maOzPerUnit_('BTL (1.75 L)', {}), g.maOzPerUnit_('BTL', {}), g.maEachPerUnit_('Case (24 EA)')], [1984, 59.17, null, 24]);
});

/* ------------------------------------------------------------------ the checks */
console.log('Menu audit: the checks');

test('needs updating in Toast, with the Toast batch rows', () => {
  const a = audit().sections.toast;
  same(names(a), ['SHERRY Cheap', 'TEQ Cazcanes Extra Anejo', 'TEQ Weird Unit', 'VODKA Missing Toast'], 'the ignore, 86 and do-not-use lists are left out');
  const v = a.filter(x => x.item === 'VODKA Missing Toast')[0];
  same([v.target, v.pour, v.onHand], [12, '2 oz', true]);
  same(v.toastRows.map(r => [r.name, r.price, r.pos]), [['VODKA Missing Toast', 12, 'Missing Toast 2oz'], ['VODKA Missing Toast 1oz', 6, 'Missing Toast 1oz']]);
});

test('needs a recipe link, with the R365 menu item rows', () => {
  const a = audit().sections.recipe;
  same(names(a), ['RUM No Recipe', 'SHERRY Cheap', 'TEQ Cazcanes Extra Anejo', 'TEQ Weird Unit', 'VODKA Missing Toast']);
  same(a.filter(x => x.inToast).map(x => x.item), ['RUM No Recipe']);
  same(a.filter(x => x.item === 'VODKA Missing Toast')[0].miRows.map(r => r.name + ' | ' + r.recipe),
    ['Sample - VODKA Missing Toast | MI VODKA Missing Toast 2oz', 'Sample - VODKA Missing Toast 1oz | MI VODKA Missing Toast 1oz']);
});

test('the recorded Toast price against the guideline: liquor, wine and beer', () => {
  const p = audit().sections.price;
  same(p.map(x => x.item + ' ' + x.price + '→' + x.target + ' ' + x.dir).sort(), [
    'BEER Sample Lager 7→6 over', 'SCOTCH Used Untracked 22→24 under', 'TEQ Alpha Reposado 20→24 under']);
  const r = p.filter(x => x.item === 'TEQ Alpha Reposado')[0];
  same([r.pour, r.basis, r.unitCost, r.costLabel, Math.round(r.pourCost * 100)], ['2 oz', '17%', 2, 'oz', 20]);
  same(audit({ guidelines: Object.assign(guide(), { settings: Object.assign(guide().settings, { tolerance: 3 }) }) }).sections.price.map(x => x.item), ['TEQ Alpha Reposado'], 'only the $4 gap at a $3 tolerance');
});

test('cost and unit problems; property lists out of date', () => {
  const s = audit().sections;
  same(names(s.costUnit, r => r.item + ': ' + r.issue.split(' ')[0]), ['SHERRY Cheap: Cost', 'TEQ Weird Unit: Unit']);
  same(names(s.lists, r => r.item + ': ' + r.issue), [
    'GIN Do Not Use: Marked do not use, but 2 on hand',
    'TEQ Old Stock: On the 86 list and sold through, but still live in Toast',
    'TEQ Set Anejo: Set price $15 an oz is now 27% pour cost ($4.00 an oz)']);
});

test('new products: the items the latest inventory added, with where each has got', () => {
  const at = '2026-12-01T10:00:00.000Z';
  const stamp = { 'VODKA Missing Toast': at, 'RUM No Recipe': at, 'TEQ Alpha Blanco': at, 'TEQ Alpha Reposado': '2026-11-01T10:00:00.000Z' };
  const items = list().map(i => Object.assign({}, i, { added: stamp[i.name] || '' }));
  const r = audit({ items: items, inventoryAt: at }).sections.newProducts;
  same(r.map(x => x.item + ': ' + x.stage).sort(), ['RUM No Recipe: in Toast, no recipe', 'TEQ Alpha Blanco: in Toast with a recipe',
    'VODKA Missing Toast: not in Toast, no recipe']);
  same(audit({ items: items }).sections.newProducts, [], 'no inventory date, nothing called out');
});

test('totals; rows group by category in the R365 order', () => {
  same(audit().totals, { items: 18, value: maValue(), toastOk: 12, linked: 12 });
  same(g.maGroupRows_([{ group: 'Wine' }, { group: 'Mezcal' }, { group: 'Zz' }, { group: 'Tequila' }, { group: 'Not in inventory' }]).map(x => x.group),
    ['Tequila', 'Mezcal', 'Wine', 'Not in inventory', 'Zz']);
});
function maValue() { return Math.round(inv().reduce((t, i) => t + i.qty * i.cost, 0) * 100) / 100; }

test('import files: Toast batch and R365 menu items', () => {
  const s = audit().sections;
  const v = s.toast.filter(x => x.item === 'VODKA Missing Toast')[0], m = s.recipe.filter(x => x.item === 'VODKA Missing Toast')[0];
  same(g.maToastBatchCsv_(v.toastRows).split('\r\n').slice(0, 2), ['Category 1,Category 2,Category 3,Name,Price,POS Name,Kitchen Name,Description,Calories,SKU,PLU',
    'Liquor,Vodka,,VODKA Missing Toast,12,Missing Toast 2oz,Missing Toast 2oz,,,,']);
  same(g.maMenuItemCsv_(m.miRows.concat(m.miRows)).split('\r\n').length, 4, 'header, two rows, no duplicates');
});

/* ------------------------------------------------------------------ the endpoints */
console.log('Menu audit: endpoints (against the Apps Script stand-in)');

function app(user) {
  const ctx = vm.createContext({ console: console, Math: Math, JSON: JSON, Date: Date });
  mock.installGasMock(ctx, { user: 'robert.stevenson@atlasrestaurantgroup.com' });
  h.APP_FILES.forEach(f => {
    vm.runInContext(fs.readFileSync(path.join(h.ROOT, f), 'utf8'), ctx, { filename: f });
  });
  ctx.setup();
  const ss = ctx.dataSpreadsheet_();
  const cfg = ctx.readConfig_(ss);
  cfg.properties = [{ code: 'TST1', name: 'Sample Grill', active: true }, { code: 'TST2', name: 'Harbor House', active: true }];
  cfg.viewers = ['viewer@example.com'];
  cfg.inventory.reviewers = ['rm@example.com'];
  ctx.writeConfig_(ss, cfg);
  if (user) ctx.__setUser(user);
  return ctx;
}
const loaded = (user) => {
  const a = app();
  a.saveMenuGuidelines('TST1', guide(), 'edited in the app');
  a.commitMenuUpload(S.inventoryCsv(), 'VarianceDetails.csv', 'TST1');
  a.commitMenuUpload(S.toastCsv(), 'MenuItem_Export.csv', 'TST1');
  a.commitMenuUpload(S.menuCsv(), 'MenuItems.csv', 'TST1');
  if (user) a.__setUser(user);
  return a;
};

test('setup adds one items tab, plus guidelines', () => {
  const n = app().dataSpreadsheet_().getSheets().map(s => s.getName());
  ['Bev Audit', 'Bev Guidelines'].forEach(x => assert.ok(n.indexOf(x) !== -1, x));
  ['Bev Requests', 'Bev Items', 'Bev Toast', 'Bev Menu Items', 'Bev Parts', 'Bev Changes', 'Bev Matches'].forEach(x => assert.ok(n.indexOf(x) === -1, x));
});

test('upload: Toast and R365 need the inventory first; the preview writes nothing', () => {
  const a = app('rm@example.com');
  const ss = a.dataSpreadsheet_();
  const early = a.previewMenuUpload(S.toastCsv(), 'MenuItem_Export.csv', 'TST1');
  same([early.part, early.ready], ['toast', false]);
  assert.throws(() => a.commitMenuUpload(S.toastCsv(), 'MenuItem_Export.csv', 'TST1'), /save the inventory export first/);
  const pv = a.previewMenuUpload(S.inventoryCsv(), 'VarianceDetails.csv', 'TST1');
  same([pv.part, pv.rows, pv.summary.addedCount, pv.summary.skipped], ['inventory', 18, 18, 2]);
  same(a.readDataRows_(ss, 'bevAudit').length, 0);
  same(a.commitMenuUpload(S.inventoryCsv(), 'VarianceDetails.csv', 'TST1').summary, '18 new, 0 no longer stocked');
  same(a.readDataRows_(ss, 'bevAudit').length, 18);
  assert.throws(() => a.previewMenuUpload('a,b\n1,2\n', 'x.csv', 'TST1'), /Not recognised/);
  assert.throws(() => a.previewMenuUpload(S.toastCsv(), 'x.csv', ''), /Choose the property/);
});

test('upload: Toast and R365 only set the flags; one sheet holds everything', () => {
  const a = loaded();
  const ss = a.dataSpreadsheet_();
  same(a.readDataRows_(ss, 'bevAudit').length, 18, 'one row per beverage inventory item, no Toast or recipe rows');
  same(flags(a.readMenuItems_(ss, 'TST1')), flags(list()));
  const pv = a.previewMenuUpload(S.toastCsv(S.TOAST.map(r => r[0] === '4' ? [r[0], r[1], 24, r[3]] : r)), 'MenuItem_Export_2.csv', 'TST1');
  same([pv.summary.ok, pv.summary.changed, pv.onFile.file], [12, 1, 'MenuItem_Export.csv']);
  const h = a.getMenuAuditHome().properties.filter(p => p.code === 'TST1')[0];
  same([h.counts, h.parts.toast.summary, h.parts.menu.summary], [{ items: 18, toastOk: 12, linked: 12, newProducts: 0 }, '12 in Toast, 6 need updating', '12 linked, 6 need linking']);
});

test('upload: a new inventory keeps the flags; the report says when Toast is older', () => {
  const a = loaded();
  const t0 = Date.now(); while (Date.now() < t0 + 5) { /* the next upload gets a later timestamp */ }
  a.commitMenuUpload(S.inventoryCsv(S.INV.concat([['MEZCAL New One', 'BTL (750 ML)', 60, 2, 0, 0, 'Liquor', 'Mezcal']])), 'VarianceDetails_2.csv', 'TST1');
  const rep = a.getMenuAuditReport('TST1');
  same([rep.items.length, flags(rep.items)['TEQ Alpha Reposado'], flags(rep.items)['MEZCAL New One']], [19, 'Yes/OK $20', 'No/Needs update']);
  same(rep.stale, ['toast', 'menu']);
  same(rep.audit.sections.newProducts.map(x => x.item + ': ' + x.stage), ['MEZCAL New One: not in Toast, no recipe'], 'the new product is called out');
  same(rep.items.filter(i => i.name === 'MEZCAL New One')[0].added, rep.parts.inventory.at, 'stamped with the upload time');
  same(a.getMenuAuditHome().properties.filter(p => p.code === 'TST1')[0].counts.newProducts, 1);
});

test('report through the endpoint matches the engine', () => {
  const a = loaded('viewer@example.com');
  const r = a.getMenuAuditReport('TST1');
  same([r.audit.counts, r.missing], [audit().counts, []]);
  same(a.getMenuAuditReport('TST2').audit, null);
});

test('a flag set by hand', () => {
  const a = loaded('rm@example.com');
  a.setMenuItem('TST1', 'RUM No Recipe', { recipe: 'Yes' });
  a.setMenuItem('TST1', 'TEQ Alpha Reposado', { price: 24 });
  a.setMenuItem('TST1', 'SHERRY Cheap', { toast: 'OK', price: 9 });
  const f = flags(a.getMenuAuditReport('TST1').items);
  same([f['RUM No Recipe'], f['TEQ Alpha Reposado'], f['SHERRY Cheap']], ['Yes/OK $12', 'Yes/OK $24', 'No/OK $9']);
  same(flags([a.setMenuItem('TST1', 'SHERRY Cheap', { toast: 'Needs update' })])['SHERRY Cheap'], 'No/Needs update', 'no price without a button');
  assert.throws(() => a.setMenuItem('TST1', 'Nope', { recipe: 'Yes' }), /not in the inventory/);
  a.__setUser('viewer@example.com');
  assert.throws(() => a.setMenuItem('TST1', 'RUM No Recipe', { recipe: 'No' }), /administrator or an inventory reviewer/);
});

test('the R365 prefix is remembered from the menu items upload', () => {
  const a = app();
  a.commitMenuUpload(S.inventoryCsv(), 'VarianceDetails.csv', 'TST1');
  a.commitMenuUpload(S.menuCsv(), 'MenuItems.csv', 'TST1');
  same(a.getMenuGuidelines('TST1').guidelines.settings.r365Prefix, 'Sample');
});

test('guidelines: saving reports the changes; saving again with nothing new changes nothing', () => {
  const a = loaded();
  const G = a.getMenuGuidelines('TST1').guidelines;
  G.settings.rail = 14; G.lists.d86['RUM No Recipe'] = true;
  same(a.saveMenuGuidelines('TST1', G).changes, 2);
  same(a.saveMenuGuidelines('TST1', G).changes, 0);
  same(a.getMenuAuditReport('TST1').parts.guidelines.summary, '2 changes');
});

test('Monthly Facts keep a snapshot of the counts for this month', () => {
  const a = loaded('rm@example.com');
  const month = a.today_().slice(0, 7);
  const f = () => a.readFacts_(a.dataSpreadsheet_()).filter(x => x.property === 'TST1' && x.period === month)[0];
  same([f().menuItems, f().menuLinked, f().menuToast, f().menuPriceOff], [18, 12, 12, audit().counts.price]);
  a.setMenuItem('TST1', 'RUM No Recipe', { recipe: 'Yes' });
  same(f().menuLinked, 13, 'a flag set by hand updates it');
  a.__setUser('robert.stevenson@atlasrestaurantgroup.com');
  a.rebuildFacts();
  same(f().menuLinked, 13, 'kept when the facts are rebuilt');
});

test('access: viewers read, reviewers change', () => {
  const a = loaded();
  a.__setUser('viewer@example.com');
  assert.ok(a.getMenuAuditReport('TST1').audit);
  assert.throws(() => a.commitMenuUpload(S.toastCsv(), 'x.csv', 'TST1'), /administrator or an inventory reviewer/);
  assert.throws(() => a.saveMenuGuidelines('TST1', guide()), /administrator or an inventory reviewer/);
  a.__setUser('stranger@example.com');
  assert.throws(() => a.getMenuAuditHome(), /do not have access/);
});

console.log('\n' + passed + ' menu audit tests passed' + (process.exitCode ? ', some FAILED' : ''));
