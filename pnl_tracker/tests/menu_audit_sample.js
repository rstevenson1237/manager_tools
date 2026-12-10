/*
 * Made-up exports for the menu audit tests: an R365 Variance Details
 * inventory, a Toast Menu Item Export, an R365 Menu Items export and the
 * values of a Liquor Cost Guidelines workbook. Every check and call-out has
 * at least one item here. Nothing is real.
 */
const csv = rows => rows.map(r => r.map(v => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}).join(',')).join('\n') + '\n';

const INV_HEAD = ['Item Name', 'Unit of Measure', 'Current $ Cost', 'Date Last Counted', 'Previous Qty', 'Purchases', 'Transfers', 'Current Qty',
  'Actual', 'Theoretical', 'Waste', 'Variance', 'UnExp Var', 'Efficiency', 'Item Category 1', 'Item Category 2', 'Item Category 3'];
/** [name, unit, cost, qty, used, theoretical, cat1, cat2] */
const INV = [
  ['TEQ Alpha Blanco', 'BTL (1 L)', 33.80, 3, 1, 1, 'Liquor', 'Tequila'],          // $1.00/oz: 17% → $6/oz, the rail is $6/oz too
  ['TEQ Alpha Reposado', 'BTL (1 L)', 67.60, 2, 1, 1, 'Liquor', 'Tequila'],        // $2.00/oz → $12/oz
  ['TEQ Rail Blanco', 'BTL (1 L)', 16.90, 5, 1, 1, 'Liquor', 'Tequila'],           // $0.50/oz → $3/oz, under the rail: $6/oz
  ['MEZCAL Grand Reserve', 'BTL (750 ML)', 762, 1, 0, 0, 'Liquor', 'Mezcal'],      // $30/oz, high value: 30/25% = 120 → $200/oz
  ['BOUR Allocated 10yr', 'BTL (750 ML)', 76.20, 1, 0, 0, 'Liquor', 'Bourbon'],    // $3/oz, allocated: 3/15% → $20/oz
  ['TEQ Set Anejo', 'BTL (1 L)', 135.20, 1, 0, 0, 'Liquor', 'Tequila'],            // $4/oz; set price $15/oz is 27% pour cost
  ['CORD Ingredient Only', 'BTL (1 L)', 20, 2, 0.5, 0, 'Liquor', 'Cordial'],       // ignore list
  ['TEQ Old Stock', 'BTL (1 L)', 40, 0, 0, 0, 'Liquor', 'Tequila'],                // 86 list, sold through, still in Toast
  ['GIN Do Not Use', 'BTL (1 L)', 30, 2, 0, 0, 'Liquor', 'Gin'],                   // do not use, still on hand
  ['VODKA Missing Toast', 'BTL (1 L)', 33.80, 4, 0, 0, 'Liquor', 'Vodka'],         // not in Toast, no recipe, 1 oz offered
  ['RUM No Recipe', 'BTL (1 L)', 33.80, 2, 1, 0, 'Liquor', 'Rum'],                 // in Toast, no recipe, never sold
  ['SCOTCH Used Untracked', 'BTL (750 ML)', 50.80, 1, 2, 0, 'Liquor', 'Scotch'],   // used 2, nothing deducted
  ['TEQ Cazcanes Extra Anejo', 'BTL (750 ML)', 101.60, 1, 0, 0, 'Liquor', 'Tequila'], // Toast name is close: a suggestion
  ['SHERRY Cheap', 'BTL (1 L)', 1, 3, 0, 0, 'Liquor', 'Sherry'],                   // cost too low
  ['TEQ Weird Unit', 'BTL', 30, 1, 0, 0, 'Liquor', 'Tequila'],                     // unit with no size
  ['RED Sample Malbec', 'BTL (750 ML)', 15, 12, 0, 0, 'Wine', 'Argentina'],        // bottle 30% → $50; 5 oz glass 25% → $12
  ['BEER Sample Lager', 'BTL', 1.50, 48, 0, 0, 'Beer', 'Bottle or Can'],          // each 25% → $6
  ['DRAFT Sample IPA', 'Keg 1/2 Barrel (15.5 GAL)', 198.40, 1, 0, 0, 'Beer', 'Draft'], // $0.10/oz: 16 oz at 22% → $8
  ['BARMIX Lime', 'Cont- (1 KG)', 10, 3, 0, 0, 'Liquor', 'Bar Consumables'],       // left out
  ['FOOD Limes', 'Case', 30, 1, 0, 0, 'Food', 'Produce']                           // left out
];
function inventoryCsv(over) {
  const rows = (over || INV).map(r => [r[0], r[1], '$' + Number(r[2]).toFixed(2), '11/30/2026', r[3], 0, 0, r[3], r[4], r[5], 0, 0, 0, '', r[6], r[7], '']);
  return csv([INV_HEAD].concat(rows));
}

