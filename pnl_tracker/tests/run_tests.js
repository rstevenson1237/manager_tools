/*
 * Tests for the plain-JavaScript parts of the P&L Tracker (Parse, Budget,
 * Store, Analysis, Review), then the inventory tests (inventory_tests.js).
 * Run with:   node pnl_tracker/tests/run_tests.js (then the inventory, labor and menu audit tests)
 *
 * All data here is made up. Real R365 exports contain the company's
 * financials and are never committed; the same checks were run against them
 * locally before this was written.
 */
const assert = require('assert');
const h = require('./harness');
const g = h.loadGs(['Parse.gs', 'Budget.gs', 'Analysis.gs', 'Store.gs', 'Review.gs', 'Labor.gs', 'Facts.gs']);

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.log("  FAIL " + name + "\n       " + String(e.message).split("\n").slice(0, 8).join("\n       ")); process.exitCode = 1; }
}
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= (tol == null ? 0.5 : tol), (msg || '') + ' expected ' + b + ', got ' + a);

/* ------------------------------------------------------------------ sample files */

// Account tree in R365's layout. A node is [code - name, children] or [code - name, null] for a line.
// "self" marks R365's habit of repeating the group's own name as its first line.
const TREE = [
  ['SALES (4000)', [
    ['4100 - Gross Sales', [['4110 - Food Sales'], ['4525 - BWL Sales', [['4310 - Liquor Sales'], ['4510 - Wine Sales'], ['4520 - Sake']]], ['4540 - Other Sales']]],
    ['4560 - Discounts & Comps', [['4190 - Food - Disc and Comps']]]
  ], 'NET SALES'],
  ['COST OF SALES (5000)', [
    ['5002 - Food Cost', [['5110 - Meat'], ['5120 - Seafood']]],
    ['5185 - Beer Wine & Liquor Cost', [['5300 - Liquor Cost', [['5300 - Liquor Cost'], ['5320 - Bar Consumables']]], ['5500 - Wine Cost']]]
  ], 'GROSS PROFIT'],
  ['LABOR (6000)', [
    ['6110 - Management - General', [['6100 - Management Salaries and Wages', [['6100 - Management Salaries and Wages']]]]],
    ['6201 - Front of House - Hourly', [['6240 - Servers']]],
    ['6272 - Commission']
  ], 'PROFIT AFTER PRIME COST'],
  ['EXPENSES (7000)', [
    ['7005 - Direct Operating Expenses', [['7005 - Direct Operating Expenses'], ['7122 - Chemical Supplies'], ['7165 - Linen and Linen Rental']]],
    ['7202 - Music & Entertainment', [['7200 - Music and Entertainment']]],
    ['7400 - Utilities', [['7420 - Electricity'], ['7480 - Water and Sewage']]],
    ['9100 - Management Fee']
  ], 'CONTROLLABLE PROFIT'],
  ['NON CONTROLLABLE EXPENSES (8000)', [['8100 - Occupancy Costs', [['8115 - Building Cost']]]], 'OPERATING INCOME'],
  ['CORPORATE OVERHEAD, INTEREST AND OTHER (9000)', [['9190 - Other (Income) / Expense', [['9300 - Other (Income) Expense']]]], 'Net Profit']
];

/** Leaf amounts for one column: a base month, scaled, with overrides. */
function amounts(scale, over) {
  const base = { '4110': 400000, '4310': 150000, '4510': 90000, '4520': null, '4540': 20000, '4190': -20000,
    '5110': 70000, '5120': 40000, '5300': 25000, '5320': 5000, '5500': 28000,
    '6100': 60000, '6240': 35000, '6272': 6000,
    '7005': 300, '7122': 1200, '7165': 5000, '7200': 900, '7420': 8000, '7480': 7000, '9100': 19000,
    '8115': 9000, '9300': 500 };
  const out = {};
  Object.keys(base).forEach(k => { out[k] = base[k] == null ? null : Math.round(base[k] * scale); });
  Object.assign(out, over || {});
  return out;
}

/** Emit one column group's rows: [label, accountName, amount]. */
function columnRows(label, amt, simplified) {
  const rows = [];
  const fmt = v => v == null ? '' : Math.round(v).toLocaleString('en-US');
  function total(node) {
    if (!node[1]) return amt[node[0].split(' - ')[0]] || 0;
    return node[1].reduce((s, c) => s + total(c), 0);
  }
  function emit(node, depth) {
    const [name, kids] = node;
    if (!kids || (simplified && depth === 1)) { rows.push([label, name, fmt(kids ? total(node) : amt[name.split(' - ')[0]])]); return; }
    rows.push([label, name, '']);
    kids.forEach(k => emit(k, depth + 1));
    rows.push([label, 'Total ' + name, fmt(total(node))]);
  }
  let running = 0;
  TREE.forEach(([section, cats, computed], i) => {
    rows.push([label, section, '']);
    cats.forEach(c => emit(c, 1));
    const secTotal = cats.reduce((s, c) => s + total(c), 0);
    if (i === 0) { running = secTotal; rows.push([label, computed, fmt(running)]); return; }
    rows.push([label, 'Total ' + section, fmt(secTotal)]);
    running -= secTotal;
    rows.push([label, computed, fmt(running)]);
  });
  return rows;
}

