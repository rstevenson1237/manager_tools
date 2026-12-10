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
const menu = () => g.maParseMenu_(parse(S.menuCsv())).items;
const guide = () => g.maParseGuidelinesWorkbook_(S.workbookSheets()).guidelines;
const audit = over => g.maBuildAudit_(Object.assign({ property: 'TST1', inventory: inv(), toast: toast(), menu: menu(), guidelines: guide() }, over || {}));
const names = (rows, f) => rows.map(f || (r => r.item)).sort();

/* ------------------------------------------------------------------ reading */
console.log('Menu audit: reading the files');

test('each export is recognised by its columns', () => {
  same([S.inventoryCsv(), S.toastCsv(), S.menuCsv(), 'a,b\n1,2\n'].map(t => g.maDetectPart_(parse(t))), ['inventory', 'toast', 'menu', null]);
});

test('Toast: archived items and modifiers are dropped as the file is read', () => {
  const t = g.maParseToast_(parse(S.toastCsv()));
  same([t.total, t.archived, t.modifiers, t.items.length], [23, 1, 1, 21]);
  assert.ok(!t.items.some(i => i.name === 'TEQ Alpha Blanco 2oz' || i.name === 'ADD SHOT'));
  same(t.items[0], { id: '1', name: 'TEQ Alpha Blanco', price: 12, created: '2025-02-10' });
});

test('Toast: a file read with the wrong encoding is pointed out', () => {
  const t = g.maParseToast_(parse(S.toastCsv([['1', 'TEQ Patr�n Silver', 20, '1/1/2025']])));
  assert.ok(/wrong encoding/.test(t.warnings[0]));
});

test('R365 menu items: the property prefix is found and removed; other locations are left out', () => {
  const m = g.maParseMenu_(parse(S.menuCsv()));
  same([m.prefix, m.items.length, m.items[0].name, m.items[0].recipe], ['Sample', 20, 'TEQ Alpha Blanco', 'MI TEQ Alpha Blanco 2oz']);
  assert.ok(/1 rows belong to another location/.test(m.warnings[0]));
  same(m.items.filter(i => i.name === 'TACO PLATE')[0].recipe, '');
});

test('inventory: cost, quantity, usage and categories', () => {
  const i = inv().filter(x => x.name === 'SCOTCH Used Untracked')[0];
  same([i.uom, i.cost, i.qty, i.used, i.theo, i.cat1, i.cat2], ['BTL (750 ML)', 50.8, 1, 2, 0, 'Liquor', 'Scotch']);
  assert.throws(() => g.maParseInventory_(parse('Item Name,Unit of Measure\nX,BTL\n')), /no cost column/);
});

test('names compare without accents, prefixes, punctuation and size', () => {
  same([g.maKey_('TEQ Tapatío Añejo'), g.maKey_("Tapatio Anejo"), g.maSplitSize_('TEQ X 1oz'), g.maSplitSize_('Y DOUBLE').size, g.maSplitSize_('Z').size],
    ['tapatio anejo', 'tapatio anejo', { base: 'TEQ X', size: 1 }, 'DOUBLE', null]);
  assert.ok(g.maLoose_('casa noble anejo marques', 'casa noble marques anejo'));
  assert.ok(g.maLoose_('cazcanes extra anejo 2019', 'cazcanes extra anejo'));
  assert.ok(!g.maLoose_('makers mark', 'makers mark 46'), '46 is part of the name, not a vintage');
  assert.ok(!g.maLoose_('patron silver', 'patron ahumado silver'));
});

/* ------------------------------------------------------------------ guidelines */
console.log('Menu audit: guidelines');