const TOAST_HEAD = ['Item ID', 'GUID', 'Name', 'Number', 'Imported ID', 'Base Price', 'Created Date', 'Archived', 'Modifier', 'SKU', 'PLU'];
/** [id, name, price, created, archived, modifier] */
const TOAST = [
  ['1', 'TEQ Alpha Blanco', 12, '2/10/2025'],
  ['2', 'TEQ Alpha Blanco 1oz', 6, '2/10/2025'],
  ['3', 'Alpha Blanco 1oz', 8, '9/7/2023'],             // 2023 name: conflict with #2, naming, over by $2
  ['4', 'TEQ Alpha Reposado', 20, '2/10/2025'],         // under: $24
  ['5', 'TEQ Alpha Reposado 1oz', 12, '2/10/2025'],     // recipe deducts the blanco
  ['6', 'TEQ Rail Blanco', 12, '2/10/2025'],
  ['7', 'TEQ Rail Blanco 1oz', 6, '2/10/2025'],         // recipe deducts 2 oz
  ['8', 'MEZCAL Grand Reserve 1oz', 200, '2/10/2025'],
  ['9', 'BOUR Allocated 10yr', 40, '2/10/2025'],
  ['10', 'TEQ Set Anejo', 30, '2/10/2025'],
  ['11', 'TEQ Set Anejo 1oz', 0, '2/10/2025'],          // no base price
  ['12', 'TEQ Old Stock', 14, '2/10/2025'],
  ['13', 'RUM No Recipe', 12, '2/10/2025'],
  ['14', 'SCOTCH Used Untracked', 22, '2/10/2025'],     // 2 oz at $2/oz → $12/oz → $24: under
  ['15', 'BTL RED Sample Malbec', 50, '2/10/2025'],
  ['16', 'GL Sample Malbec', 14, '2/10/2025'],          // over: $12
  ['17', 'BTL Sample Lager', 7, '2/10/2025'],           // over: $6
  ['18', 'DRAFT Sample IPA', 8, '2/10/2025'],
  ['19', 'TEQ Alpha Blanco DOUBLE', 24, '9/30/2024'],   // DOUBLE
  ['20', 'Cazcanes Extra Anejo 2019 1oz', 30, '2/10/2025'], // close to TEQ Cazcanes Extra Anejo
  ['21', 'TACO PLATE', 14, '2/10/2025'],                // food
  ['22', 'TEQ Alpha Blanco 2oz', 12, '9/30/2024', 'Yes'],   // archived
  ['23', 'ADD SHOT', 3, '9/30/2024', 'No', 'Yes']           // modifier
];
function toastCsv(over) {
  return csv([TOAST_HEAD].concat((over || TOAST).map(r => [r[0], 'guid-' + r[0], r[1], 'n' + r[0], '', Number(r[2]).toFixed(2), r[3], r[4] || 'No', r[5] || 'No', '', ''])));
}

