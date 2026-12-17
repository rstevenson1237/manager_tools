/*
 * Made-up exports in the layouts of Toast's Payroll Export, Payment Details
 * and Sales Summary, and PDP's grid export, for the payroll review tests.
 * Every name and amount is invented. The pay period is Mon 2 Nov – Sun 15 Nov
 * 2026, and each problem the review looks for is planted once:
 *   Lee, Sam        hours in Toast, not in PDP
 *   Gus Ghost       hours in PDP, not in Toast
 *   Ray, Al         40 h in Toast, 38 h in PDP
 *   Kay, Mo         Toast $18.00, PDP $17.00
 *   Smithe, Johnathan  "Smith Jonathan" in PDP; overtime at a tipped rate, paid right (1.5 × $3.63)
 *   Poe, Ann        a busser whose tips do not reach the $16 company minimum (both weeks)
 *   Borrow, Bea     paid under another company code (XX9), and below the minimum
 *   Roe, Rick       overtime paid at his rate, not 1.5 ×, in Toast; a second rate in week 2 (fine)
 *   BAR, BAR        a ghost terminal pooling bar tips (one gratuity paid as Other)
 *   week 2          PDP shares $20.00 less than Toast
 */
const csv = rows => rows.map(r => r.map(v => { const s = String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n';

const START = '2026-11-02';

function toastCsv() {
  const H = ['Employee', 'Job Title', 'Regular Hours', 'Overtime Hours', 'Hourly Rate', 'Regular Pay', 'Overtime Pay', 'Total Pay', 'Net Sales', 'Declared Tips',
    'Non-Cash Tips', 'Total Tips', 'Tips Withheld', 'Total Gratuity', 'Employee ID', 'Job Code', 'Location', 'Location Code'];
  const r = (emp, job, reg, ot, rate, tips, grat, wh, id, otPay) => [emp, job, reg, ot, rate.toFixed(2), (reg * rate).toFixed(2), (otPay != null ? otPay : ot * rate * 1.5).toFixed(2), '', 0, '', tips, tips, wh || 0, grat || 0, id || 'ID' + emp.length, '', 'Sample Grill', ''];
  return csv([H,
    r('BAR, BAR', 'Bartender Ghost', 60, 0, 0, 900, 100, 20, ''),
    r('Borrow, Bea', 'Server', 4, 0, 3.63, 0, 0),
    r('Doe, Jane', 'Server', 30, 0, 3.63, 200, 50, 5),
    r('Kay, Mo', 'Cook', 40, 0, 18, 0, 0),
    r('Lee, Sam', 'Host', 10, 0, 17, 0, 0),
    r('Poe, Ann', 'Busser', 20, 0, 5.5, 0, 0),
    r('Ray, Al', 'Dishwasher', 40, 0, 16, 0, 0),
    r('Roe, Rick', 'Cook', 80, 2, 18, 0, 0, 0, '', 36),
    r('Roe, Rick', 'Prep', 2, 0, 20, 0, 0),
    r('Smithe, Johnathan', 'Bartender', 38, 3, 3.63, 0, 0)
  ]);
}

/** One payment per row: [order date, server, tip, gratuity, status, type]. */
const PAYMENTS = [
  ['11/2/26 6:10 PM', 'Jane Doe', 40, 0, 'CAPTURED', 'Credit'],
  ['11/3/26 1:30 AM', 'BAR BAR', 60, 0, 'CAPTURED', 'Credit'],       // business day Nov 2
  ['11/4/26 7:00 PM', 'BAR BAR', 300, 0, 'CAPTURED', 'Credit'],
  ['11/5/26 8:00 PM', 'BAR BAR', 0, 100, 'CAPTURED', 'Other'],       // an event redemption
  ['11/6/26 9:00 PM', 'Jane Doe', 60, 50, 'CAPTURED', 'Credit'],
  ['11/7/26 9:00 PM', 'Jane Doe', 25, 0, 'DENIED', 'Credit'],        // not shared
  ['11/8/26 12:00 PM', 'Default Online Ordering', 5, 0, 'CAPTURED', 'Other'],
  ['11/10/26 7:00 PM', 'BAR BAR', 240, 0, 'CAPTURED', 'Credit'],
  ['11/12/26 7:00 PM', 'Jane Doe', 100, 0, 'CAPTURED', 'Credit'],
  ['11/14/26 10:00 PM', 'BAR BAR', 300, 0, 'CAPTURED', 'Credit'],
  ['11/15/26 1:00 PM', 'Jane Doe', 0, 0, 'CAPTURED', 'Cash'],        // nothing to keep
  ['11/20/26 1:00 PM', 'Jane Doe', 9, 0, 'CAPTURED', 'Credit']       // after the period
];
function paymentsCsv() {
  return csv([['Paid Date', 'Order Date', 'Server', 'Tip', 'Gratuity', 'Status', 'Type']].concat(PAYMENTS.map(p => [p[0], p[0]].concat(p.slice(1).map(String)))));
}
// Counted (captured, in the period): week 1 = 40+60+300+100+60+50+5 = 615; week 2 = 240+100+300 = 640.
const WEEK_TOAST = { 1: 615, 2: 640 };

function pdpCsv(over) {
  over = over || {};
  const H = ['Co Code', 'Batch#', 'Employee', 'File #', 'Allocation Code', 'Temp Department', 'Earning Type', 'Collection ID', 'Hours Earning Code', 'Temp Rate', 'Hours',
    'Amount Earning Code', 'Amount', 'Note', 'Filter Co Code', 'FLSA Workweek'];
  const hrs = (co, emp, file, code, rate, h, wk, note) => [co, '', emp, file, '3', '001000', 'HE', 'regularearnings', code, rate.toFixed(2), h.toFixed(2), '', '', note || '', '', wk];
  const amt = (co, emp, file, a, wk) => [co, '', emp, file, '3', '001000', 'E', 'codedearnings', '', '', '', 'T', a.toFixed(2), '', '', wk];
  // Week 1 shares 615 × 98% = 602.70; week 2 should share 640 × 98% = 627.20 but PDP shares 607.20.
  const w2 = over.week2 == null ? 607.2 : over.week2;
  const rows = [
    hrs('TS1', 'Doe Jane', '000101', 'R', 3.63, 15, '1', 'Default position assignment applied !'), hrs('TS1', 'Doe Jane', '000101', 'R', 3.63, 15, '2'),
    amt('TS1', 'Doe Jane', '000101', 300, '1'), amt('TS1', 'Doe Jane', '000101', 186, '2'),
    hrs('TS1', 'Kay Mo', '000102', 'R', 17, 40, '1'),
    hrs('TS1', 'Poe Ann', '000103', 'R', 5.5, 10, '1'), hrs('TS1', 'Poe Ann', '000103', 'R', 5.5, 10, '2'),
    amt('TS1', 'Poe Ann', '000103', 20, '1'), amt('TS1', 'Poe Ann', '000103', 100, '2'),
    hrs('TS1', 'Ray Al', '000104', 'R', 16, 38, '1'),
    hrs('TS1', 'Roe Rick', '000105', 'R', 18, 40, '1'), hrs('TS1', 'Roe Rick', '000105', 'R', 18, 40, '2'), hrs('TS1', 'Roe Rick', '000105', 'O', 18, 2, '2'), hrs('TS1', 'Roe Rick', '000105', 'R', 20, 2, '2'),
    hrs('TS1', 'Smith Jonathan', '000106', 'R', 3.63, 18, '1'), hrs('TS1', 'Smith Jonathan', '000106', 'R', 3.63, 20, '2'), hrs('TS1', 'Smith Jonathan', '000106', 'O', 3.63, 3, '2'),
    amt('TS1', 'Smith Jonathan', '000106', 282.7, '1'), amt('TS1', 'Smith Jonathan', '000106', 285, '2'),
    hrs('TS1', 'Ghost Gus', '000107', 'R', 16, 5, '2'),
    hrs('XX9', 'Borrow Bea', '009001', 'R', 3.63, 4, '2'), amt('XX9', 'Borrow Bea', '009001', w2 - 186 - 100 - 285, '2')
  ];
  const sumH = rows.reduce((s, r) => s + (Number(r[10]) || 0), 0), sumA = rows.reduce((s, r) => s + (Number(r[12]) || 0), 0);
  rows.push(['Totals:', '', '', '', '', '', '', '', '', '', sumH.toFixed(2), '', (over.badTotal ? sumA + 10 : sumA).toFixed(2), '', '', '']);
  return csv([H].concat(rows));
}

/** The Sales Summary's CSVs: name → text. */
function salesFiles(over) {
  over = over || {};
  const tips = over.tips == null ? 1105 : over.tips;   // captured tips in the period: 40+60+300+60+5+240+100+300
  return {
    'Tip summary.csv': csv([['Tips collected', 'Tips refunded', 'Total tips', 'Tips withheld', 'Tips after withholding'], [tips, 0, tips, -25, tips - 25]]),
    'Revenue summary.csv': csv([['Net sales', 'Gratuity', 'Tax amount', 'Tips', 'Total'], [50000, 150, 3000, tips, 54255]]),
    'Sales by day.csv': csv([['yyyyMMdd', 'Net sales', 'Total orders', 'Total guests'], ['20261102', 3000, 10, 20], ['20261115', 4000, 12, 30]]),
    'Day of week (totals).csv': csv([['Day of week', 'Net sales'], ['Mon', 3000]])
  };
}

module.exports = { START, PAYMENTS, WEEK_TOAST, toastCsv, paymentsCsv, pdpCsv, salesFiles };
