/*
 * Tests for the payroll review: Payroll.gs on its own, then the endpoints
 * (PayrollApi.gs with Code.gs, Store.gs …) against the in-memory Apps Script
 * stand-in. Run with:
 *   node pnl_tracker/tests/payroll_tests.js
 * (run_tests.js runs it too). All data is made up (payroll_sample.js).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const h = require('./harness');
const mock = require('./gas_mock');
const S = require('./payroll_sample');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n       ')); process.exitCode = 1; }
}
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);

const g = h.loadGs(['Payroll.gs']);
const parse = text => h.parseCsv(text.replace(/^\uFEFF/, ''));
const salesParts = over => { const o = {}; const f = S.salesFiles(over); Object.keys(f).forEach(n => { const rows = parse(f[n]); const k = g.prDetect_(rows); if (k && k.indexOf('sales:') === 0) o[k.slice(6)] = rows; }); return o; };
const FILES = { toast: { file: 'PayrollExport_2026_11_02-2026_11_15.csv', start: S.START, end: '2026-11-15' }, payments: { file: 'PaymentDetails_2026_11_02-2026_11_15.csv', start: S.START, end: '2026-11-15' },
  pdp: { file: 'export_from_grid_export_1.csv' }, sales: { file: 'SalesSummary_2026-11-02_2026-11-15.zip', start: S.START, end: '2026-11-15' } };
const review = over => {
  over = over || {};
  return g.prBuildReview_(Object.assign({
    property: 'TST1', start: S.START, files: FILES,
    toast: g.prParseToast_(parse(S.toastCsv())).rows,
    payments: g.prParsePayments_(parse(S.paymentsCsv())).rows.filter(p => p.tip || p.grat),
    pdp: g.prParsePdp_(parse(S.pdpCsv(over.pdp))).rows,
    sales: g.prParseSales_(salesParts(over.sales)).summary, settings: {}, daily: {}
  }, over.d || {}));
};
const find = (r, id) => r.findings.filter(f => f.id === id)[0];

/* ------------------------------------------------------------------ reading */
console.log('Payroll: reading the files');

test('each export is recognised by its columns', () => {
  same([S.toastCsv(), S.paymentsCsv(), S.pdpCsv(), 'a,b\n1,2\n'].map(t => g.prDetect_(parse(t))), ['toast', 'payments', 'pdp', null]);
  const f = S.salesFiles();
  same(Object.keys(f).map(n => g.prDetect_(parse(f[n]))), ['sales:tipSummary', 'sales:revenueSummary', 'sales:salesByDay', null]);
});

test('pay period dates come from Toast file names', () => {
  same(g.prPeriodFromName_('PaymentDetails_2026_11_23-2026_12_06_1.csv'), { start: '2026-11-23', end: '2026-12-06' });
  same(g.prPeriodFromName_('SalesSummary_2026-11-23_2026-12-06.zip'), { start: '2026-11-23', end: '2026-12-06' });
  same(g.prPeriodFromName_('export_from_grid_export_1797471540778.csv'), null);
});

test('payments: a business day runs 5am to 5am', () => {
  const p = g.prParsePayments_(parse(S.paymentsCsv())).rows;
  same([p[1].day, p[1].time, p[0].day], ['2026-11-02', '1:30 AM', '2026-11-02']);
  same(g.prParseDateTime_('11/23/2026 13:05'), { day: '2026-11-23', minutes: 785 });
  same(g.prParseDateTime_('12/1/26 12:15 AM'), { day: '2026-12-01', minutes: 15 });
});

test('PDP: hours and tip rows, the default position, and the Totals line checked', () => {
  const p = g.prParsePdp_(parse(S.pdpCsv()));
  same([p.rows.length, p.warnings.length], [22, 0]);
  same([p.rows[0].hcode, p.rows[0].deflt, p.rows[2].acode, p.rows[2].amount], ['R', true, 'T', 300]);
  assert.ok(/do not add up/.test(g.prParsePdp_(parse(S.pdpCsv({ badTotal: true }))).warnings[0]));
});

test('names: "Last, First" and "First Last" read alike; ghosts and typos', () => {
  same([g.prNameKey_('Gordon, Justin'), g.prNameKey_('Justin  Gordon'), g.prNameKey_('Pm Bar, PM Bar')], ['gordon justin', 'gordon justin', 'bar bar pm pm']);
  same([g.prIsGhost_('AM BAR, AM BAR', 'Bartender'), g.prIsGhost_('Doe, Jane', 'Private Dining Ghost 1'), g.prIsGhost_('Doe, Jane', 'Server')], [true, true, false]);
  same([g.prSimilarKeys_('johnathan smithe', 'jonathan smith'), g.prSimilarKeys_('kenya megan swilling', 'kenya swilling'), g.prSimilarKeys_('al ray', 'al roe')], [true, true, false]);
});