const MENU_HEAD = ['Id', 'Recipe Id', 'Is Recipe Assigned', 'Name', 'Type', 'Estimated cost', 'Recipe', 'Category 1', 'Category 2', 'Category 3'];
/** [name without prefix, recipe or '', cat1, cat2] */
const MENU = [
  ['TEQ Alpha Blanco', 'MI TEQ Alpha Blanco 2oz', 'Liquor', 'Tequila'],
  ['TEQ Alpha Blanco 1oz', 'MI TEQ Alpha Blanco 1oz', 'Liquor', 'Tequila'],
  ['Alpha Blanco 1oz', 'MI TEQ Alpha Blanco 1oz', 'Liquor', 'Tequila'],
  ['TEQ Alpha Reposado', 'MI TEQ Alpha Reposado 2oz', 'Liquor', 'Tequila'],
  ['TEQ Alpha Reposado 1oz', 'MI TEQ Alpha Blanco 1oz', 'Liquor', 'Tequila'],
  ['TEQ Rail Blanco', 'MI TEQ Rail Blanco 2oz', 'Liquor', 'Tequila'],
  ['TEQ Rail Blanco 1oz', 'MI TEQ Rail Blanco 2oz', 'Liquor', 'Tequila'],
  ['MEZCAL Grand Reserve 1oz', 'MI MEZCAL Grand Reserve 1oz', 'Liquor', 'Mezcal'],
  ['BOUR Allocated 10yr', 'MI BOUR Allocated 10yr 2oz', 'Liquor', 'Bourbon'],
  ['TEQ Set Anejo', 'MI TEQ Set Anejo 2oz', 'Liquor', 'Tequila'],
  ['TEQ Set Anejo 1oz', 'MI TEQ Set Anejo 1oz', 'Liquor', 'Tequila'],
  ['TEQ Old Stock', 'MI TEQ Old Stock 2oz', 'Liquor', 'Tequila'],
  ['SCOTCH Used Untracked', 'MI SCOTCH Used Untracked 2oz', 'Liquor', 'Scotch'],
  ['BTL RED Sample Malbec', 'MI BTL RED Sample Malbec', 'Wine', 'Argentina'],
  ['GL Sample Malbec', 'MI GL RED Sample Malbec', 'Wine', 'Argentina'],
  ['BTL Sample Lager', 'MI BEER Sample Lager', 'Beer', 'Bottle or Can'],
  ['DRAFT Sample IPA', 'MI DRAFT Sample IPA 16oz', 'Beer', 'Draft'],
  ['TEQ Alpha Blanco DOUBLE', 'MI TEQ Alpha Blanco 3oz', 'Liquor', 'Tequila'],
  ['GIN Do Not Use', 'MI GIN Do Not Use 2oz', 'Liquor', 'Gin'],
  ['TACO PLATE', '', '', '']
];
function menuCsv(over, prefix) {
  prefix = prefix || 'Sample';
  const rows = (over || MENU).map((r, i) => ['id' + i, r[1] ? 'rid' + i : '', r[1] ? 'Yes' : 'No', prefix + ' - ' + r[0], 'Unknown', '0.0', r[1], r[2], r[3], '']);
  rows.push(['x', '', 'No', 'Other - TEQ Alpha Blanco', 'Unknown', '0.0', '', '', '', '']);
  return '﻿' + csv([MENU_HEAD].concat(rows));
}

/** The workbook's tabs as values, the way SpreadsheetApp returns them. */
function workbookSheets() {
  const G = [
    ['Property', 'Sample'], ['Pour Size', 2], ['Cost Percentage', 0.17], ['Rail / Lower Range', 12],
    ['Cost Percentage - High Value (> $25 oz)', 0.25], ['Cost Percentage - Allocated (sazerac)', 0.15],
    ['BOUR Allocated 10yr', ''],
    ['Cost Percentage - Set Price', ''], ['TEQ Set Anejo', 15], ['TEQ Old Stock', 7], ['Cocktail Upcharge', 3], ['Smoked Upcharge', 3],
    ['Classic Cocktails', ''], ['Last Word', 18],
    ['Unit Sizes - OZ', ''], ['BTL (1 L)', 33.8], ['BTL (750 ML)', 25.4],
    ['Ignore List', ''], ['CORD Ingredient Only', '']
  ];
  const Deletes = [['86 list', '', '', '', 'DNU'], ['TEQ Old Stock', '', '', '', 'GIN Do Not Use']];
  const Audit = [['1oz', '3oz', 'Category 1', 'Category 2', 'Category 3', 'Item'],
    [true, false, 'Liquor', 'Vodka', '', 'VODKA Missing Toast'], [false, false, 'Liquor', 'Tequila', '', 'TEQ Alpha Blanco']];
  return { Guidelines: G, Deletes: Deletes, Audit: Audit };
}

module.exports = { INV, TOAST, MENU, inventoryCsv, toastCsv, menuCsv, workbookSheets };