function csv(reportType, dateRange, location, columns) {
  const q = v => /[",]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : v;
  const lines = ['﻿ReportType,DateRange,Location,Textbox37,Textbox38',
    [reportType, dateRange, location, 'Custom Field:  None', 'Custom Field Options:   None'].map(q).join(','), '',
    'TrxDtlComment,ColumnGroupLabel,TotalHeader,VarianceHeader,TrxDtlComment1,AccountName,Amount,Pct,TotalAmount,TotalPercent,Textbox15,Textbox11,VarianceAmount,VarPercent'];
  // R365 interleaves columns row by row; the parser must not depend on order within a row block.
  const per = columns.map(c => c);
  const n = per[0].length;
  for (let i = 0; i < n; i++) per.forEach(rows => {
    const [label, name, amount] = rows[i];
    lines.push([' - ', label, 'Total', 'Variance B/-W', '', name, amount, amount ? '1.00%' : '', '', '', '', '0.00%', '', ''].map(q).join(','));
  });
  return lines.join('\n') + '\n';
}
const parse = text => g.parsePnlRows_(h.parseCsv(text));

const sideBySide = (period, cols, simplified) => csv('Profit & Loss - Location Side by Side - Period',
  'Period Ending ' + period, 'Location: More than 5 selected',
  cols.map(([label, a]) => columnRows(label, a, simplified)));
const trailing = (ending, property, months) => csv('Profit & Loss - Trailing 12 Periods', '12 Periods Ending ' + ending,
  'Location: ' + property, months.map(([label, a]) => columnRows(label, a)));

/* ---------------------------------------------------------------------- parsing */
console.log('Parse');

test('reads a detailed side-by-side export', () => {
  const r = parse(sideBySide('10/31/2026', [['TST1 - Sample Grill', amounts(1)], ['TST2 - Harbor House', amounts(0.5)]]));
  assert.strictEqual(r.format, 'period');
  assert.strictEqual(r.detailed, true);
  assert.strictEqual(r.periodEnd, '2026-10-31');
  assert.strictEqual(r.groups.length, 2);
  const a = r.groups[0];
  assert.strictEqual(a.propertyCode, 'TST1');
  assert.strictEqual(a.propertyName, 'Sample Grill');
  assert.strictEqual(a.period, '2026-10');
  same(a.problems, []);
  const s = {}; a.summary.forEach(l => { s[l.key] = l; });
  assert.strictEqual(s['4100'].amount, 660000);
  assert.strictEqual(s.NET_SALES.amount, 640000);
  assert.strictEqual(s['5185'].amount, 58000, 'three-level group (5185 → 5300 → 5320)');
  assert.strictEqual(s['6110'].amount, 60000, 'group with a self-named header');
  assert.strictEqual(s['7005'].amount, 6500, 'self-named first line counted once');
  assert.strictEqual(s['9100'].section, '7000', 'management fee sits in expenses');
  assert.strictEqual(s.TOTAL_7000.amount, 6500 + 900 + 15000 + 19000);
  assert.strictEqual(s.OPERATING_INCOME.amount, 640000 - 168000 - 101000 - 41400 - 9000);
  const linen = a.detail.filter(d => d.code === '7165')[0];
  assert.strictEqual(linen.category, '7005');
  assert.strictEqual(a.detail.filter(d => d.code === '5320')[0].category, '5185');
});

test('reads a simplified export (categories only)', () => {
  const r = parse(sideBySide('09/30/2026', [['TST1 - Sample Grill', amounts(1)]], true));
  assert.strictEqual(r.detailed, false);
  same(r.groups[0].problems, []);
  assert.strictEqual(r.groups[0].summary.filter(l => l.key === 'OPERATING_INCOME')[0].amount, 320600);
});

test('reads a trailing-12 export, one column per month', () => {
  const months = [];
  for (let m = 1; m <= 12; m++) months.push(['Period ' + m + ', 2025', amounts(1 + m / 100)]);
  const r = parse(trailing('12/31/2025', 'TST1 - Sample Grill', months));
  assert.strictEqual(r.format, 'trailing12');
  assert.strictEqual(r.groups.length, 12);
  assert.strictEqual(r.groups[0].period, '2025-01');
  assert.strictEqual(r.groups[11].period, '2025-12');
  assert.ok(r.groups.every(x => x.propertyCode === 'TST1' && !x.problems.length));
});

test('reads a trailing-12 vs prior export: "Prior - Period" columns are the year before', () => {
  const months = [];
  for (let m = 1; m <= 12; m++) {
    months.push(['Period ' + m + ', 2026', amounts(1)]);
    months.push(['Prior - Period ' + m + ', 2025', amounts(0.9)]);
  }
  const text = trailing('12/31/2026', 'TST1 - Sample Grill', months).replace('Trailing 12 Periods', 'Trailing 12 Periods vs Prior');
  const r = parse(text);
  assert.strictEqual(r.groups.length, 24);
  same(r.groups.map(x => x.period).sort().slice(0, 2), ['2025-01', '2025-02']);
  assert.ok(r.groups.every(x => !x.problems.length));
});

test('flags totals that do not add up', () => {
  const text = sideBySide('10/31/2026', [['TST1 - Sample Grill', amounts(1)]]).replace('Total 7400 - Utilities,"15,000"', 'Total 7400 - Utilities,"16,000"');
  const r = parse(text);
  assert.ok(r.groups[0].problems.some(p => /Utilities/.test(p.line)), JSON.stringify(r.groups[0].problems));
});

test('rejects files that are not an R365 P&L', () => {
  assert.throws(() => parse('a,b\n1,2\n3,4\n5,6\n7,8\n'), /Profit & Loss/);
  assert.throws(() => parse(csv('Profit & Loss - Trailing 12 Periods', '12 Periods Ending 12/31/2025', 'Location: More than 5 selected',
    [columnRows('Period 1, 2025', amounts(1))])), /one location/);
});

test('reads R365 number formats', () => {
  assert.strictEqual(g.parsePnlNumber_('"1,234"'.replace(/"/g, '')), 1234);
  assert.strictEqual(g.parsePnlNumber_('-1,460'), -1460);
  assert.strictEqual(g.parsePnlNumber_('(250)'), -250);
  assert.strictEqual(g.parsePnlNumber_('-100.0 %'), -100);
  assert.strictEqual(g.parsePnlNumber_(''), null);
});

/* ----------------------------------------------------------------------- budget */
console.log('Budget');

/** A small 12 MONTH tab plus one daily tab, in the template's layout. */
/**
 * The budget template's tabs, cut down. `opts.year` sets the year, `opts.over`
 * replaces a row's monthly amount (one number, or 12), `opts.forecast` adds
 * the 2027 template's "YYYY Forecast" column ({ label: annual }), and
 * `opts.dec` adds a DEC tab ending with the 2027 template's extra "1" column.
 */
function budgetSheets(opts) {
  opts = opts || {};
  const year = opts.year || 2026, over = opts.over || {}, fc = opts.forecast || null;
  const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', null, 'APRIL', 'MAY', 'JUNE', null, 'JULY', 'AUGUST', 'SEPTEMBER', null, 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
  const header = [null, null, null, null, null].concat(MONTHS, [null, year], fc ? [null, (year - 1) + ' Forecast'] : []);
  const row = (gl, label, monthly) => {
    const m = label in over ? over[label] : monthly;
    let i = 0;
    const cells = MONTHS.map(x => x ? (Array.isArray(m) ? m[i++] : m) : null);
    return [0, 0, gl, label, null].concat(cells, fc ? [null, null, null, label in fc ? fc[label] : null] : []);
  };
  const grid = [[null, 'SAMPLE GRILL'], header,
    row('GL CODE', 'RESTAURANT GROSS F&B SALES', 600000),
    row('4110', 'TOTAL FOOD', 420000),
    row('4310', 'Liquor Sales', 110000),
    row('4510', 'Wine Sales', 70000),
    row('4540', 'Facilities Fee', 20000),
    row('4560', 'TOTAL COMPS', -20000),
    row(null, 'TOTAL NET', 600000),
    row('5002', 'FOOD COST', 110000),
    row('5300', 'Liquor Costs', 25000),
    row('5320', 'Bar Consumables', 5000),
    row('5500', 'Wine Costs', 25000),
    row('5185', 'BEVERAGE COSTS', 55000),
    row('5190', 'NA Beverage Costs', 4000),
    row('6100', 'MANAGEMENT SALARIES & WAGES', 55000),
    row('6100', 'CORPORATE ALLOCATIONS', 8000),
    row('6201', 'FOH HOURLY LABOR', 40000),
    row('6272', 'Commissions', 6000),
    row(null, 'Payroll Related Expenses', null),
    row('6275', 'Payroll Related Expenses', 30000),
    row('7122', 'Chemical Supplies', 1200),
    row('7165', 'Linen and Linen Rental', 5000),
    row('7005', 'Total Direct Operating Expenses', 7000),
    row('7200', 'Music and Entertainment', 1000),
    row('7202', 'Total Music & Entertainment', 1000),
    row('7420', 'Electricity', 8000),
    row('7480', 'Water and Sewage', 7000),
    row('7400.0', 'Total Utilities', 15000),
    row('9100', 'Management Fee', 18000),
    row('8100', 'Total Occupancy Costs', 9000),
    row(null, 'NET OPERATING INCOME', 600000 - 169000 - 139000 - 41000 - 9000)
  ];
  // OCT daily tab: banquet entered as one lump on the 1st.
  const days = [null, null, null, null]; for (let d = 1; d <= 31; d++) days.push(d);
  const gross = [null, null, null, 'TOTAL GROSS SALES']; const banquet = [null, null, null, 'BANQUET Sales'];
  for (let d = 1; d <= 31; d++) { gross.push(d === 1 ? 155000 + 15000 : 15000); banquet.push(d === 1 ? 155000 : 0); }
  const out = { '12 MONTH': grid, OCT: [[null, null, null, 'OCTOBER'], days, [], gross, banquet] };
  if (opts.dec) {
    const dd = [null, null, null, null]; for (let d = 1; d <= 31; d++) dd.push(d); dd.push(1);
    const dg = [null, null, null, 'TOTAL GROSS SALES']; for (let d = 1; d <= 31; d++) dg.push(d === 1 ? 40000 : 18000); dg.push('');
    out.DEC = [[null, null, null, 'DECEMBER'], dd, [], dg];
  }
  return out;
}

test('rolls the 12 MONTH tab up to P&L lines and checks it against the template totals', () => {
  const b = g.parseBudgetSheets_(budgetSheets());
  assert.strictEqual(b.year, 2026);
  assert.strictEqual(b.lines['4100'][9], 620000, 'gross sales include the facilities fee');
  assert.strictEqual(b.lines['6110'][9], 63000, 'management includes corporate allocations (GL 6100)');
  assert.strictEqual(b.lines['9010'], undefined, 'nothing below operating income');
  assert.strictEqual(b.gl['6100'].months[9], 63000, 'GL 6100 includes corporate allocations');
  assert.strictEqual(b.lines['6275'][0], 30000, 'repeated label matched by GL code');
  assert.strictEqual(b.gl['7165'].months[9], 5000);
  assert.strictEqual(b.gl['7400'].months[0], 15000, '7400.0 read as 7400');
  const st = g.budgetSubtotals_(b.lines, 9);
  assert.strictEqual(st.NET_SALES, 600000);
  assert.strictEqual(st.OPERATING_INCOME, 600000 - 169000 - 139000 - 41000 - 9000);
  assert.ok(b.checks.filter(c => /TOTAL NET/.test(c.label))[0].ok);
  assert.ok(b.checks.filter(c => /NET OPERATING INCOME/.test(c.label))[0].ok);
});

test('month-to-date budget spreads banquets over the month', () => {
  const b = g.parseBudgetSheets_(budgetSheets());
  const f = g.budgetMonthFraction_(b.daily, 2026, 10, 3);
  near(f, (3 * 15000 + 155000 * 3 / 31) / (31 * 15000 + 155000), 1e-9);
  assert.strictEqual(g.budgetMonthFraction_(b.daily, 2026, 10, 31), 1);
  near(g.budgetMonthFraction_(null, 2026, 11, 3), 0.1, 1e-9, 'no daily budget: days elapsed');
  const lumped = { '2026-11-01': { gross: 431896, banquet: 8592 } };
  for (let d = 2; d <= 30; d++) lumped['2026-11-' + (d < 10 ? '0' : '') + d] = { gross: 0, banquet: 0 };
  near(g.budgetMonthFraction_(lumped, 2026, 11, 3), 0.1, 1e-9, 'whole month typed on the 1st: days elapsed');
});

/* ------------------------------------------------------------------ stages */
console.log('Stages');

test('a month is month-to-date, preliminary, then settled', () => {
  assert.strictEqual(g.stageFor_('2026-11', '2026-11-03', 15), 'mtd');
  assert.strictEqual(g.stageFor_('2026-10', '2026-11-03', 15), 'preliminary');
  assert.strictEqual(g.stageFor_('2026-10', '2026-11-15', 15), 'settled');
  assert.strictEqual(g.stageFor_('2026-02', '2026-03-14', 15), 'preliminary');
});

/* ------------------------------------------------------------ store + analysis */
console.log('Analysis');

/** 2025 history and 2026 Jan–Oct for one property, with a budget, through the app's own conversion. */
function sampleStore(octOverrides, octAsOf) {
  let actuals = [], detail = [];
  const load = (text, asOf, id) => {
    const r = g.parsedToRows_(parse(text), asOf, id, 15);
    actuals = g.withoutMonths_(actuals, r.months).concat(r.actuals);
    detail = g.withoutMonths_(detail, r.months).concat(r.detail);
  };
  const m2025 = []; for (let m = 1; m <= 12; m++) m2025.push(['Period ' + m + ', 2025', amounts(0.95)]);
  load(trailing('12/31/2025', 'TST1 - Sample Grill', m2025), '2026-11-03', 'a');
  const m2026 = []; for (let m = 1; m <= 9; m++) m2026.push(['Period ' + m + ', 2026', amounts(1)]);
  load(trailing('09/30/2026', 'TST1 - Sample Grill', m2026), '2026-10-20', 'b');
  load(sideBySide('10/31/2026', [['TST1 - Sample Grill', amounts(1, octOverrides)]]), octAsOf || '2026-11-03', 'c');
  const budget = g.budgetToRows_(g.parseBudgetSheets_(budgetSheets()), 'TST1');
  return g.rowsToStore_({ actuals, detail, budget, tags: [] }, [{ code: 'TST1', name: 'Sample Grill', active: true }], {});
}

test('re-uploading a month replaces it instead of adding to it', () => {
  const s = sampleStore();
  assert.strictEqual(Object.keys(s.actuals.TST1).length, 22);
  assert.strictEqual(s.actuals.TST1['2026-10'].stage, 'preliminary');
  assert.strictEqual(s.actuals.TST1['2026-09'].stage, 'settled');
});

test('a normal month has no flags and nothing missing', () => {
  const r = g.buildPeriodReport_(sampleStore(), 'TST1', '2026-10');
  same(r.flags.map(f => f.key), []);
  same(r.missing, []);
  assert.ok(r.hasBudget && r.hasLastYear && r.threeMonths);
  const oi = r.rows.filter(x => x.key === 'OPERATING_INCOME')[0];
  assert.strictEqual(oi.actual, 320600);
  assert.strictEqual(oi.budget, 600000 - 169000 - 139000 - 41000 - 9000);
});

test('cost of sales: beer, wine, liquor and NA lines, each a % of its own sales', () => {
  const s = sampleStore();
  const r = g.buildPeriodReport_(s, 'TST1', '2026-10');
  const get = k => r.rows.filter(x => x.key === k)[0];
  const keys = r.rows.map(x => x.key);
  assert.ok(keys.indexOf('4110') > keys.indexOf('4100') && keys.indexOf('4510') < keys.indexOf('4560'), 'sales sub-lines under gross sales');
  assert.ok(keys.indexOf('5300') === keys.indexOf('5185') + 1 && keys.indexOf('5500') > keys.indexOf('5300'), 'beverage costs under 5185');
  assert.strictEqual(get('5300').actual, 30000, 'liquor cost includes bar consumables');
  assert.strictEqual(get('5300').kind, 'sub');
  near(get('5002').pct, 110000 / 400000 * 100, 1e-9, 'food cost of food sales');
  near(get('5300').pct, 30000 / 150000 * 100, 1e-9, 'liquor cost of liquor sales');
  near(get('5500').pct, 28000 / 90000 * 100, 1e-9, 'wine cost of wine sales');
  near(get('5185').pct, 58000 / 240000 * 100, 1e-9, 'beer, wine & liquor of their sales');
  near(get('TOTAL_5000').pct, 168000 / get('NET_SALES').actual * 100, 1e-9, 'total cost of sales stays a % of net sales');
  assert.strictEqual(get('5002').pctOf, 'food sales');
  near(get('5002').budgetPct, 110000 / 420000 * 100, 1e-9, 'budget food cost of budgeted food sales');
  near(get('5300').budgetPct, 30000 / 110000 * 100, 1e-9);
  near(get('5002').lyPct, 27.5, 1e-9);
  const q = g.buildGroupedReport_(s, 'TST1', '2026-09', 'quarter');
  near(q.rows.filter(x => x.key === '5002')[0].pct, 27.5, 1e-9, 'quarter: food cost of food sales');
  near(q.rows.filter(x => x.key === '5002')[0].budgetPct, 110000 / 420000 * 100, 1e-9);
});

test('one bad month is a spike, explained by its sub-accounts against budget', () => {
  const r = g.buildPeriodReport_(sampleStore({ '7420': 22000 }), 'TST1', '2026-10');
  const f = r.flags.filter(x => x.key === '7400')[0];
  assert.ok(f, 'utilities flagged');
  assert.strictEqual(f.type, 'spike', 'the months before were within budget');
  assert.strictEqual(f.drivers.basis, 'budget');
  assert.strictEqual(f.drivers.lines[0].code, '7420');
  assert.strictEqual(f.drivers.lines[0].worseBy, 14000);
});

test('a month with a recurring line not posted reports it as missing, with operating income if it posts', () => {
  const r = g.buildPeriodReport_(sampleStore({ '9100': 0, '6272': 0 }), 'TST1', '2026-10');
  same(r.missing.map(m => m.key).sort(), ['6272', '9100']);
  assert.ok(r.missing.every(m => m.severity === 'pending'), 'preliminary month');
  const oi = r.rows.filter(x => x.key === 'OPERATING_INCOME')[0].actual;
  assert.strictEqual(r.headline.ifMissingPosted, oi - 18000 - 6000);
  const settled = g.buildPeriodReport_(sampleStore({ '9100': 0 }, '2026-11-20'), 'TST1', '2026-10');
  assert.strictEqual(settled.missing[0].severity, 'warning');
});

test('a line that was near zero all year and now recurs is new', () => {
  const s = sampleStore({ '7200': 11000 });
  s.actuals.TST1['2026-09'].lines['7202'].amount = 10500;
  const r = g.buildPeriodReport_(s, 'TST1', '2026-10');
  assert.strictEqual(r.flags.filter(x => x.key === '7202')[0].type, 'new');
});

test('three bad months in a row are a trend', () => {
  const s = sampleStore({ '7420': 22000 });
  ['2026-08', '2026-09'].forEach(p => { s.actuals.TST1[p].lines['7400'].amount = 29000; });
  const r = g.buildPeriodReport_(s, 'TST1', '2026-10');
  assert.strictEqual(r.flags.filter(x => x.key === '7400')[0].type, 'trend');
});

test('without a budget, flags come from the normal range and drivers from last year', () => {
  const s = sampleStore({ '7165': 16000 });
  delete s.budgets.TST1;
  const r = g.buildPeriodReport_(s, 'TST1', '2026-10');
  const f = r.flags.filter(x => x.key === '7005')[0];
  assert.ok(f && f.outsideNormal, JSON.stringify(r.flags));
  assert.strictEqual(f.drivers.basis, 'same month last year');
  assert.strictEqual(f.drivers.lines[0].code, '7165');
});

test('month to date: budget and last year are cut to the same share of the month', () => {
  let actuals = [], detail = [];
  const r1 = g.parsedToRows_(parse(sideBySide('11/30/2026', [['TST1 - Sample Grill', amounts(0.1)]])), '2026-11-03', 'm', 15);
  const base = sampleStore();
  const s = g.rowsToStore_({ actuals: r1.actuals, detail: [], budget: g.budgetToRows_(g.parseBudgetSheets_(budgetSheets()), 'TST1'), tags: [] },
    [{ code: 'TST1', name: 'Sample Grill', active: true }], {});
  s.actuals.TST1['2025-11'] = base.actuals.TST1['2025-11'];
  const r = g.buildPeriodReport_(s, 'TST1', '2026-11');
  assert.strictEqual(r.stage, 'mtd');
  near(r.fraction, 0.1);
  const net = r.rows.filter(x => x.key === 'NET_SALES')[0];
  near(net.budget, 60000, 1);
  near(net.ly, base.actuals.TST1['2025-11'].lines.NET_SALES.amount * 0.1, 1);
  assert.ok(r.flags.every(f => f.type === 'pace'));
});

test('portfolio ranks properties by operating income %', () => {
  const s = sampleStore();
  s.properties.push({ code: 'TST2', name: 'Harbor House', active: true });
  const r2 = g.parsedToRows_(parse(sideBySide('10/31/2026', [['TST2 - Harbor House', amounts(1, { '6240': 90000 })]])), '2026-11-03', 'x', 15);
  r2.actuals.forEach(row => {
    const byProp = s.actuals.TST2 = s.actuals.TST2 || {};
    const m = byProp[row[0]] = byProp[row[0]] || { stage: row[8], asOf: row[9], lines: {} };
    m.lines[row[2]] = { key: row[2], name: row[3], section: row[4], kind: row[5], amount: row[6], pct: null };
  });
  const p = g.buildPortfolio_(s, '2026-10');
  same(p.rows.map(r => r.code), ['TST1', 'TST2']);
  assert.strictEqual(p.totals.properties, 2);
  near(p.totals.oi, 320600 + 265600, 1);
});

test('quarter report adds up the months on file against budget and last year', () => {
  const s = sampleStore();
  const m = g.buildPeriodReport_(s, 'TST1', '2026-08');
  const q = g.buildGroupedReport_(s, 'TST1', '2026-08', 'quarter');
  same(q.months, ['2026-07', '2026-08', '2026-09']);
  const oi = q.rows.filter(x => x.key === 'OPERATING_INCOME')[0];
  const moi = m.rows.filter(x => x.key === 'OPERATING_INCOME')[0];
  near(oi.actual, moi.actual * 3, 1, 'three identical months');
  near(oi.budget, moi.budget * 3, 1);
  near(oi.ly, moi.ly * 3, 1);
  near(oi.pct, moi.pct, 0.01);
  same(q.flags, []);
  assert.strictEqual(q.headline.operatingIncome, oi.actual);
});

test('YTD covers January through the month; Q4 so far holds only October', () => {
  const s = sampleStore();
  const y = g.buildGroupedReport_(s, 'TST1', '2026-10', 'ytd');
  assert.strictEqual(y.months.length, 10);
  assert.strictEqual(y.stage, 'preliminary', 'October is still preliminary');
  const q4 = g.buildGroupedReport_(s, 'TST1', '2026-10', 'quarter');
  same(q4.months, ['2026-10']);
  assert.strictEqual(q4.expectedMonths, 3);
  same(g.buildGroupedReport_(s, 'TST1', '2026-10', 'month').months, ['2026-10']);
});

test('portfolio by quarter compares with the prior quarter', () => {
  const p = g.buildPortfolio_(sampleStore(), '2026-09', 'quarter');
  assert.strictEqual(p.grouping, 'quarter');
  const r = p.rows[0];
  assert.strictEqual(r.months, 3);
  assert.ok(r.prevOiPct != null, 'Q2 2026 on file');
  near(r.oi, 320600 * 3, 1);
});

console.log('Budget review');

test('2027 template: DEC tab extra "1" column is not read as Dec 1; forecast column is read', () => {
  const b = g.parseBudgetSheets_(budgetSheets({ year: 2027, dec: true, forecast: { 'FOOD COST': 0.3, 'TOTAL COMPS': 240000, 'TOTAL NET': 7000000 } }));
  assert.strictEqual(b.daily['2027-12-01'].gross, 40000, 'Dec 1 kept');
  assert.strictEqual(b.daily['2027-12-31'].gross, 18000);
  assert.strictEqual(b.forecast.year, 2026);
  assert.strictEqual(b.forecast.lines['5002'], 0.3);
  assert.strictEqual(b.forecast.net, 7000000);
});

test('negative sales rows fail a workbook check', () => {
  const b = g.parseBudgetSheets_(budgetSheets({ over: { 'RESTAURANT GROSS F&B SALES': -500 } }));
  const c = b.checks.filter(x => x.label === 'No negative sales rows')[0];
  assert.ok(c && !c.ok);
  assert.ok(/RESTAURANT GROSS F&B SALES is negative in Jan/.test(c.detail));
});

/** Sample store plus a 2027 budget saved and read back the way the app does it. */
function reviewStore(over, forecast) {
  const s = sampleStore();
  const b = g.parseBudgetSheets_(budgetSheets({ year: 2027, over: over || {}, forecast }));
  b.checks = [];
  const rows = g.budgetToRows_(b, 'TST1', { at: '2026-11-02T10:00:00Z', by: 'gm@example.com', file: 'b.xlsx' });
  s.budgets.TST1[2027] = g.rowsToStore_({ actuals: [], detail: [], budget: rows, tags: [] }, [], {}).budgets.TST1[2027];
  return s;
}

test('a budget is a draft until 1 January of its year; upload details are kept', () => {
  const s = reviewStore();
  assert.strictEqual(g.buildBudgetReview_(s, 'TST1', 2027, '2026-12-31').status, 'draft');
  const r = g.buildBudgetReview_(s, 'TST1', 2027, '2027-01-01');
  assert.strictEqual(r.status, 'approved');
  assert.strictEqual(r.upload.by, 'gm@example.com');
});

test('a budget saved with corporate allocations as 9010 is read as 6110', () => {
  const st = g.rowsToStore_({ budget: [
    [2027, 'TST1', 'line', '6110', '', 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [2027, 'TST1', 'line', '9010', '', 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]] }, [], {});
  assert.strictEqual(st.budgets.TST1[2027].lines['6110'][0], 3);
  assert.strictEqual(st.budgets.TST1[2027].lines['9010'], undefined);
});

test('last year takes each month from the latest year on file, never a month-to-date upload', () => {
  const r = g.buildBudgetReview_(reviewStore(), 'TST1', 2027, '2026-11-03');
  assert.strictEqual(r.basis.covered, 12);
  assert.strictEqual(r.basis.months[9], '2026-10');
  assert.strictEqual(r.basis.months[10], '2025-11', 'Nov 2026 not on file: Nov 2025');
  assert.strictEqual(r.track.year, 2026);
  assert.strictEqual(r.track.months, 10);
});

test('pushes: sales growth and a lower food cost %, with last budget\'s record', () => {
  const r = g.buildBudgetReview_(reviewStore({ 'RESTAURANT GROSS F&B SALES': 700000, 'TOTAL FOOD': 500000, 'FOOD COST': 100000 }), 'TST1', 2027, '2026-11-03');
  same(r.pushes.map(x => x.key).slice(0, 2), ['NET_SALES', '5002']);
  const sales = r.pushes[0];
  near(sales.growthPct, (8400000 / 7616000 - 1) * 100, 0.01);
  near(sales.track.assumedPct, (600000 / 608000 - 1) * 100, 0.01, '2026 budget against 2025 actual');
  near(sales.track.deliveredPct, 5.263, 0.01);
  const food = r.pushes[1];
  near(food.budgetPct, 100000 / 500000 * 100, 0.01, 'food cost is a % of food sales');
  near(food.pyPct, 110000 / 400000 * 100, 0.01);
  assert.strictEqual(food.pctOf, 'food sales');
  near(food.impact, (110000 / 400000 - 100000 / 500000) * 500000 * 12, 1, 'impact on the budgeted food sales');
});

test('mistakes: zero, management fee rate, fixed cost drop, blank months', () => {
  const gaps = [7000, 7000, 0, 7000, 7000, 7000, 0, 7000, 7000, 7000, 7000, 7000];
  const r = g.buildBudgetReview_(reviewStore({ 'Total Utilities': 0, 'Electricity': 0, 'Water and Sewage': 0, 'Management Fee': 9000,
    'Total Occupancy Costs': 6000, 'Total Direct Operating Expenses': gaps }), 'TST1', 2027, '2026-11-03');
  const by = k => r.issues.filter(x => x.key === k);
  assert.strictEqual(by('7400')[0].severity, 'error');
  assert.ok(/zero/.test(by('7400')[0].title));
  assert.ok(!r.pushes.some(x => x.key === '7400'), 'a zero line is a mistake, not a push');
  assert.ok(/Management fee is 1\.5%/.test(by('9100')[0].title));
  assert.ok(!r.pushes.some(x => x.key === '9100'), 'the management fee is never a push');
  assert.ok(/Fixed cost below last year/.test(by('8100')[0].title));
  assert.ok(/Nothing budgeted in Mar, Jul/.test(by('7005')[0].title));
});

test('a line whose spend stopped during last year, budgeted at the new run rate, is a check, not an error', () => {
  const s = reviewStore({ 'Total Utilities': 0, 'Electricity': 0, 'Water and Sewage': 0 });
  ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].forEach(p => {
    // Electricity and water stop; a little propane keeps posting.
    s.actuals.TST1[p].lines['7400'].amount = 276;
    s.detail.TST1[p] = s.detail.TST1[p].filter(d => String(d.category) !== '7400')
      .concat([{ category: '7400', code: '7450', name: 'Propane', amount: 276 }]);
  });
  const r = g.buildBudgetReview_(s, 'TST1', 2027, '2026-11-03');
  const u = r.issues.filter(x => x.key === '7400');
  assert.strictEqual(u.length, 1, JSON.stringify(u));
  assert.strictEqual(u[0].severity, 'check');
  assert.ok(/lower recent run rate/.test(u[0].title));
  assert.ok(/May 26–Oct 26/.test(u[0].detail) && /Electricity/.test(u[0].detail), u[0].detail);
  assert.ok(!r.pushes.some(x => x.key === '7400'), 'a line that stopped is not a push');
  assert.ok(!r.issues.some(x => /7420|7480/.test(x.title)), 'its sub-accounts are not flagged again');
});

test('last year copied from another property is found, in the review and on upload', () => {
  const s = reviewStore();
  ['2025-11', '2025-12'].forEach(p => { s.actuals.TST2 = s.actuals.TST2 || {}; s.actuals.TST2[p] = JSON.parse(JSON.stringify(s.actuals.TST1[p])); });
  same(g.copiedMonths_(s, 'TST1', ['2025-10', '2025-11', '2025-12']).map(c => c.period + ' ' + c.other), ['2025-11 TST2', '2025-12 TST2']);
  s.actuals.TST2['2025-12'].lines.NET_SALES.amount += 1;
  same(g.copiedMonths_(s, 'TST1', ['2025-11', '2025-12']).map(c => c.period), ['2025-11'], 'a dollar off is not a copy');
  const r = g.buildBudgetReview_(s, 'TST1', 2027, '2026-11-03');
  const c = r.issues.filter(x => /copy of TST2 for 1 month/.test(x.title))[0];
  assert.ok(c && c.severity === 'error', JSON.stringify(r.issues.map(x => x.title)));
  const up = g.uploadCopies_(s, [{ property: 'TST2', period: '2025-11' }, { property: 'TST2', period: '2025-12' }]);
  same(up.map(x => x.other + ' ' + x.periods.join(',')), ['TST1 2025-11']);
});

test('sub-accounts: one budgeted at zero though it ran every month', () => {
  const r = g.buildBudgetReview_(reviewStore({ 'Linen and Linen Rental': 0, 'Total Direct Operating Expenses': 2000 }), 'TST1', 2027, '2026-11-03');
  const linen = r.issues.filter(x => /7165/.test(x.title))[0];
  assert.ok(linen && linen.severity === 'error', JSON.stringify(r.issues.map(x => x.title)));
  assert.ok(!r.issues.some(x => /5110|5120/.test(x.title)), 'food cost is budgeted as one row: its sub-accounts are not checked');
});

test('the workbook forecast is checked against R365', () => {
  const r = g.buildBudgetReview_(reviewStore({}, { 'FOOD COST': 0.3, 'TOTAL COMPS': 240000 }), 'TST1', 2027, '2026-11-03');
  const f = r.issues.filter(x => /forecast does not match R365/.test(x.title))[0];
  assert.ok(f, 'forecast issue');
  assert.ok(/looks like a percentage/.test(f.detail) && /sign is reversed/.test(f.detail));
});

/* ------------------------------------------------------------ storage layout */
console.log('Storage');

/** A budget's rows the way versions before the compact layout saved them: every GL row, one row per day. */
function legacyBudgetRows(b, prop) {
  const blank = n => new Array(n).fill('');
  const rows = [];
  Object.keys(b.lines).forEach(k => rows.push([b.year, prop, 'line', k, ''].concat(b.lines[k])));
  Object.keys(b.gl).forEach(c => rows.push([b.year, prop, 'gl', c, b.gl[c].name].concat(b.gl[c].months)));
  Object.keys(b.daily).sort().forEach(d => rows.push([b.year, prop, 'daily', d, '', b.daily[d].gross, b.daily[d].banquet].concat(blank(10))));
  return rows;
}
const zeroLinen = () => g.parseBudgetSheets_(budgetSheets({ over: { 'Linen and Linen Rental': 0 }, dec: true }));

test('a budget is saved compactly: one row per month of daily sales, one row for the GL rows at zero', () => {
  const b = zeroLinen();
  const rows = g.budgetToRows_(b, 'TST1');
  const kinds = {}; rows.forEach(r => { kinds[r[2]] = (kinds[r[2]] || 0) + 1; });
  same([kinds.daily, kinds.days, kinds.glzero], [undefined, 2, 1], 'October and December');
  assert.ok(!rows.some(r => r[2] === 'gl' && r[3] === '7165'), 'no row of twelve zeros');
  const back = g.rowsToStore_({ budget: rows }, [], {}).budgets.TST1[2026];
  same(back.daily, b.daily, 'every day comes back');
  same(Object.keys(back.gl).sort(), Object.keys(b.gl).sort(), 'the GL rows at zero are still known');
  same(back.gl['7165'], { name: 'Linen and Linen Rental', months: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
  assert.ok(rows.length < legacyBudgetRows(b, 'TST1').length / 2, rows.length + ' rows');
});

test('budget rows saved the old way read the same, and are moved over', () => {
  const b = zeroLinen();
  const legacy = legacyBudgetRows(b, 'TST1');
  const read = rows => { const x = g.rowsToStore_({ budget: rows }, [], {}).budgets.TST1[2026]; return [x.lines, x.gl, x.daily]; };
  const compact = g.compactBudgetRows_(legacy);
  same(read(compact), read(legacy));
  same(read(legacy), read(g.budgetToRows_(b, 'TST1')));
  same(g.compactBudgetRows_(compact), null, 'nothing left to move');
  same(g.compactBudgetRows_(g.budgetToRows_(b, 'TST1')), null);
});

test('the sales and beverage cost sub-lines are saved in Actuals: no view needs Detail for them', () => {
  const r = g.parsedToRows_(parse(sideBySide('10/31/2026', [['TST1 - Sample Grill', amounts(1)]])), '2026-11-03', 'u', 15);
  const subs = r.actuals.filter(x => x[5] === 'sub');
  same(subs.map(x => x[2]).sort(), ['4110', '4310', '4510', '5300', '5500']);
  const withDetail = g.rowsToStore_({ actuals: r.actuals, detail: r.detail }, [], {}).actuals.TST1['2026-10'].lines;
  const without = g.rowsToStore_({ actuals: r.actuals, detail: [] }, [], {}).actuals.TST1['2026-10'].lines;
  same(without, withDetail);
  same([without['5300'].parent, without['4110'].parent, without['5300'].kind], ['5185', '4100', 'sub']);
  // Months saved before: the sub-lines come from Detail, and the move adds them to Actuals.
  const old = r.actuals.filter(x => x[5] !== 'sub');
  same(g.rowsToStore_({ actuals: old, detail: r.detail }, [], {}).actuals.TST1['2026-10'].lines, withDetail);
  same(g.missingSubLineRows_(old, r.detail), subs);
  same(g.missingSubLineRows_(r.actuals, r.detail), []);
});

test('Detail is sorted by property, then month; Labor Items by week, then property', () => {
  const r = g.parsedToRows_(parse(sideBySide('10/31/2026', [['TST2 - Harbor House', amounts(1)], ['TST1 - Sample Grill', amounts(1)]])), '2026-11-03', 'u', 15);
  assert.ok(g.isSorted_(r.detail, g.byPropertyThenPeriod_));
  same(r.detail[0][1], 'TST1');
  const items = [['2026-11-09', 'TST1'], ['2026-11-02', 'TST2'], ['2026-11-02', 'TST1']];
  same(items.sort(g.byWeekThenProperty_), [['2026-11-02', 'TST1'], ['2026-11-02', 'TST2'], ['2026-11-09', 'TST1']]);
});

/* ------------------------------------------------------------ monthly facts and trends */
console.log('Monthly facts and trends');

const facts = (store, more) => g.buildFacts_(Object.assign({ store: store }, more || {}));
const factAt = (fs, prop, period) => fs.filter(f => f.property === prop && f.period === period)[0];
const trend = (fs, key, opts, prop) => g.buildFactTrend_(fs, ['TST1', 'TST2'], prop || 'TST1', key, '2026-10', 24, opts);

test('a fact per property-month: P&L actual and budget, days, stage', () => {
  const fs = facts(sampleStore());
  const oct = factAt(fs, 'TST1', '2026-10');
  same([oct.stage, oct.days, oct.dataDays, oct.mtdShare, oct['a.OPERATING_INCOME'], oct['b.NET_SALES']], ['preliminary', 31, 31, 1, 320600, 600000]);
  same(factAt(fs, 'TST1', '2026-12').stage, '', 'a budget month with no actuals yet');
  same(fs.map(g.factRow_).map(g.factFromRow_).map(g.factRow_), fs.map(g.factRow_), 'round trip through the sheet');
});

test('trends from the facts: 24 months, budget and last year', () => {
  const t = trend(facts(sampleStore()), 'OI_PCT');
  same([t.points.length, t.points[23].period, t.unit], [24, '2026-10', 'pct']);
  assert.ok(t.points[23].budget != null && t.points[23].ly != null);
  same(t.points[0].actual, null, 'Nov 2024 not on file');
  near(t.points[23].actual, 320600 / 640000 * 100, 0.001);
});

test('discounts and comps, cost of sales % of its own sales, sales mix', () => {
  const fs = facts(sampleStore());
  const last = key => trend(fs, key).points[23];
  near(last('COMPS_PCT').actual, 20000 / 660000 * 100, 0.001);
  near(last('FOOD_COST_PCT').actual, 110000 / 400000 * 100, 0.001);
  near(last('BEV_COST_PCT').actual, 58000 / 240000 * 100, 0.001);
  near(last('LIQUOR_COST_PCT').actual, 30000 / 150000 * 100, 0.001);
  near(last('BEV_MIX_PCT').actual, 240000 / 640000 * 100, 0.001);
  near(last('FOOD_COST_PCT').budget, 110000 / 420000 * 100, 0.001, 'budget from the GL rows');
});

test('month to date: dollar lines are projected to the full month, ratios are not', () => {
  const fs = facts(sampleStore(undefined, '2026-10-15'));
  const oct = factAt(fs, 'TST1', '2026-10');
  same([oct.stage, oct.dataDays], ['mtd', 15]);
  assert.ok(oct.mtdShare > 0 && oct.mtdShare < 1, String(oct.mtdShare));
  const ns = trend(fs, 'NET_SALES').points[23];
  same([ns.projected, ns.raw], [true, 640000]);
  near(ns.actual, 640000 / oct.mtdShare, 0.01);
  const oi = trend(fs, 'OI_PCT').points[23];
  same(oi.projected, false);
  near(oi.actual, 320600 / 640000 * 100, 0.001);
});

test('same store: only properties with the same month last year', () => {
  const s = sampleStore();
  const r = g.parsedToRows_(parse(sideBySide('10/31/2026', [['TST2 - Harbor House', amounts(1)]])), '2026-11-20', 'x', 15);
  const both = g.rowsToStore_({ actuals: r.actuals }, [], {});
  s.actuals.TST2 = both.actuals.TST2;
  const fs = facts(s);
  const all = trend(fs, 'NET_SALES', {}, 'ALL').points[23], ss = trend(fs, 'NET_SALES', { sameStore: true }, 'ALL').points[23];
  same([all.properties, all.actual, ss.properties, ss.actual], [2, 1280000, 1, 640000]);
  assert.ok(ss.ly != null && all.ly == null, 'last year only where the same properties have it');
});

test('labor: weeks split across months by day; hourly FOH and BOH from the job code groups', () => {
  const week = { week: '2026-09-28', property: 'TST1', stage: 'actual', sales: { net: 7000 } };
  const z = { a: 0, s: 0, o: 0, ot: 0, aa: 0, sa: 0, oa: 0 };
  const jobs = [
    { week: '2026-09-28', property: 'TST1', job: 'Server', totals: Object.assign({}, z, { a: 70, s: 63, aa: 700 }), extra: { otPremium: 0, addedHrs: 7 } },
    { week: '2026-09-28', property: 'TST1', job: 'Line Cook', totals: Object.assign({}, z, { a: 35, s: 35, ot: 7, aa: 525 }), extra: { otPremium: 70, addedHrs: 0 } },
    { week: '2026-09-28', property: 'TST1', job: 'Chef', totals: Object.assign({}, z, { s: 50 }) }];
  const groupOf = g.laborGroupFn_({ server: 'FOH', 'line cook': 'BOH', chef: 'MGMT' });
  const fs = facts(null, { laborWeeks: [week, Object.assign({}, week, { week: '2026-10-05', stage: 'schedule' })], laborJobs: jobs, groupOf: groupOf });
  const sep = factAt(fs, 'TST1', '2026-09'), oct = factAt(fs, 'TST1', '2026-10');
  same([sep.labDays, sep.labSales, sep.labFohHrs, sep.labBohHrs, sep.labMgmtHrs], [3, 3000, 30, 15, 21.43]);
  same([oct.labDays, oct.labSales, oct.labHrs, oct.labOtPremium], [4, 4000, 60, 40], 'a schedule week is not counted');
  const t = g.buildFactTrend_(fs, ['TST1'], 'TST1', 'LAB_SALES_PER_HR', '2026-10', 2);
  same(t.points.map(p => Math.round(p.actual * 100) / 100), [66.67, 66.67]);
  near(g.buildFactTrend_(fs, ['TST1'], 'TST1', 'LAB_OT_WEEK', '2026-10', 1).points[0].actual, 70, 0.01);
  same(g.buildFactTrend_(fs, ['TST1'], 'TST1', 'LAB_HOURLY_PCT', '2026-10', 1).points[0].budget, null, 'no budget for labor trends');
});

test('inventory: counts added up by P&L line, days on hand against the month\'s cost', () => {
  const check = (label, food, wine) => ({ property: 'TST1', period: '2026-10', label: label, current: food + wine, priceEffect: 100, qtyEffect: -50,
    summary: { pnl: { '5002': [food, 0], '5500': [wine, 0] }, wentToZero: { items: 1, value: 20 } } });
  const fs = facts(sampleStore(), { invChecks: [check('Kitchen', 10000, 0), check('Bar', 500, 4000)] });
  const oct = factAt(fs, 'TST1', '2026-10');
  same([oct.invCounts, oct.invTotal, oct.invFood, oct.invWine, oct.invPriceEffect, oct.invWentToZero], [2, 14500, 10500, 4000, 200, 40]);
  near(trend(fs, 'INV_DAYS_FOOD').points[23].actual, 10500 / (110000 / 31), 0.001);
  same(trend(fs, 'INV_DAYS_FOOD').points[22].actual, null, 'no count in September');
});

test('menu audit snapshots are kept when the facts are rebuilt', () => {
  const snap = { items: 40, linked: 30, toast: 20, priceOff: 5, at: '2026-10-20T10:00:00Z' };
  const first = facts(sampleStore(), { menu: { 'TST1|2026-10': snap } });
  const again = facts(sampleStore(), { previous: first });
  same([factAt(again, 'TST1', '2026-10').menuLinked, factAt(again, 'TST1', '2026-10').menuAt], [30, snap.at]);
  near(trend(again, 'MENU_LINKED_PCT').points[23].actual, 75, 0.001);
});

/* ------------------------------------------------- reading through the endpoints */
console.log('Storage: endpoints (against the Apps Script stand-in)');
const fs = require('fs'), path = require('path'), vm = require('vm');
const mock = require('./gas_mock');

function app() {
  const ctx = vm.createContext({ console: console, Math: Math, JSON: JSON, Date: Date });
  mock.installGasMock(ctx, { user: 'robert.stevenson@atlasrestaurantgroup.com' });
  h.APP_FILES.forEach(f => vm.runInContext(fs.readFileSync(path.join(h.ROOT, f), 'utf8'), ctx, { filename: f }));
  ctx.setup();
  return ctx;
}
/** Apps Script starts every call afresh: forget what this "call" read. */
const newCall = a => vm.runInContext('ROWS_MEMO_ = {}; VERSIONS_MEMO_ = null; CONFIG_MEMO_ = null;', a);
const reads = (a, fn) => { const before = a.__stats.reads; const out = fn(); return { n: a.__stats.reads - before, out: out }; };
const twoProps = () => sideBySide('10/31/2026', [['TST1 - Sample Grill', amounts(1)], ['TST2 - Harbor House', amounts(1.2)]]);

test('a second call reads the P&L from the cache; a change is read again from the sheet', () => {
  const a = app();
  a.commitPnlUpload(twoProps(), 'pnl.csv', '2026-11-20');
  newCall(a);
  Object.keys(a.__cache).forEach(k => delete a.__cache[k]);   // the upload's own reads filled it
  const first = reads(a, () => a.getPortfolio('2026-10', 'month'));
  newCall(a);
  const second = reads(a, () => a.getPortfolio('2026-10', 'month'));
  same(second.out, first.out, 'the same report');
  assert.ok(second.n < first.n, 'cached: ' + second.n + ' sheet reads against ' + first.n);
  assert.ok(Object.keys(a.__cache).some(k => /^rows:actuals:/.test(k)));
  newCall(a);
  a.removeMonth('TST2', '2026-10');
  newCall(a);
  const after = reads(a, () => a.getPortfolio('2026-10', 'month'));
  same(after.out.rows.filter(r => r.onFile).map(r => r.code), ['TST1'], 'the removal, not the cached rows');
  // Without the cache the answer is the same.
  newCall(a);
  Object.keys(a.__cache).forEach(k => delete a.__cache[k]);
  same(a.getPortfolio('2026-10', 'month'), after.out);
});

test('Detail is read for one property only, and only where a view uses it', () => {
  const a = app();
  a.commitPnlUpload(twoProps(), 'pnl.csv', '2026-11-20');
  const ss = a.dataSpreadsheet_();
  const all = a.readDataRows_(ss, 'detail');
  assert.ok(a.isSorted_(all, a.byPropertyThenPeriod_));
  newCall(a);
  const tst2 = a.readDataRowsFor_(ss, 'detail', 2, 'TST2');
  same(tst2, all.filter(r => r[1] === 'TST2'));
  newCall(a);
  const s = a.loadStore_(ss);
  same([Object.keys(s.detail).length, s.actuals.TST1['2026-10'].lines['5300'].parent], [0, '5185'], 'no detail, sub-lines all the same');
  newCall(a);
  same(Object.keys(a.loadStore_(ss, { detail: 'TST1' }).detail), ['TST1']);
});

test('data saved by an older version moves to the current layout on first use', () => {
  const a = app();
  const ss = a.dataSpreadsheet_();
  const b = zeroLinen();
  const r = g.parsedToRows_(parse(twoProps()), '2026-11-20', 'u', 15);
  const legacy = legacyBudgetRows(b, 'TST1');
  a.writeDataRows_(ss, 'budget', legacy);
  a.writeDataRows_(ss, 'actuals', r.actuals.filter(x => x[5] !== 'sub'));
  a.writeDataRows_(ss, 'detail', r.detail.slice().reverse());
  const blank = new Array(5).fill('');
  const item = (week, prop) => [week, prop, 'summary'].concat(blank, ['', '', '']);
  a.writeDataRows_(ss, 'laborItems', [item('2099-01-05', 'TST1'), item('2026-11-09', 'TST1'), item('2026-11-02', 'TST1'), item('2026-10-26', 'TST2')]);
  ss.getSheetByName('Detail').getRange(1, 7).setValue('');               // a heading lost
  ['Tags', 'Bev Items', 'Bev Requests', 'Inventory Counts'].forEach(n => ss.insertSheet(n));
  ss.getSheetByName('_Config').getRange(2, 1, 5, 2).setValues([['Viewers', 'viewer@example.com'], ['Properties', '[]'],
    ['Flag Rules', '{"minDollar":750}'], ['Inventory', '{"reviewers":["rm@example.com"]}'], ['Labor', '{"locations":{"Grill":"TST1"},"jobs":{}}']]);
  const before = g.rowsToStore_({ budget: legacy, actuals: r.actuals.filter(x => x[5] !== 'sub'), detail: r.detail }, [], {});
  a.PropertiesService.getScriptProperties().setProperty('PNL_DATA_LAYOUT', '1');
  newCall(a);
  const ss2 = a.dataSpreadsheet_();
  same(a.PropertiesService.getScriptProperties().getProperty('PNL_DATA_LAYOUT'), '4');
  const names = ss2.getSheets().map(x => x.getName());
  same(['Tags', 'Bev Items', 'Bev Requests', 'Inventory Counts'].filter(n => names.indexOf(n) !== -1), [], 'old tabs deleted');
  same(ss2.getSheetByName('_Config').getRange(2, 1, 5, 1).getValues().map(x => x[0]), ['Properties', 'Flag Rules', 'Labor', '', ''],
    'Viewers and Inventory settings removed');
  same([a.readConfig_(ss2).rules.minDollar, a.readConfig_(ss2).labor.locations], [750, { Grill: 'TST1' }], 'the rest kept');
  const budget = a.readDataRows_(ss2, 'budget');
  same([budget.some(x => x[2] === 'daily'), budget.filter(x => x[2] === 'days').length, budget.filter(x => x[2] === 'glzero').length], [false, 2, 1]);
  assert.ok(a.isSorted_(a.readDataRows_(ss2, 'detail'), a.byPropertyThenPeriod_));
  same(a.readDataRows_(ss2, 'laborItems').map(x => x[0] + ' ' + x[1]), ['2026-10-26 TST2', '2026-11-09 TST1', '2099-01-05 TST1'],
    'each property keeps its latest past week and the weeks ahead');
  same(ss2.getSheetByName('Detail').getRange(1, 7).getValue(), 'Upload ID');
  const after = a.loadStore_(ss2);
  same(after.actuals, before.actuals, 'sub-lines now in Actuals');
  same(after.budgets, before.budgets);
  newCall(a);
  const rows = a.readDataRows_(ss2, 'actuals').length;
  a.migrateData_(ss2);
  same(a.readDataRows_(ss2, 'actuals').length, rows, 'running it again changes nothing');
});

test('Monthly Facts are rebuilt by uploads, and Trends read nothing else', () => {
  const a = app();
  a.commitPnlUpload(twoProps(), 'pnl.csv', '2026-11-20');
  const ss = a.dataSpreadsheet_();
  same(a.readDataRows_(ss, 'facts').map(r => r[0] + ' ' + r[1]), ['TST1 2026-10', 'TST2 2026-10']);
  newCall(a);
  const before = a.__stats.reads;
  vm.runInContext('readDataRows_ = (function (orig) { return function (ss, key) { __trendReads.push(key); return orig(ss, key); }; })(readDataRows_);', Object.assign(a, { __trendReads: [] }));
  const t = a.getTrends('ALL', ['NET_SALES', 'COMPS_PCT'], '2026-10', 12, { sameStore: false });
  same(a.__trendReads, ['facts']);
  same([t[0].points[11].actual, t[0].points[11].properties], [640000 + 768000, 2]);
  assert.ok(a.__stats.reads >= before);
  newCall(a);
  a.removeMonth('TST2', '2026-10');
  same(a.readDataRows_(ss, 'facts').map(r => r[0]), ['TST1']);
  assert.ok(a.getBootstrap().trendDefs.some(d => d.key === 'FOOD_COST_PCT' && d.unit === 'pct'));
});

test('the settings are read once per call', () => {
  const a = app();
  newCall(a);
  const r = reads(a, () => { const ss = a.dataSpreadsheet_(); a.readConfig_(ss); return a.readConfig_(ss).properties; });
  same([r.out, r.n], [[], 1]);
  const ss = a.dataSpreadsheet_();
  const c = a.readConfig_(ss); c.properties.push({ code: 'X', name: 'X', active: true });
  same(a.readConfig_(ss).properties, [], 'each caller gets its own copy');
  a.writeConfig_(ss, c);
  same(a.readConfig_(ss).properties.map(p => p.code), ['X']);
});

console.log('\n' + passed + ' passed' + (process.exitCode ? ', some FAILED' : ''));

console.log('');
require('./inventory_tests.js');

console.log('');
require('./labor_tests.js');

console.log('');
require('./menu_audit_tests.js');

console.log('');
require('./payroll_tests.js');
