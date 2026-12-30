/*
 * Made-up reports in the layouts the app reads, for the tests and the preview,
 * and an old print_wine_list workbook. Nothing here is a real price or cost.
 * Dev-only.
 */
const csv = rows => rows.map(r => r.map(v => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}).join(',')).join('\n') + '\n';
const B = 'BTL (750 ML)';

const INV_HEAD = ['Item Name', 'Unit of Measure', 'Current $ Cost', 'Previous Qty', 'Current Qty', 'Item Category 1', 'Item Category 2', 'Item Category 3'];
/** [item, unit, cost, count, cat1, cat2, cat3] */
const INV = [
  ['SPARK Maison Exemple Brut', B, 42, 12, 'Wine', 'Sparkling', 'Champagne'],
  ['SPARK Domaine Test Rosé 2018', B, 88.5, 3, 'Wine', 'Sparkling', 'Champagne'],
  ['WHITE Sample Chablis 2021', B, 24, 0, 'Wine', 'White', 'Burgundy'],
  ['RED Exemple Pauillac 2015', B, 1105.25, 2, 'Wine', 'Red', 'Bordeaux'],
  ['RED Test Beaujolais 2022', B, 14, 18, 'Wine', 'Red', 'Beaujolais'],
  ['RED Muestra Rioja 2017', B, 19.75, 7.5, 'Wine', 'Red', 'Spain'],
  ['VODKA Not A Wine', 'BTL (1 L)', 20, 4, 'Liquor', 'Vodka', '']
];
const inventoryCsv = rows => csv([INV_HEAD].concat((rows || INV).map(r => [r[0], r[1], '$' + r[2].toLocaleString('en-US'), 0, r[3], r[4], r[5], r[6]])));

const BUY_HEAD = ['ItemName', 'ItemCategory1', 'ItemCategory2', 'ItemCategory3', 'VendorName', 'TransactionDate', 'PurchaseUnit', 'AmountEach'];
/** [item, cat1, vendor, date, unit, cost each] */
const BUY = [
  ['RED Test Beaujolais 2022', 'Wine', 'Sample Imports', '11/3/2026 12:00:00 AM', B, 15],
  ['RED Test Beaujolais 2022', 'Wine', 'Example Wine Co', '12/09/26', B, 16.5],   // the latest counts
  ['RED Test Beaujolais 2022', 'Wine', 'Sample Imports', '12/01/26', B, 15.5],
  ['WHITE Sample Chablis 2021', 'Wine', 'Example Wine Co', '12/2/2026 12:00:00 AM', 'Case (12)', 288], // a case price is not a bottle cost
  ['WHITE Muster Riesling 2023', 'Wine', 'Example Wine Co', '12/2/2026 12:00:00 AM', B, 17],    // not in inventory yet: new
  ['Split Case Fee', 'Wine', 'Example Wine Co', '12/02/26', 'Each', 4],                          // a charge
  ['VODKA Not A Wine', 'Liquor', 'Spirits Inc', '12/2/2026 12:00:00 AM', 'BTL (1 L)', 20]
];
/** R365 puts three lines above the header, and has written dates both as 12/9/2026 12:00:00 AM and as 12/09/26. */
const purchasesCsv = rows => 'Receiving by Purchased Item\nSample Grill\n\n' + csv([BUY_HEAD].concat((rows || BUY).map(r => [r[0], r[1], 'None', 'None', r[2], r[3], r[4], r[5]])));

const TOAST_HEAD = ['Item ID', 'Name', 'Base Price', 'Created Date', 'Archived', 'Modifier'];
/** [name, price, created, archived, modifier] */
const TOAST = [
  ['BTL SPARK Maison Exemple Brut', 125, '2/1/2025'],
  ['RED Exemple Pauillac 2015', 2400, '2/1/2025'],            // no BTL button: the exact name counts
  ['SPARK Maison Exemple Brut', 30, '9/1/2026'],              // a BTL button wins over the exact name, even an older one
  ['BTL red test  beaujolais 2022', 48, '2/1/2025'],          // case and spacing do not matter
  ['BTL RED Muestra Rioja 2017', 62, '9/1/2026'],             // the newer of two buttons counts
  ['BTL RED Muestra Rioja 2017', 58, '1/5/2024'],
  ['BTL Unknown Wine', 70, '2/1/2025'],
  ['BTL WHITE Sample Chablis 2021', 80, '2/1/2025', 'Yes'],   // archived
  ['GLS RED Test Beaujolais 2022', 14, '2/1/2025'],
  ['Burger', 18, '2/1/2025']
];
const toastCsv = rows => csv([TOAST_HEAD].concat((rows || TOAST).map((r, i) => [i + 1, r[0], r[1], r[2], r[3] || 'No', r[4] || 'No'])));

/** The old workbook's Sections sheet: Code, Type, Title, Subtext, New page, 86. */
const OLD_SECTIONS = [
  ['Code', 'Type', 'Title', 'Subtext', 'New Page', '86'],
  ['001-Sparkling', 1, 'Sparkling', '', true, false],
  ['002-Champagne', 'REGION', 'Champagne', 'France', '', ''],
  ['003-Red', 1, 'Red', '', 'x', ''],
  ['004-France', 2, 'France', '', '', ''],
  ['005-Bordeaux', '3-REGION', 'Bordeaux', '', '', ''],
  ['006-Beaujolais', 3, 'Beaujolais', '', '', ''],
  ['007-Spain', 2, 'Spain', '', '', 'x'],
  ['', '', '', '', '', ''],
  ['008-Odd', 'Village', 'Odd', '', '', '']
];
const OLD_LIST = [
  ['Item typed over', 'Section', 'Name', 'Vintage', 'MenuPrice', 'Bin', 'Cost', 'UofM', 'StorageLocation', 'NewPrice', 'ToastPrice', 'Count', 'Vendor', 'Par', 'LastPurchase', 'Order', 'Notes'],
  ['SPARK Maison Exemple Brut', '002-Champagne', 'Maison Exemple, Brut', 'NV', 125, '012', 42, B, 'Cellar A', '', 125, 12, 'Example Wine Co', 6, new Date(2026, 10, 5), '', ''],
  ['RED Exemple Pauillac 2015', '004-Bordeaux', 'Château Exemple, Pauillac', 2015, 2400, 301, 1105.25, B, 'Vault', 2500, 2400, 2, '#N/A', '', '', '', ''], // stale code, right title
  ['RED Test Beaujolais 2022', '006', 'Domaine Test, Morgon', 2022, 48, 310, 14, B, '', '', 48, 18, '', 24, '', '', ''],                                     // number only
  ['RED Muestra Rioja 2017', '099-Portugal', 'Muestra, Rioja', 2017, 60, 320, 19.75, B, '', '', 62, 7.5, '', '', '', '', ''],                                  // no such section
  ['WHITE Sample Chablis 2021', '', '', '', '', '', 24, B, '', '', '', 0, '', '', '', '', 'NEW'],
  ['RED Old Stock 2009', '005-Bordeaux', 'Old Stock', 2009, 90, '', 30, B, '', '', '', 0, '', '', '', '', '86 until spring'],
  ['RED Test Beaujolais 2022', '006-Beaujolais', 'Domaine Test, Morgon', 2021, 48, '', '', '', '', '', '', '', '', '', '', '', ''], // another vintage
  ['SPARK Maison Exemple Brut', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'NEW']
];

module.exports = { inventoryCsv, purchasesCsv, toastCsv, INV, BUY, TOAST, OLD_SECTIONS, OLD_LIST };