test('the workbook: settings, set prices, upcharges, units and the lists', () => {
  const r = g.maParseGuidelinesWorkbook_(S.workbookSheets());
  const G = r.guidelines;
  same([r.property, G.settings.pour, G.settings.cogs, G.settings.rail, G.settings.hvCost, G.settings.hvPct, G.settings.allocPct, G.settings.r365Prefix],
    ['Sample', 2, 0.17, 12, 25, 0.25, 0.15, 'Sample']);
  same(G.lists.set, { 'TEQ Set Anejo': 15, 'TEQ Old Stock': 7 });
  same(G.lists.upcharge, { 'Cocktail Upcharge': 3, 'Smoked Upcharge': 3 });
  same([G.lists.cocktail, G.lists.unit, Object.keys(G.lists.allocated), Object.keys(G.lists.ignore)],
    [{ 'Last Word': 18 }, { 'BTL (1 L)': 33.8, 'BTL (750 ML)': 25.4 }, ['BOUR Allocated 10yr'], ['CORD Ingredient Only']]);
  same([Object.keys(G.lists.d86), Object.keys(G.lists.dnu), Object.keys(G.lists.offer1), Object.keys(G.lists.offer3)],
    [['TEQ Old Stock'], ['GIN Do Not Use'], ['VODKA Missing Toast'], []]);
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

test('conflicting Toast entries: two live items for the same pour', () => {
  const c = audit().sections.conflict;
  same(c.map(x => [x.item, x.pour, x.differ, x.entries.map(e => e.name + ' $' + e.price + (e.keep ? ' keep' : ''))]),
    [['TEQ Alpha Blanco', '1 oz', true, ['TEQ Alpha Blanco 1oz $6 keep', 'Alpha Blanco 1oz $8']]]);
});

test('prices against the guidelines, liquor, wine and beer', () => {
  const p = audit().sections.price;
  same(p.map(x => x.toast + ' ' + x.price + '→' + x.target + ' ' + x.dir).sort(), [
    'Alpha Blanco 1oz 8→6 over', 'BTL Sample Lager 7→6 over', 'GL Sample Malbec 14→12 over',
    'SCOTCH Used Untracked 22→24 under', 'TEQ Alpha Reposado 20→24 under']);
  const r = p.filter(x => x.toast === 'TEQ Alpha Reposado')[0];
  same([r.pour, r.basis, r.unitCost, r.costLabel, Math.round(r.pourCost * 100)], ['2 oz', '17%', 2, 'oz', 20]);
  same(audit({ guidelines: Object.assign(guide(), { settings: Object.assign(guide().settings, { tolerance: 3 }) }) }).sections.price.length, 1, 'only the $4 gap at a $3 tolerance');
});

test('in inventory, not in Toast; with the Toast and R365 import rows', () => {
  const a = audit().sections.notInToast;
  same(names(a), ['SHERRY Cheap', 'TEQ Cazcanes Extra Anejo', 'TEQ Weird Unit', 'VODKA Missing Toast']);
  const v = a.filter(x => x.item === 'VODKA Missing Toast')[0];
  same(v.toastRows.map(r => [r.name, r.price, r.pos]), [['VODKA Missing Toast', 12, 'Missing Toast 2oz'], ['VODKA Missing Toast 1oz', 6, 'Missing Toast 1oz']]);
  same(v.miRows.map(r => r.name + ' | ' + r.recipe), ['Sample - VODKA Missing Toast | MI VODKA Missing Toast 2oz', 'Sample - VODKA Missing Toast 1oz | MI VODKA Missing Toast 1oz']);
  assert.ok(!a.some(x => x.item === 'CORD Ingredient Only'), 'the ignore list is left out');
});

test('in inventory, no recipe; live in Toast, no recipe', () => {
  const s = audit().sections;
  same(names(s.noRecipe), ['RUM No Recipe', 'SHERRY Cheap', 'TEQ Cazcanes Extra Anejo', 'TEQ Weird Unit', 'VODKA Missing Toast']);
  same(s.noRecipe.filter(x => x.sold).map(x => x.item), ['RUM No Recipe']);
  same(names(s.toastNoRecipe, r => r.toast + (r.sold ? ' sold' : ' never sold')), ['Cazcanes Extra Anejo 2019 1oz never sold', 'RUM No Recipe never sold']);
  same(s.toastNoRecipe.filter(x => x.toast === 'RUM No Recipe')[0].miRows[0].recipe, 'MI RUM No Recipe 2oz');
});

test('mapped to the wrong recipe: another product, or another size', () => {
  const r = audit().sections.recipeLink;
  same(r.map(x => x.toast + ': ' + x.problem + ' → ' + x.miRows[0].recipe), [
    'TEQ Alpha Reposado 1oz: wrong product → MI TEQ Alpha Reposado 1oz', 'TEQ Rail Blanco 1oz: wrong size → MI TEQ Rail Blanco 1oz']);
});

test('used, but nothing deducted it; cost and unit problems', () => {
  const s = audit().sections;
  same(s.noDepletion.map(x => [x.item, x.used, x.cost]), [['RUM No Recipe', 1, 33.8], ['SCOTCH Used Untracked', 2, 101.6]]);
  same(names(s.costUnit, r => r.item + ': ' + r.issue.split(' ')[0]), ['SHERRY Cheap: Cost', 'TEQ Weird Unit: Unit']);
});

test('property lists out of date', () => {
  same(names(audit().sections.lists, r => r.item + ': ' + r.issue), [
    'GIN Do Not Use: Marked do not use, but 2 on hand',
    'TEQ Old Stock: On the 86 list and sold through, but still live in Toast',
    'TEQ Set Anejo: Set price $15 an oz is now 27% pour cost ($4.00 an oz)']);
});

test('naming and price clean-up; food is left out', () => {
  const s = audit().sections;
  same(names(s.naming, r => r.toast + ': ' + r.issue.split(' ').slice(0, 3).join(' ')), [
    'Alpha Blanco 1oz: No category prefix', 'TEQ Alpha Blanco DOUBLE: DOUBLE is not', 'TEQ Set Anejo 1oz: No base price']);
  assert.ok(!JSON.stringify(s).includes('TACO PLATE'));
});

test('a close name is suggested, and counts once confirmed', () => {
  const s = audit().sections;
  same(s.suggest.map(x => [x.kind, x.name, x.item]), [['toast', 'Cazcanes Extra Anejo 2019 1oz', 'TEQ Cazcanes Extra Anejo']]);
  const c = audit({ matches: [{ kind: 'toast', name: 'Cazcanes Extra Anejo 2019 1oz', item: 'TEQ Cazcanes Extra Anejo' }] }).sections;
  same([c.suggest.length, c.notInToast.some(x => x.item === 'TEQ Cazcanes Extra Anejo'), c.toastNoRecipe.filter(x => x.toast.indexOf('Cazcanes') === 0)[0].item],
    [0, false, 'TEQ Cazcanes Extra Anejo']);
});

test('requests: followed from R365 to Toast to a recipe', () => {
  const r = audit({ requests: [
    { id: 'a', item: 'TEQ Brand New', status: 'Requested' }, { id: 'b', item: 'VODKA Missing Toast', status: 'Ordered' },
    { id: 'c', item: 'Rum no recipe', r365Name: 'RUM No Recipe', status: 'Ordered' }, { id: 'd', item: 'TEQ Alpha Blanco', status: 'Ordered' },
    { id: 'e', item: 'X', status: 'Declined' }] }).sections.requests;
  same(r.map(x => x.item + ': ' + x.stage), ['TEQ Brand New: not in R365 yet', 'VODKA Missing Toast: in R365, not in Toast',
    'Rum no recipe: in Toast, no recipe', 'TEQ Alpha Blanco: in Toast with a recipe']);
});

test('rows group by category in the R365 order', () => {
  same(g.maGroupRows_([{ group: 'Wine' }, { group: 'Mezcal' }, { group: 'Zz' }, { group: 'Tequila' }, { group: 'Not in inventory' }]).map(x => x.group),
    ['Tequila', 'Mezcal', 'Wine', 'Not in inventory', 'Zz']);
});

test('import files: Toast batch and R365 menu items', () => {
  const v = audit().sections.notInToast.filter(x => x.item === 'VODKA Missing Toast')[0];
  same(g.maToastBatchCsv_(v.toastRows).split('\r\n').slice(0, 2), ['Category 1,Category 2,Category 3,Name,Price,POS Name,Kitchen Name,Description,Calories,SKU,PLU',
    'Liquor,Vodka,,VODKA Missing Toast,12,Missing Toast 2oz,Missing Toast 2oz,,,,']);
  same(g.maMenuItemCsv_(v.miRows.concat(v.miRows)).split('\r\n').length, 4, 'header, two rows, no duplicates');
});

/* ------------------------------------------------------------------ change call-outs */
console.log('Menu audit: change call-outs');

test('inventory: new, gone, cost (with the guideline price) and unit changes', () => {
  const before = inv();
  const after = g.maParseInventory_(parse(S.inventoryCsv(S.INV.filter(r => r[0] !== 'TEQ Old Stock').map(r =>
    r[0] === 'TEQ Alpha Reposado' ? [r[0], r[1], 84.50, r[3], r[4], r[5], r[6], r[7]] :
    r[0] === 'TEQ Alpha Blanco' ? [r[0], 'BTL (750 ML)', r[2], 0, r[4], r[5], r[6], r[7]] : r).concat([['MEZCAL New One', 'BTL (750 ML)', 60, 2, 0, 0, 'Liquor', 'Mezcal']])))).items;
  same(g.maDiffInventory_(before, after, guide()).map(c => c.kind + ': ' + c.item + (c.detail ? ' (' + c.detail + ')' : '')), [
    'unit change: TEQ Alpha Blanco', 'sold through: TEQ Alpha Blanco', 'cost change: TEQ Alpha Reposado (Guideline 2 oz price $24 → $30)',
    'new product: MEZCAL New One (Liquor · Mezcal)', 'product gone: TEQ Old Stock (No longer in the R365 export)']);
  same(g.maDiffPart_('inventory', [], after, guide()).map(c => c.kind), ['first']);
});

test('Toast: new, archived, renamed and repriced (by Toast ID)', () => {
  const after = g.maParseToast_(parse(S.toastCsv(S.TOAST.filter(r => r[0] !== '12').map(r =>
    r[0] === '4' ? [r[0], r[1], 24, r[3]] : r[0] === '6' ? [r[0], 'TEQ Rail Blanco 2oz', r[2], r[3]] : r).concat([['30', 'TEQ Brand New', 15, '12/1/2026']])))).items;
  same(g.maDiffToast_(toast(), after).map(c => c.kind + ': ' + c.item + ' ' + c.before + '→' + c.after), [
    'price change: TEQ Alpha Reposado $20→$24', 'renamed: TEQ Rail Blanco 2oz TEQ Rail Blanco→TEQ Rail Blanco 2oz', 'new Toast item: TEQ Brand New →$15',
    'archived: TEQ Old Stock $14→']);
});

test('R365 menu items: recipes assigned, changed and removed', () => {
  const after = g.maParseMenu_(parse(S.menuCsv(S.MENU.map(r => r[0] === 'TEQ Alpha Reposado 1oz' ? [r[0], 'MI TEQ Alpha Reposado 1oz', r[2], r[3]]
    : r[0] === 'TEQ Old Stock' ? [r[0], '', r[2], r[3]] : r).concat([['RUM No Recipe', 'MI RUM No Recipe 2oz', 'Liquor', 'Rum']])))).items;
  same(g.maDiffMenu_(menu(), after).map(c => c.kind + ': ' + c.item), ['recipe changed: TEQ Alpha Reposado 1oz', 'recipe removed: TEQ Old Stock', 'recipe assigned: RUM No Recipe']);
});

/* ------------------------------------------------------------------ the endpoints */
console.log('Menu audit: endpoints (against the Apps Script stand-in)');

function app(user) {
  const ctx = vm.createContext({ console: console, Math: Math, JSON: JSON, Date: Date });
  mock.installGasMock(ctx, { user: 'robert.stevenson@atlasrestaurantgroup.com' });
  ['Parse.gs', 'Budget.gs', 'Analysis.gs', 'Store.gs', 'Review.gs', 'InventoryRules.gs', 'InventoryCheck.gs', 'MenuAudit.gs', 'Code.gs', 'Import.gs',
    'InventoryApi.gs', 'MenuAuditApi.gs'].forEach(f => {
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
  a.saveMenuGuidelines('TST1', guide(), 'Sample guidelines.xlsx');
  a.commitMenuUpload(S.inventoryCsv(), 'VarianceDetails.csv', 'TST1');
  a.commitMenuUpload(S.toastCsv(), 'MenuItem_Export.csv', 'TST1');
  a.commitMenuUpload(S.menuCsv(), 'MenuItems.csv', 'TST1');
  if (user) a.__setUser(user);
  return a;
};

test('setup adds the Bev tabs', () => {
  const n = app().dataSpreadsheet_().getSheets().map(s => s.getName());
  ['Bev Items', 'Bev Toast', 'Bev Menu Items', 'Bev Guidelines', 'Bev Parts', 'Bev Changes', 'Bev Requests', 'Bev Matches'].forEach(x => assert.ok(n.indexOf(x) !== -1, x));
});

test('upload: the preview writes nothing; saving keeps live Toast items only', () => {
  const a = app('rm@example.com');
  const ss = a.dataSpreadsheet_();
  const pv = a.previewMenuUpload(S.toastCsv(), 'MenuItem_Export.csv', 'TST1');
  same([pv.part, pv.rows, pv.extra.archived, pv.extra.modifiers, pv.changeCounts], ['toast', 21, 1, 1, { first: 1 }]);
  same(a.readDataRows_(ss, 'bevToast').length, 0);
  const res = a.commitMenuUpload(S.toastCsv(), 'MenuItem_Export.csv', 'TST1');
  same([res.part, res.rows], ['toast', 21]);
  same(a.readDataRows_(ss, 'bevToast').length, 21);
  assert.throws(() => a.previewMenuUpload('a,b\n1,2\n', 'x.csv', 'TST1'), /Not recognised/);
  assert.throws(() => a.previewMenuUpload(S.toastCsv(), 'x.csv', ''), /Choose the property/);
});

test('upload: replaces only that property and part, and records the changes', () => {
  const a = loaded();
  const ss = a.dataSpreadsheet_();
  a.commitMenuUpload(S.toastCsv(), 'other.csv', 'TST2');
  const changed = S.toastCsv(S.TOAST.map(r => r[0] === '4' ? [r[0], r[1], 24, r[3]] : r));
  const pv = a.previewMenuUpload(changed, 'MenuItem_Export_2.csv', 'TST1');
  same([pv.changeCounts, pv.onFile.file], [{ 'price change': 1 }, 'MenuItem_Export.csv']);
  a.commitMenuUpload(changed, 'MenuItem_Export_2.csv', 'TST1');
  same([a.readMenuPart_(ss, 'TST1', 'toast').length, a.readMenuPart_(ss, 'TST2', 'toast').length], [21, 21]);
  const rep = a.getMenuAuditReport('TST1');
  same(rep.changes.map(c => c.kind + ': ' + c.item), ['price change: TEQ Alpha Reposado']);
  same([rep.parts.toast.file, rep.missing, rep.guidelinesOnFile], ['MenuItem_Export_2.csv', [], true]);
  assert.ok(!rep.audit.sections.price.some(x => x.toast === 'TEQ Alpha Reposado'), 'repriced to the guideline');
});

test('report through the endpoint matches the engine', () => {
  const a = loaded('viewer@example.com');
  const r = a.getMenuAuditReport('TST1');
  same(r.audit.counts, audit().counts);
  same(a.getMenuAuditReport('TST2').audit, null);
  same(a.getMenuAuditHome().properties.filter(p => p.code === 'TST1')[0].parts.toast.file, 'MenuItem_Export.csv');
});

test('the R365 prefix is remembered from the menu items upload', () => {
  const a = app();
  a.commitMenuUpload(S.menuCsv(), 'MenuItems.csv', 'TST1');
  same(a.getMenuGuidelines('TST1').guidelines.settings.r365Prefix, 'Sample');
});

test('guidelines: saving records each change; saving again with nothing new records nothing', () => {
  const a = loaded();
  const G = a.getMenuGuidelines('TST1').guidelines;
  G.settings.rail = 14; G.lists.d86['RUM No Recipe'] = true;
  same(a.saveMenuGuidelines('TST1', G).changes, 2);
  same(a.saveMenuGuidelines('TST1', G).changes, 0);
  same(a.getMenuChanges('TST1').filter(c => c.part === 'guidelines').map(c => c.kind + ' ' + c.item), ['setting rail', 'added to 86 list RUM No Recipe']);
});

test('matches and requests', () => {
  const a = loaded('rm@example.com');
  a.confirmMenuMatch('TST1', 'toast', 'Cazcanes Extra Anejo 2019 1oz', 'TEQ Cazcanes Extra Anejo');
  same(a.getMenuAuditReport('TST1').audit.counts.suggest, 0);
  const q = a.saveMenuRequest({ property: 'TST1', item: 'VODKA Missing Toast', vendor: 'Sample Dist.', price: 30 });
  a.saveMenuRequest(Object.assign({}, q, { status: 'Ordered' }));
  const rep = a.getMenuAuditReport('TST1');
  same(rep.audit.sections.requests.map(x => x.status + ' ' + x.stage), ['Ordered in R365, not in Toast']);
  same(rep.changes.filter(c => c.part === 'requests').map(c => c.kind), ['new request', 'request ordered']);
  same(a.removeMenuRequest(q.id), { removed: true });
  assert.throws(() => a.saveMenuRequest({ property: 'TST1', item: '' }), /Name the product/);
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