test('sales summary: the tip, gratuity and withheld totals and the days', () => {
  const s = g.prParseSales_(salesParts()).summary;
  same([s.tips, s.grat, s.tipsWithheld, s.firstDay, s.lastDay], [1105, 150, 25, '2026-11-02', '2026-11-15']);
});

/* ------------------------------------------------------------------ checks */
console.log('Payroll: the checks');

test('tip pool: Toast less 2% by FLSA week against PDP, week 2 short by $20', () => {
  const r = review();
  same(r.pool.weeks.map(w => [w.toast, w.expected, w.pdp, w.diff]), [[615, 602.7, 602.7, 0], [640, 627.2, 607.2, -20]]);
  const f = find(r, 'tips:week2');
  same([f.level, f.amount], ['fix', -20]);
  assert.ok(/short of Toast for week 2 \(Nov 9 – Nov 15\)/.test(f.title));
  assert.ok(!find(r, 'tips:week1'));
  assert.ok(/Enter PDP's daily totals/.test(f.lines[1]));
});

test('tip pool: PDP daily totals typed in point at the day', () => {
  const r = review({ d: { daily: { '2026-11-10': 215.2, '2026-11-12': 98 } } });
  const f = find(r, 'tips:week2');
  same(f.lines.slice(1), ['Nov 10: PDP $215.20, Toast $235.20 (short by $20.00). Re-sync this day in PDP.']);
});

test('tip pool: declined, voided and outside-the-period payments are counted apart', () => {
  const r = review();
  same([r.pool.excluded.count, r.pool.excluded.amount, r.pool.outside.count, r.pool.outside.days], [1, 25, 1, ['2026-11-20']]);
  same([find(r, 'tips:excluded').level, find(r, 'tips:outside').level], ['info', 'info']);
});

test('the payment details must match the Sales Summary', () => {
  assert.ok(!find(review(), 'files:salesTie'));
  const f = find(review({ sales: { tips: 1200 } }), 'files:salesTie');
  same(f.level, 'fix');
  assert.ok(/Tips: Sales Summary \$1,200.00, payment details \$1,105.00/.test(f.lines[0]));
});

test('hours: missing either side, hours, rates, names and company code', () => {
  const r = review();
  same(find(r, 'hours:noPdp').lines.map(l => l.split(':')[0]), ['Lee, Sam']);
  same(find(r, 'hours:noToast').lines.map(l => l.split(':')[0]), ['Ghost Gus']);
  assert.ok(/Ray, Al: Toast 40.00 h, PDP 38.00 h \(-2.00 h in PDP\)/.test(find(r, 'hours:hours').lines[0]));
  assert.ok(/Kay, Mo: Toast 40.00 h at \$18.00; PDP 40.00 h at \$17.00/.test(find(r, 'hours:rates').lines[0]));
  assert.ok(/Toast "Smithe, Johnathan", PDP "Smith Jonathan"/.test(find(r, 'hours:names').lines[0]));
  const c = find(r, 'hours:codeXX9');
  same([c.level, r.coCode], ['fix', 'TS1']);
  assert.ok(/Borrow, Bea/.test(c.lines[1]));
  same(r.ghosts.map(x => x.name), ['BAR, BAR']);
  same([r.summary.employees, r.summary.matched, r.summary.unmatched], [9, 7, 2]);
  const smith = r.people.filter(p => p.key === 'johnathan smithe')[0];
  same([smith.level, smith.status], ['check', ['Name differs']]);
});

test('pay rules: the company minimum wage and overtime', () => {
  const r = review();
  const t = find(r, 'pay:minWage');
  same([t.level, t.amount, r.topUp.total, r.summary.topUp], ['info', 103.28, 103.28, 103.28]);
  same(r.topUp.rows.map(x => [x.name, x.week, x.amount]), [['Borrow, Bea', '2', 13.28], ['Poe, Ann', '1', 85], ['Poe, Ann', '2', 5]]);
  assert.ok(/^2 employees below the \$16.00 company minimum: \$103.28/.test(t.title));
  assert.ok(/^Poe, Ann, week 1: 10.00 h below \$16.00 paid \$55.00 \+ \$20.00 tip share = \$7.50 an hour. Top-up \$85.00/.test(t.lines[1]));
  // Overtime at a tipped rate is 1.5 × that rate: Smithe's is right; Roe's Toast overtime is paid at 1 ×.
  const o = find(r, 'pay:otPay');
  same([o.level, o.amount, o.lines.length], ['fix', 18, 1]);
  assert.ok(/^Roe, Rick, Cook: 2.00 h at \$18.00 should pay \$54.00/.test(o.lines[0]));
  const m = find(r, 'pay:otRate');
  same([m.level, m.lines.length], ['check', 2]);
  assert.ok(/^Roe, Rick, week 2: 2.00 h overtime at \$18.00 in a week worked at 2 rates/.test(m.lines[0]));
  // A lower minimum clears the top-ups.
  const low = review({ d: { settings: { minWage: 7.25 } } });
  same([!!find(low, 'pay:minWage'), low.topUp.rows.length], [false, 0]);
});

test('pay rules: PDP\'s default position', () => {
  const f = find(review(), 'pay:defaultTipped');
  same([f.level, f.lines[1]], ['check', 'Doe, Jane: Server $3.63 (15.00 h).']);
});

test('Toast payroll export against the payments: tips it gives to nobody', () => {
  const f = find(review(), 'tips:unassigned');
  assert.ok(f.lines.some(l => /^Default Online Ordering: \$5.00 tips not in Toast's payroll export \(no employee/.test(l)));
});

test('2% withholding: explained by payment type, nothing paid back', () => {
  const r = review();
  same(r.withheld.rows.map(x => [x.type, x.base, x.amount]), [['credit', 1150, 23], ['other', 105, 2.1]]);
  const f = find(r, 'withheld:withheld');
  same([f.level, f.amount], ['info', 25.1]);
  same(r.withheld.total, Math.round((r.pool.totals.toast - r.pool.totals.expected) * 100) / 100);
});

test('missing files and dates that disagree', () => {
  const r = review({ d: { files: { toast: FILES.toast, payments: Object.assign({}, FILES.payments, { start: '2026-10-19', end: '2026-11-01' }) }, sales: null } });
  same(find(r, 'files:missing').title, 'Not uploaded: PDP payroll export');
  same(find(r, 'files:noSales').level, 'info');
  assert.ok(!find(review(), 'files:noSales'));
  assert.ok(/Toast payment details: Oct 19 – Nov 1, 2026/.test(find(r, 'files:dates').lines[1]));
  assert.ok(!find(r, 'hours:noPdp'), 'no hours check without PDP');
});

test('findings come fix first, and the summary counts them', () => {
  const r = review();
  const order = r.findings.map(f => f.level);
  same(order, order.slice().sort((a, b) => ['fix', 'check', 'info'].indexOf(a) - ['fix', 'check', 'info'].indexOf(b)));
  same([r.summary.fix, r.summary.check, r.summary.poolDiff], [r.counts.fix, r.counts.check, -20]);
});

/* ------------------------------------------------------------------ endpoints */
console.log('Payroll: the endpoints');

function app(user) {
  const ctx = vm.createContext({ console: console, Math: Math, JSON: JSON, Date: Date });
  mock.installGasMock(ctx, { user: 'robert.stevenson@atlasrestaurantgroup.com' });
  h.APP_FILES.forEach(f => vm.runInContext(fs.readFileSync(path.join(h.ROOT, f), 'utf8'), ctx, { filename: f }));
  ctx.setup();
  const ss = ctx.dataSpreadsheet_();
  const cfg = ctx.readConfig_(ss);
  cfg.properties = [{ code: 'TST1', name: 'Sample Grill', active: true }, { code: 'TST2', name: 'Harbor House', active: true }];
  ctx.writeConfig_(ss, cfg);
  if (user) ctx.__setUser(user);
  return ctx;
}
const sales = () => { const f = S.salesFiles(); return Object.keys(f).map(n => ({ name: n, text: f[n], zip: 'SalesSummary_2026-11-02_2026-11-15.zip' })); };
const allFiles = () => [{ name: 'PayrollExport_2026_11_02-2026_11_15.csv', text: S.toastCsv() }, { name: 'PaymentDetails_2026_11_02-2026_11_15.csv', text: S.paymentsCsv() },
  { name: 'export_from_grid_export_1.csv', text: S.pdpCsv() }].concat(sales());

test('setup adds the four payroll tabs', () => {
  const n = app().dataSpreadsheet_().getSheets().map(s => s.getName());
  ['Payroll Periods', 'Payroll Toast', 'Payroll Payments', 'Payroll PDP'].forEach(x => assert.ok(n.indexOf(x) !== -1, x));
});

test('preview reads every file and writes nothing; the Toast location suggests the property', () => {
  const a = app();
  const p = a.previewPayrollUpload('TST2', allFiles());
  same(p.items.map(i => i.kind), ['toast', 'payments', 'pdp', 'sales']);
  same([p.start, p.newPeriod, p.suggest], ['2026-11-02', false, 'TST1']);
  assert.ok(/looks like another property/.test(p.warnings[0]));
  same(a.readDataRows_(a.dataSpreadsheet_(), 'payPayments').length, 0);
  const bad = a.previewPayrollUpload('TST1', [{ name: 'x.csv', text: 'a,b\n1,2\n' }]);
  same([bad.ready, /Not recognised/.test(bad.items[0].error)], [false, true]);
});

test('commit saves the period; the report and dashboard read it', () => {
  const a = app();
  const c = a.commitPayrollUpload('TST1', allFiles());
  same(c.saved.length, 4);
  const ss = a.dataSpreadsheet_();
  same(a.readDataRows_(ss, 'payPayments').length, 11, 'payments with no tip are not kept');
  const r = a.getPayrollReport('TST1').review;
  same([r.start, r.end, r.summary.poolDiff, r.counts.fix], ['2026-11-02', '2026-11-15', -20, review().counts.fix]);
  const home = a.getPayrollHome();
  const p = home.properties.filter(x => x.code === 'TST1')[0];
  same([p.start, p.summary.fix, Object.keys(p.files).sort()], ['2026-11-02', r.counts.fix, ['payments', 'pdp', 'sales', 'toast']]);
  assert.ok(a.readDataRows_(ss, 'uploads').some(u => u[4] === 'payroll: pdp'));
});

test('one pay period per property: a new period replaces the old one; settings stay', () => {
  const a = app();
  a.commitPayrollUpload('TST1', allFiles());
  a.commitPayrollUpload('TST2', allFiles());
  a.savePayrollSettings('TST1', { minWage: 7.25 });
  const next = [{ name: 'PaymentDetails_2026_11_16-2026_11_29.csv', text: 'Order Date,Server,Tip,Gratuity,Status,Type\n11/17/26 6:00 PM,Jane Doe,10,0,CAPTURED,Credit\n' }];
  const p = a.previewPayrollUpload('TST1', next);
  same([p.newPeriod, p.dropped], [true, ['toast', 'pdp', 'sales']]);
  a.commitPayrollUpload('TST1', next);
  const ss = a.dataSpreadsheet_();
  same(a.readDataRows_(ss, 'payPdp').filter(r => r[0] === 'TST1').length, 0);
  same(a.readDataRows_(ss, 'payPdp').filter(r => r[0] === 'TST2').length, 22, 'the other property is untouched');
  const rep = a.getPayrollReport('TST1');
  same([rep.review.start, Object.keys(rep.review.files), rep.settings.minWage], ['2026-11-16', ['payments'], 7.25]);
});

test('replacing one file keeps the others; PDP daily totals are saved and used', () => {
  const a = app();
  a.commitPayrollUpload('TST1', allFiles());
  a.commitPayrollUpload('TST1', [{ name: 'export_from_grid_export_2.csv', text: S.pdpCsv({ week2: 627.2 }) }]);
  const r = a.getPayrollReport('TST1').review;
  same([Object.keys(r.files).length, r.summary.poolDiff, !!find(r, 'tips:week2')], [4, 0, false]);
  a.savePayrollDaily('TST1', { '2026-11-02': '100', 'junk': 5, '2026-11-03': '' });
  same(a.getPayrollReport('TST1').review.pool.days[0].pdp, 100);
});

test('remove clears the period but keeps the settings', () => {
  const a = app();
  a.commitPayrollUpload('TST1', allFiles());
  a.savePayrollSettings('TST1', { coCode: 'ts1', minWage: 15 });
  a.removePayrollPeriod('TST1');
  const rep = a.getPayrollReport('TST1');
  same([rep.review, rep.settings.coCode, rep.settings.minWage], [null, 'TS1', 15]);
  same(a.readDataRows_(a.dataSpreadsheet_(), 'payPayments').length, 0);
});

test('only the admins can use the endpoints', () => {
  const a = app('someone@example.com');
  assert.throws(() => a.getPayrollHome(), /do not have access/);
  assert.throws(() => a.commitPayrollUpload('TST1', allFiles()), /do not have access/);
});

console.log('\n' + passed + ' payroll tests passed' + (process.exitCode ? ', some FAILED' : ''));
