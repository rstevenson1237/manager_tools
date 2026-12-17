/*******************************************************************************
 * Payroll.gs — the pay period payroll review: Toast (POS) against PDP (Payday
 * Portal: tip sharing and the payroll connector), one property and one pay
 * period at a time. No Apps Script services: tests/ runs it in Node.
 *
 * THE FILES (each recognised by its columns, in any order)
 *   toast     Toast Payroll Export (PayrollExport_<from>-<to>.csv): hours,
 *             rate, tips and gratuity per employee and job. The older Labor
 *             Summary (hours only) also works; the tip checks then skip.
 *   payments  Toast Payment Details (PaymentDetails_<from>-<to>.csv): Order
 *             Date, Server, Tip, Gratuity, Status, Type, one row per payment.
 *   pdp       PDP's grid export (export_from_grid_export_….csv): one row per
 *             employee, rate and FLSA workweek. Hours rows (R regular, O
 *             overtime) and tip share rows (Amount code T).
 *   sales     Toast Sales Summary (.zip, or the CSVs inside it): the tip,
 *             gratuity and payment totals the other files must agree with.
 *
 * THE TIP POOL. PDP's tip share for an FLSA week is Toast's tips and
 * gratuity for that week's business days (payments CAPTURED or AUTHORIZED,
 * every payment type), less the 2% withholding. Checked on a real period: it
 * ties to the cent in week 1 and within 3 cents in week 2. A business day runs
 * from 5:00am to 5:00am (an order at 1:30am counts for the day before), as in
 * the template sheet this replaces.
 *
 * Every check returns findings: { id, level, area, title, amount, lines }.
 *   level  fix    wrong, to put right before payroll is submitted
 *          check  likely wrong, or needs a look
 *          info   explains a difference; nothing to do
 ******************************************************************************/

const PR_KINDS = ['toast', 'payments', 'pdp', 'sales'];
const PR_KIND_LABELS = { toast: 'Toast payroll export', payments: 'Toast payment details', pdp: 'PDP payroll export', sales: 'Toast sales summary' };
const PR_LEVELS = ['fix', 'check', 'info'];
const PR_AREAS = { files: 'Files', tips: 'Tip pool', hours: 'Hours and employees', pay: 'Pay rules', withheld: '2% withholding' };
/** Defaults for a property's settings. Every one can be changed per property. */
const PR_DEFAULTS = {
  coCode: '',          // PDP company code; blank = the code most of the PDP rows carry
  minWage: 16,         // the company minimum: hours below it, with tips, must reach it each FLSA week
  withholdPct: 0.02,   // taken from tips and gratuity before they are shared
  hoursTol: 0.1,       // hours: differences up to this are rounding
  poolTol: 1,          // tip pool: $ per week treated as rounding
  periodDays: 14
};
/** Files a pay period needs. The Sales Summary is optional: it only proves the payment details are complete. */
const PR_REQUIRED = ['toast', 'payments', 'pdp'];
const PR_COUNTED_STATUS = { CAPTURED: true, AUTHORIZED: true };
const PR_TIP_CODES = { T: true };
const PR_TYPE_LABELS = { credit: 'Credit and debit cards', gift: 'Gift cards', other: 'Other', cash: 'Cash', house: 'House accounts' };
const PR_DAY_CUTOFF_HOURS = 5;
const PR_DEFAULT_NOTE = /default position/i;

/* ================================================================ helpers */

function prNum_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  let s = String(v == null ? '' : v).trim();
  if (!s) return 0;
  const neg = /^\(.*\)$/.test(s);
  s = s.replace(/[$,()\s]/g, '');
  const n = Number(s);
  return isFinite(n) ? (neg ? -n : n) : 0;
}
function prRound_(v) { return Math.round((v + (v >= 0 ? 1e-9 : -1e-9)) * 100) / 100; }
function prMoney_(v) {
  const n = prRound_(Math.abs(v));
  return (v < -0.004 ? '−' : '') + '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function prHrs_(v) { return (Math.round(v * 100) / 100).toFixed(2); }
function prRate_(v) { return (Math.round(v * 100) / 100).toFixed(2); }
function prTrim_(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
/** Header text → column index, lower case. */
function prHeads_(row) {
  const out = {};
  (row || []).forEach(function (h, i) { const k = prTrim_(h).toLowerCase(); if (k && !(k in out)) out[k] = i; });
  return out;
}
function prHas_(heads, names) { return names.every(function (n) { return n in heads; }); }
function prCell_(row, heads, name) { return name in heads ? row[heads[name]] : ''; }

/** 'YYYY-MM-DD' ⇄ day number. */
function prDayNum_(d) { return Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000); }
function prDayStr_(n) {
  const d = new Date(n * 86400000);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
}
function prAddDays_(d, n) { return prDayStr_(prDayNum_(d) + n); }
const PR_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function prDayLabel_(d) { return d ? PR_MONTHS[+d.slice(5, 7) - 1] + ' ' + (+d.slice(8, 10)) : ''; }
function prSpanLabel_(a, b) { return prDayLabel_(a) + ' – ' + prDayLabel_(b) + ', ' + b.slice(0, 4); }

/**
 * "11/23/26 12:58 PM", "11/23/2026 13:05", "2026-11-23 12:58" → { day, minutes }.
 * Returns null when it cannot be read.
 */
function prParseDateTime_(s) {
  s = prTrim_(s);
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:[ T,]+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?)?/.exec(s);
  let y, mo, d, h = 0, mi = 0;
  if (m) {
    y = +m[3]; if (y < 100) y += 2000; mo = +m[1]; d = +m[2];
    if (m[4] != null) { h = +m[4]; mi = +m[5]; if (m[6]) { const pm = /p/i.test(m[6]); if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; } }
  } else {
    m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(s);
    if (!m) return null;
    y = +m[1]; mo = +m[2]; d = +m[3];
    if (m[4] != null) { h = +m[4]; mi = +m[5]; }
  }
  if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h < 24 && mi < 60)) return null;
  const day = y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  return { day: day, minutes: h * 60 + mi };
}
/** The business day of an order: before 5:00am it belongs to the day before. */
function prBusinessDay_(dt) {
  return dt.minutes < PR_DAY_CUTOFF_HOURS * 60 ? prAddDays_(dt.day, -1) : dt.day;
}
function prTimeLabel_(minutes) {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return ((h + 11) % 12 + 1) + ':' + String(m).padStart(2, '0') + (h < 12 ? ' AM' : ' PM');
}

/** The dates in a Toast file name: PaymentDetails_2026_11_23-2026_12_06.csv, SalesSummary_2026-11-23_2026-12-06.zip. */
function prPeriodFromName_(name) {
  const m = /(20\d{2})[-_](\d{2})[-_](\d{2})\D{1,3}(20\d{2})[-_](\d{2})[-_](\d{2})/.exec(String(name || ''));
  if (!m) return null;
  const start = m[1] + '-' + m[2] + '-' + m[3], end = m[4] + '-' + m[5] + '-' + m[6];
  return start <= end ? { start: start, end: end } : null;
}

/**
 * A name as a key both systems agree on: lower case, letters and digits
 * only, words sorted. "Gordon, Justin", "Justin Gordon" and "Gordon Justin"
 * all read "gordon justin".
 */
function prNameKey_(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).sort().join(' ');
}
/** A name as Toast or PDP spells it, spaces tidied ("Gordon, Justin"). */
function prDisplayName_(name) { return prTrim_(name); }
function prEditDistance_(a, b) {
  let prev = [];
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/**
 * Two keys that are probably the same person spelled two ways: every word of
 * the shorter name is in the longer one (a middle name added or left out), or
 * the names differ by a typo (one letter, two in names of 12+ letters).
 */
function prSimilarKeys_(a, b) {
  if (!a || !b || a === b) return a === b && !!a;
  const x = a.split(' '), y = b.split(' ');
  const short = x.length <= y.length ? x : y, long = short === x ? y : x;
  if (short.length >= 2 && short.every(function (w) { return long.indexOf(w) !== -1; })) return true;
  if (x.length !== y.length) return false;
  const len = Math.min(a.length, b.length);
  if (len < 7) return false;
  return prEditDistance_(a, b) <= (len >= 12 ? 2 : 1);
}
/** A Toast ghost job: a bar or event terminal that clocks in to pool tips ("AM BAR, AM BAR", job "… Ghost"). */
function prIsGhost_(employee, job) {
  if (/ghost/i.test(job || '')) return true;
  const s = String(employee || '');
  if (s.indexOf(',') === -1) return false;
  const a = prTrim_(s.split(',')[0]).toLowerCase(), b = prTrim_(s.split(',').slice(1).join(' ')).toLowerCase();
  return !!a && a === b;
}
function prPaymentType_(type) {
  const t = String(type || '').toLowerCase();
  if (t.indexOf('credit') !== -1) return 'credit';
  if (t === 'cash') return 'cash';
  if (t.indexOf('gift') !== -1) return 'gift';
  if (t.indexOf('house') !== -1) return 'house';
  return 'other';
}

/* ================================================================ reading */

const PR_SALES_PARTS = {
  tipSummary: ['tips collected', 'tips withheld'],
  paymentsSummary: ['payment type', 'payment sub type', 'tips', 'grat'],
  revenueSummary: ['net sales', 'gratuity', 'tips'],
  salesByDay: ['yyyymmdd', 'net sales'],
  netSales: ['gross sales', 'sales discounts', 'net sales'],
  serviceCharges: ['service charge', 'count', 'amount']
};
/** Which file a CSV is: 'toast' | 'payments' | 'pdp' | 'sales:<part>' | null. */
function prDetect_(rows) {
  const h = prHeads_(rows && rows[0]);
  if (prHas_(h, ['order date', 'server', 'tip', 'gratuity', 'status', 'type'])) return 'payments';
  if (prHas_(h, ['employee', 'job title', 'regular hours', 'overtime hours'])) return 'toast';
  if (prHas_(h, ['co code', 'employee', 'hours'])) return 'pdp';
  const part = Object.keys(PR_SALES_PARTS).filter(function (k) { return prHas_(h, PR_SALES_PARTS[k]); })[0];
  return part ? 'sales:' + part : null;
}

/** Toast payroll export (or labor summary): one row per employee and job. */
function prParseToast_(rows) {
  const h = prHeads_(rows[0]);
  if (!prHas_(h, ['employee', 'job title', 'regular hours', 'overtime hours'])) throw new Error('Not a Toast payroll export: no Employee, Job Title, Regular Hours and Overtime Hours columns.');
  const out = [], warnings = [];
  const hasTips = 'total tips' in h;
  let location = '';
  rows.slice(1).forEach(function (r) {
    const emp = prTrim_(prCell_(r, h, 'employee'));
    if (!emp || /^totals?:?$/i.test(emp)) return;
    const row = {
      employee: emp, job: prTrim_(prCell_(r, h, 'job title')),
      reg: prNum_(prCell_(r, h, 'regular hours')), ot: prNum_(prCell_(r, h, 'overtime hours')),
      rate: prNum_(prCell_(r, h, 'hourly rate')), regPay: prNum_(prCell_(r, h, 'regular pay')), otPay: prNum_(prCell_(r, h, 'overtime pay')),
      tips: prNum_(prCell_(r, h, 'total tips')), grat: prNum_(prCell_(r, h, 'total gratuity')), withheld: prNum_(prCell_(r, h, 'tips withheld')),
      empId: prTrim_(prCell_(r, h, 'employee id'))
    };
    if (!location) location = prTrim_(prCell_(r, h, 'location'));
    out.push(row);
  });
  if (!out.length) throw new Error('The Toast payroll export has no employee rows.');
  if (!hasTips) warnings.push('This is the hours-only Labor Summary: the tip checks against the payment details are skipped. The Payroll Export has the tip columns.');
  return { rows: out, warnings: warnings, location: location, hasTips: hasTips };
}

/** Toast payment details: one row per payment, with its business day. */
function prParsePayments_(rows) {
  const h = prHeads_(rows[0]);
  if (!prHas_(h, ['order date', 'server', 'tip', 'gratuity', 'status', 'type'])) throw new Error('Not a Toast payment details export: it needs Order Date, Server, Tip, Gratuity, Status and Type.');
  const out = [], warnings = [];
  let unread = 0;
  rows.slice(1).forEach(function (r) {
    if (!r.some(function (v) { return prTrim_(v) !== ''; })) return;
    const dt = prParseDateTime_(prCell_(r, h, 'order date'));
    if (!dt) { unread++; return; }
    out.push({ day: prBusinessDay_(dt), time: prTimeLabel_(dt.minutes), calDay: dt.day, server: prTrim_(prCell_(r, h, 'server')),
      tip: prRound_(prNum_(prCell_(r, h, 'tip'))), grat: prRound_(prNum_(prCell_(r, h, 'gratuity'))),
      status: prTrim_(prCell_(r, h, 'status')).toUpperCase(), type: prTrim_(prCell_(r, h, 'type')) });
  });
  if (unread) warnings.push(unread + ' row' + (unread === 1 ? '' : 's') + ' with an Order Date that could not be read were skipped.');
  if (!out.length) throw new Error('The payment details have no payments.');
  return { rows: out, warnings: warnings };
}

/** PDP grid export: hours rows and tip share rows, by FLSA workweek. */
function prParsePdp_(rows) {
  const h = prHeads_(rows[0]);
  if (!prHas_(h, ['co code', 'employee', 'hours'])) throw new Error('Not a PDP export: no Co Code, Employee and Hours columns.');
  const out = [], warnings = [];
  const hasCodes = 'hours earning code' in h;
  let totals = null;
  rows.slice(1).forEach(function (r) {
    const co = prTrim_(prCell_(r, h, 'co code'));
    if (/^totals?:?$/i.test(co)) { totals = { hours: prNum_(prCell_(r, h, 'hours')), amount: prNum_(prCell_(r, h, 'amount')) }; return; }
    const emp = prTrim_(prCell_(r, h, 'employee'));
    if (!emp) return;
    let hcode = prTrim_(prCell_(r, h, 'hours earning code')).toUpperCase();
    let acode = prTrim_(prCell_(r, h, 'amount earning code')).toUpperCase();
    const hours = prNum_(prCell_(r, h, 'hours')), amount = prNum_(prCell_(r, h, 'amount'));
    if (!hasCodes) { hcode = hours ? 'R' : ''; acode = amount ? 'T' : ''; }   // the older two-column PDP summary: hours and tips
    out.push({ co: co, employee: emp, file: prTrim_(prCell_(r, h, 'file #')), dept: prTrim_(prCell_(r, h, 'temp department')),
      hcode: hcode, rate: prNum_(prCell_(r, h, 'temp rate')), hours: hours, acode: acode, amount: amount,
      week: prTrim_(prCell_(r, h, 'flsa workweek')), deflt: PR_DEFAULT_NOTE.test(String(prCell_(r, h, 'note'))) });
  });
  if (!out.length) throw new Error('The PDP export has no employee rows.');
  if (totals) {
    const hrs = out.reduce(function (s, r) { return s + r.hours; }, 0), amt = out.reduce(function (s, r) { return s + r.amount; }, 0);
    if (Math.abs(hrs - totals.hours) > 0.05 || Math.abs(amt - totals.amount) > 0.05) {
      warnings.push('The rows do not add up to the Totals line (hours ' + prHrs_(hrs) + ' against ' + prHrs_(totals.hours) + ', amount ' + prMoney_(amt) + ' against ' + prMoney_(totals.amount) + '). Export it again.');
    }
  }
  if (!out.some(function (r) { return r.week; })) warnings.push('No FLSA Workweek column: the tip pool is checked for the whole period, not week by week.');
  return { rows: out, warnings: warnings };
}

/**
 * The Sales Summary, from the CSVs of its .zip: { tips, grat, tipsWithheld,
 * netSales, serviceGrat, byType: { credit: { tips, grat } … }, firstDay, lastDay }.
 * @param {Object} parts  part name → parsed rows (from prDetect_)
 */
function prParseSales_(parts) {
  const s = { tips: null, grat: null, tipsWithheld: null, netSales: null, serviceGrat: null, byType: {}, firstDay: '', lastDay: '', parts: Object.keys(parts).sort() };
  const first = function (rows, name) { const h = prHeads_(rows[0]); return rows.length > 1 ? prNum_(prCell_(rows[1], h, name)) : null; };
  if (parts.tipSummary) { s.tips = first(parts.tipSummary, 'total tips'); s.tipsWithheld = Math.abs(first(parts.tipSummary, 'tips withheld')); }
  if (parts.revenueSummary) {
    s.grat = first(parts.revenueSummary, 'gratuity');
    if (s.tips == null) s.tips = first(parts.revenueSummary, 'tips');
    s.netSales = first(parts.revenueSummary, 'net sales');
  }
  if (parts.netSales && s.netSales == null) s.netSales = first(parts.netSales, 'net sales');
  if (parts.paymentsSummary) {
    const rows = parts.paymentsSummary, h = prHeads_(rows[0]);
    let tips = 0, grat = 0;
    rows.slice(1).forEach(function (r) {
      const type = prTrim_(prCell_(r, h, 'payment type')), sub = prTrim_(prCell_(r, h, 'payment sub type'));
      if (!type || sub || /^(sub)?total$/i.test(type) || /deposit/i.test(type)) return;   // the type rows only, not sub types or totals
      const k = prPaymentType_(type), t = prNum_(prCell_(r, h, 'tips')), g = prNum_(prCell_(r, h, 'grat'));
      const b = s.byType[k] = s.byType[k] || { tips: 0, grat: 0 };
      b.tips = prRound_(b.tips + t); b.grat = prRound_(b.grat + g); tips += t; grat += g;
    });
    if (s.tips == null) s.tips = prRound_(tips);
    if (s.grat == null) s.grat = prRound_(grat);
  }
  if (parts.serviceCharges) {
    const rows = parts.serviceCharges, h = prHeads_(rows[0]);
    let g = 0;
    rows.slice(1).forEach(function (r) { const n = prTrim_(prCell_(r, h, 'service charge')); if (/grat/i.test(n) && !/non-?grat/i.test(n)) g += prNum_(prCell_(r, h, 'amount')); });
    s.serviceGrat = prRound_(g);
  }
  if (parts.salesByDay) {
    const rows = parts.salesByDay, h = prHeads_(rows[0]);
    const days = rows.slice(1).map(function (r) { const d = prTrim_(prCell_(r, h, 'yyyymmdd')); return /^\d{8}$/.test(d) ? d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8) : ''; }).filter(Boolean).sort();
    if (days.length) { s.firstDay = days[0]; s.lastDay = days[days.length - 1]; }
  }
  const warnings = [];
  if (s.tips == null || s.grat == null) warnings.push('The tip and gratuity totals were not found: include Tip summary.csv and Revenue summary.csv (or upload the whole .zip).');
  return { summary: s, warnings: warnings };
}

/* ======================================================== sheet rows */

function prToastRow_(property, r) {
  return [property, r.employee, r.job, r.reg, r.ot, r.rate, r.regPay, r.otPay, r.tips, r.grat, r.withheld, r.empId];
}
function prToastFromRow_(r) {
  return { employee: String(r[1]), job: String(r[2]), reg: prNum_(r[3]), ot: prNum_(r[4]), rate: prNum_(r[5]), regPay: prNum_(r[6]), otPay: prNum_(r[7]),
    tips: prNum_(r[8]), grat: prNum_(r[9]), withheld: prNum_(r[10]), empId: String(r[11]) };
}
/** Payments with no tip and no gratuity are not kept: nothing reads them. */
function prPaymentRow_(property, r) { return [property, r.day, r.time, r.server, r.tip, r.grat, r.status, r.type]; }
function prPaymentFromRow_(r) {
  return { day: String(r[1]), time: String(r[2]), server: String(r[3]), tip: prNum_(r[4]), grat: prNum_(r[5]), status: String(r[6]), type: String(r[7]) };
}
function prPdpRow_(property, r) {
  return [property, r.co, r.employee, r.file, r.dept, r.hcode, r.rate, r.hours, r.acode, r.amount, r.week, r.deflt ? 'Yes' : ''];
}
function prPdpFromRow_(r) {
  return { co: String(r[1]), employee: String(r[2]), file: String(r[3]), dept: String(r[4]), hcode: String(r[5]), rate: prNum_(r[6]), hours: prNum_(r[7]),
    acode: String(r[8]), amount: prNum_(r[9]), week: String(r[10]), deflt: String(r[11]) === 'Yes' };
}

/** A property's settings with the defaults filled in and every value checked. */
function prCleanSettings_(s) {
  s = s && typeof s === 'object' ? s : {};
  const num = function (v, min, max, d) { const n = Number(v); return v !== '' && v != null && isFinite(n) && n >= min && n <= max ? n : d; };
  return {
    coCode: prTrim_(s.coCode).toUpperCase(),
    minWage: num(s.minWage, 0, 100, PR_DEFAULTS.minWage),
    withholdPct: num(s.withholdPct, 0, 0.2, PR_DEFAULTS.withholdPct),
    hoursTol: num(s.hoursTol, 0, 5, PR_DEFAULTS.hoursTol),
    poolTol: num(s.poolTol, 0, 100, PR_DEFAULTS.poolTol),
    periodDays: Math.round(num(s.periodDays, 7, 31, PR_DEFAULTS.periodDays))
  };
}

/* ================================================================ checks */

/**
 * The whole review for one property and pay period.
 * @param {Object} d  { property, start, files: { kind: meta }, toast: [], payments: [], pdp: [],
 *   sales: summary|null, settings, daily: { 'YYYY-MM-DD': PDP amount }, codeOwners: { coCode: property name } }
 */
function prBuildReview_(d) {
  const st = prCleanSettings_(d.settings);
  const files = d.files || {};
  const findings = [];
  const add = function (f) { f.id = f.area + ':' + f.key; delete f.key; findings.push(f); };
  const has = function (k) { return !!files[k]; };
  const start = d.start || prStartFromPayments_(d.payments || []);
  const end = start ? prAddDays_(start, st.periodDays - 1) : '';
  const weekOf = function (day) {
    if (!start) return '';
    const n = prDayNum_(day) - prDayNum_(start);
    return n < 0 || n >= st.periodDays ? '' : String(Math.floor(n / 7) + 1);
  };

  /* ---------- files ---------- */
  const missing = PR_REQUIRED.filter(function (k) { return !has(k); });
  if (!has('sales') && has('payments')) {
    add({ key: 'noSales', level: 'info', area: 'files', title: 'No Sales Summary: the payment details are not proven complete',
      lines: ['Optional. Upload the Sales Summary (.zip as exported) to confirm the payment details hold every tip and gratuity: a filter left on in the export would otherwise go unnoticed.'] });
  }
  if (missing.length) {
    add({ key: 'missing', level: 'fix', area: 'files', title: 'Not uploaded: ' + missing.map(function (k) { return PR_KIND_LABELS[k]; }).join(', '),
      lines: ['The checks that need ' + (missing.length === 1 ? 'it' : 'them') + ' are skipped until ' + (missing.length === 1 ? 'it is' : 'they are') + ' uploaded.'] });
  }
  const dated = PR_KINDS.filter(function (k) { return files[k] && files[k].start; });
  const off = dated.filter(function (k) { return files[k].start !== start || (files[k].end && end && files[k].end !== end); });
  if (start && off.length) {
    add({ key: 'dates', level: 'fix', area: 'files', title: 'Files cover different dates',
      lines: ['Pay period ' + prSpanLabel_(start, end) + '.'].concat(off.map(function (k) {
        return PR_KIND_LABELS[k] + ': ' + prSpanLabel_(files[k].start, files[k].end || files[k].start) + ' (' + files[k].file + '). Export it again for the pay period.';
      })) });
  }

  /* ---------- the tip pool ---------- */
  const pool = prTipPool_(d.payments || [], d.pdp || [], start, st, weekOf, d.daily || {});
  if (has('payments') && has('pdp') && start) {
    pool.weeks.forEach(function (w) {
      if (w.pdp == null || Math.abs(w.diff) <= st.poolTol) return;
      const lines = ['Toast tips and gratuity ' + prMoney_(w.toast) + ', less ' + Math.round(st.withholdPct * 1000) / 10 + '% withholding: ' + prMoney_(w.expected) + ' should be shared. PDP shares ' + prMoney_(w.pdp) + '.'];
      const days = pool.days.filter(function (x) { return x.week === w.week && x.pdp != null && Math.abs(x.diff) > 0.05; });
      const entered = pool.days.filter(function (x) { return x.week === w.week && x.pdp != null; });
      if (days.length) days.forEach(function (x) { lines.push(prDayLabel_(x.day) + ': PDP ' + prMoney_(x.pdp) + ', Toast ' + prMoney_(x.expected) + ' (' + (x.diff > 0 ? 'over by ' : 'short by ') + prMoney_(Math.abs(x.diff)) + '). Re-sync this day in PDP.'); });
      else if (!entered.length) lines.push('Enter PDP\'s daily totals for this week under Tip pool by day to find the day to re-sync.');
      add({ key: 'week' + w.week, level: 'fix', area: 'tips', amount: w.diff,
        title: 'PDP tip share is ' + prMoney_(Math.abs(w.diff)) + (w.diff < 0 ? ' short of' : ' over') + ' Toast for ' + w.label, lines: lines });
    });
    if (pool.outside.count) {
      add({ key: 'outside', level: 'info', area: 'tips', amount: pool.outside.amount,
        title: pool.outside.count + ' payment' + (pool.outside.count === 1 ? '' : 's') + ' with tips fall outside the pay period',
        lines: ['Not counted: ' + prMoney_(pool.outside.amount) + ' of tips and gratuity on business days ' + pool.outside.days.map(prDayLabel_).join(', ') + '.'] });
    }
  }
  if (has('payments') && pool.excluded.count) {
    add({ key: 'excluded', level: 'info', area: 'tips', amount: pool.excluded.amount,
      title: 'Tips on declined or voided payments are not shared',
      lines: Object.keys(pool.excluded.byStatus).sort().map(function (s) {
        const x = pool.excluded.byStatus[s];
        return s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') + ': ' + x.count + ' payment' + (x.count === 1 ? '' : 's') + ', ' + prMoney_(x.amount) + ' tips and gratuity.';
      }).concat(['When a server asks about a missing tip, check these first: the card was declined or the payment voided.']) });
  }

  /* ---------- the sales summary ---------- */
  const salesTie = [];
  if (has('sales') && d.sales) {
    const s = d.sales;
    if (has('payments')) {
      salesTie.push({ label: 'Tips', a: s.tips, b: pool.totals.tips, aLabel: 'Sales summary', bLabel: 'Payment details' });
      salesTie.push({ label: 'Gratuity', a: s.grat, b: pool.totals.grat, aLabel: 'Sales summary', bLabel: 'Payment details' });
      const bad = salesTie.filter(function (t) { return t.a != null && Math.abs(t.a - t.b) > 0.01; });
      if (bad.length) {
        add({ key: 'salesTie', level: 'fix', area: 'files', amount: bad[0].b - bad[0].a, title: 'Payment details do not match the Sales Summary',
          lines: bad.map(function (t) { return t.label + ': Sales Summary ' + prMoney_(t.a) + ', payment details ' + prMoney_(t.b) + '.'; })
            .concat(['Export the payment details again for the same dates, with every status and the Order Date, Server, Tip, Gratuity, Status and Type columns. Every check of the tip pool depends on it.']) });
      }
    }
    if (has('toast') && s.tipsWithheld != null) {
      const w = (d.toast || []).reduce(function (a, r) { return a + r.withheld; }, 0);
      salesTie.push({ label: 'Tips withheld', a: s.tipsWithheld, b: prRound_(w), aLabel: 'Sales summary', bLabel: 'Toast payroll export', info: true });
    }
    if (s.firstDay && start && (s.firstDay < start || s.lastDay > end)) {
      add({ key: 'salesDays', level: 'fix', area: 'files', title: 'The Sales Summary has days outside the pay period',
        lines: ['It covers ' + prSpanLabel_(s.firstDay, s.lastDay) + '; the pay period is ' + prSpanLabel_(start, end) + '.'] });
    }
  }

  /* ---------- hours and employees ---------- */
  const people = prMatchPeople_(d.toast || [], d.pdp || [], st);
  const coCode = st.coCode || people.mainCode;
  if (has('toast') && has('pdp')) prHoursFindings_(people, st, coCode, d.codeOwners || {}, add);

  /* ---------- pay rules (PDP's hours and tips by FLSA week) ---------- */
  const topUp = has('pdp') ? prPayRuleFindings_(people, st, add) : { rows: [], total: 0 };
  if (has('toast')) prToastOtFinding_(d.toast || [], add);

  /* ---------- tips Toast's payroll export leaves out ---------- */
  if (has('payments') && has('toast') && (d.toast || []).some(function (r) { return r.tips || r.grat; })) {
    prUnassignedFinding_(d.payments || [], d.toast || [], start, weekOf, add);
  }

  /* ---------- 2% withholding: explained, not paid back ---------- */
  const withheld = prWithheld_(d.payments || [], st, start ? function (day) { return !!weekOf(day); } : null);
  if (has('payments') && withheld.total > 0) {
    const pct = Math.round(st.withholdPct * 1000) / 10 + '%';
    add({ key: 'withheld', level: 'info', area: 'withheld', amount: withheld.total,
      title: pct + ' withheld from tips and gratuity: ' + prMoney_(withheld.total),
      lines: ['Why PDP\'s tip share is below Toast\'s tips. Withheld from every payment type to cover card fees; nothing is paid back.']
        .concat(withheld.rows.map(function (r) { return r.label + ': ' + prMoney_(r.base) + ' tips and gratuity, ' + prMoney_(r.amount) + ' withheld' + (r.type === 'other' ? ' (likely paid by card at some point)' : '') + '.'; })) });
  }

  findings.sort(function (a, b) { return PR_LEVELS.indexOf(a.level) - PR_LEVELS.indexOf(b.level); });
  const counts = { fix: 0, check: 0, info: 0 };
  findings.forEach(function (f) { counts[f.level]++; });
  const matched = people.list.filter(function (p) { return p.toast && p.pdp; });
  const hoursOff = matched.reduce(function (s, p) { return s + Math.abs(p.hoursDiff); }, 0);
  return {
    property: d.property, start: start, end: end, label: start ? prSpanLabel_(start, end) : '', settings: st, coCode: coCode,
    files: files, missing: missing, findings: findings, counts: counts,
    pool: pool, people: people.list.map(prPersonOut_), ghosts: people.ghosts, salesTie: salesTie, withheld: withheld, topUp: topUp,
    summary: {
      start: start, end: end, fix: counts.fix, check: counts.check, info: counts.info, missing: missing,
      poolToast: pool.totals.expected, poolPdp: pool.totals.pdp, poolDiff: pool.totals.pdp == null ? null : prRound_(pool.totals.pdp - pool.totals.expected),
      topUp: topUp.total, employees: people.list.length, matched: matched.length, hoursOff: prRound_(hoursOff),
      unmatched: people.list.filter(function (p) { return !(p.toast && p.pdp); }).length
    }
  };
}

/** With no dates in the file names: the first business day with a payment. */
function prStartFromPayments_(payments) {
  let min = '';
  payments.forEach(function (p) { if ((p.tip || p.grat) && PR_COUNTED_STATUS[p.status] && (!min || p.day < min)) min = p.day; });
  return min;
}

/** Day by day and week by week: Toast's tips and gratuity, what PDP should share, what it shares. */
function prTipPool_(payments, pdp, start, st, weekOf, daily) {
  const keep = 1 - st.withholdPct;
  const byDay = {}, excluded = { count: 0, amount: 0, byStatus: {} }, outside = { count: 0, amount: 0, days: [] };
  const totals = { tips: 0, grat: 0 };
  payments.forEach(function (p) {
    const amt = p.tip + p.grat;
    if (!amt) return;
    if (!PR_COUNTED_STATUS[p.status]) {
      excluded.count++; excluded.amount += amt;
      const x = excluded.byStatus[p.status || 'BLANK'] = excluded.byStatus[p.status || 'BLANK'] || { count: 0, amount: 0 };
      x.count++; x.amount = prRound_(x.amount + amt);
      return;
    }
    if (start && !weekOf(p.day)) {
      outside.count++; outside.amount += amt;
      if (outside.days.indexOf(p.day) === -1) outside.days.push(p.day);
      return;
    }
    totals.tips += p.tip; totals.grat += p.grat;
    const x = byDay[p.day] = byDay[p.day] || { day: p.day, credit: { tip: 0, grat: 0 }, cash: { tip: 0, grat: 0 }, gift: { tip: 0, grat: 0 }, other: { tip: 0, grat: 0 } };
    const b = x[prPaymentType_(p.type) === 'house' ? 'other' : prPaymentType_(p.type)];
    b.tip += p.tip; b.grat += p.grat;
  });
  // Every day of the period, so a day with no payments (closed) still shows.
  const days = [];
  if (start) for (let i = 0; i < st.periodDays; i++) { const day = prAddDays_(start, i); if (!byDay[day]) byDay[day] = null; }
  Object.keys(byDay).sort().forEach(function (day) {
    const x = byDay[day] || { day: day, credit: { tip: 0, grat: 0 }, cash: { tip: 0, grat: 0 }, gift: { tip: 0, grat: 0 }, other: { tip: 0, grat: 0 } };
    ['credit', 'cash', 'gift', 'other'].forEach(function (k) { x[k].tip = prRound_(x[k].tip); x[k].grat = prRound_(x[k].grat); });
    x.total = prRound_(x.credit.tip + x.credit.grat + x.cash.tip + x.cash.grat + x.gift.tip + x.gift.grat + x.other.tip + x.other.grat);
    x.withheld = prRound_(x.total * st.withholdPct);
    x.expected = prRound_(x.total * keep);
    x.week = weekOf(day) || '';
    x.pdp = daily[day] === '' || daily[day] == null || !isFinite(Number(daily[day])) ? null : Number(daily[day]);
    x.diff = x.pdp == null ? null : prRound_(x.pdp - x.expected);
    days.push(x);
  });
  // PDP's tip share by FLSA week (every company code: staff borrowed from another store share this store's pool).
  const pdpWeeks = {};
  let pdpTotal = null;
  const weekly = pdp.some(function (r) { return r.week; });
  pdp.forEach(function (r) {
    if (!PR_TIP_CODES[r.acode]) return;
    const w = weekly ? r.week : 'all';
    pdpWeeks[w] = (pdpWeeks[w] || 0) + r.amount;
    pdpTotal = (pdpTotal || 0) + r.amount;
  });
  const weeks = [];
  const weekCount = Math.ceil(st.periodDays / 7);
  const mk = function (key, label, list) {
    const toast = prRound_(list.reduce(function (s, x) { return s + x.total; }, 0));
    const expected = prRound_(toast * keep);
    const p = pdp.length ? prRound_(pdpWeeks[key] || 0) : null;
    return { week: key, label: label, toast: toast, withheld: prRound_(toast - expected), expected: expected, pdp: p, diff: p == null ? null : prRound_(p - expected) };
  };
  if (!start) {
    // nothing to bucket by
  } else if (weekly || !pdp.length) {
    for (let w = 1; w <= weekCount; w++) {
      const a = prAddDays_(start, (w - 1) * 7), b = prAddDays_(start, Math.min(w * 7, st.periodDays) - 1);
      weeks.push(mk(String(w), 'week ' + w + ' (' + prDayLabel_(a) + ' – ' + prDayLabel_(b) + ')', days.filter(function (x) { return x.week === String(w); })));
    }
  } else {
    weeks.push(mk('all', 'the pay period', days.filter(function (x) { return x.week; })));
  }
  const expected = prRound_(weeks.reduce(function (s, w) { return s + w.expected; }, 0));
  return {
    days: days, weeks: weeks, excluded: { count: excluded.count, amount: prRound_(excluded.amount), byStatus: excluded.byStatus },
    outside: { count: outside.count, amount: prRound_(outside.amount), days: outside.days.sort() },
    totals: { tips: prRound_(totals.tips), grat: prRound_(totals.grat), toast: prRound_(weeks.reduce(function (s, w) { return s + w.toast; }, 0)),
      expected: expected, pdp: pdpTotal == null ? null : prRound_(pdpTotal) }
  };
}

/**
 * Joins Toast's employees to PDP's: by name key, then names that are probably
 * the same person spelled two ways (one each side, left unmatched).
 * Ghost jobs are kept apart: they pool tips and are never paid.
 */
function prMatchPeople_(toast, pdp, st) {
  const tMap = {}, pMap = {}, ghosts = {};
  toast.forEach(function (r) {
    const key = prNameKey_(r.employee);
    if (prIsGhost_(r.employee, r.job)) {
      const g = ghosts[key] = ghosts[key] || { key: key, name: prDisplayName_(r.employee), jobs: [], hours: 0, tips: 0, grat: 0 };
      if (g.jobs.indexOf(r.job) === -1) g.jobs.push(r.job);
      g.hours += r.reg + r.ot; g.tips += r.tips; g.grat += r.grat;
      return;
    }
    const t = tMap[key] = tMap[key] || { name: prDisplayName_(r.employee), raw: r.employee, jobs: [], reg: 0, ot: 0, tips: 0, grat: 0, byRate: {} };
    t.jobs.push({ job: r.job, rate: r.rate, reg: r.reg, ot: r.ot, otPay: r.otPay });
    t.reg += r.reg; t.ot += r.ot; t.tips += r.tips; t.grat += r.grat;
    const rk = prRate_(r.rate);
    t.byRate[rk] = (t.byRate[rk] || 0) + r.reg + r.ot;
  });
  const codes = {};
  pdp.forEach(function (r) {
    const key = prNameKey_(r.employee);
    const p = pMap[key] = pMap[key] || { name: prTrim_(r.employee), codes: {}, files: {}, reg: 0, ot: 0, other: 0, tips: 0, otherPay: {}, byRate: {}, weeks: {}, defaults: {} };
    p.codes[r.co] = true;
    if (r.file) p.files[r.file] = true;
    const w = p.weeks[r.week || 'all'] = p.weeks[r.week || 'all'] || { hours: 0, ot: 0, tipped: 0, tippedPay: 0, tips: 0, rates: {}, otRates: {}, straight: 0 };
    if (r.hours && r.hcode) {
      codes[r.co] = (codes[r.co] || 0) + r.hours;
      const rk = prRate_(r.rate);
      if (r.hcode === 'R') p.reg += r.hours; else if (r.hcode === 'O') p.ot += r.hours; else p.other += r.hours;
      p.byRate[rk] = (p.byRate[rk] || 0) + r.hours;
      w.hours += r.hours; w.straight += r.hours * r.rate; w.rates[rk] = true;
      if (r.hcode === 'O') { w.ot += r.hours; w.otRates[rk] = (w.otRates[rk] || 0) + r.hours; }
      if (r.rate > 0 && r.rate < st.minWage) { w.tipped += r.hours; w.tippedPay += r.hours * r.rate; }
      if (r.deflt) p.defaults[rk] = (p.defaults[rk] || 0) + r.hours;
    }
    if (PR_TIP_CODES[r.acode]) { p.tips += r.amount; w.tips += r.amount; }
    else if (r.acode && r.amount) p.otherPay[r.acode] = (p.otherPay[r.acode] || 0) + r.amount;
  });
  const mainCode = Object.keys(codes).sort(function (a, b) { return codes[b] - codes[a]; })[0] || '';
  const list = [];
  const used = {};
  Object.keys(tMap).forEach(function (k) {
    if (pMap[k]) { used[k] = true; list.push({ key: k, toast: tMap[k], pdp: pMap[k], renamed: false }); }
  });
  const tLeft = Object.keys(tMap).filter(function (k) { return !pMap[k]; });
  const pLeft = Object.keys(pMap).filter(function (k) { return !used[k]; });
  const pTaken = {};
  tLeft.forEach(function (tk) {
    const hits = pLeft.filter(function (pk) { return !pTaken[pk] && prSimilarKeys_(tk, pk); });
    const back = hits.length === 1 ? tLeft.filter(function (x) { return prSimilarKeys_(x, hits[0]); }) : [];
    if (hits.length === 1 && back.length === 1) {
      pTaken[hits[0]] = true;
      list.push({ key: tk, toast: tMap[tk], pdp: pMap[hits[0]], renamed: true });
    } else {
      list.push({ key: tk, toast: tMap[tk], pdp: null });
    }
  });
  pLeft.filter(function (pk) { return !pTaken[pk]; }).forEach(function (pk) {
    // A PDP-only name that is a Toast ghost (a pool terminal set up in PDP) is not an employee to chase.
    if (ghosts[pk]) return;
    list.push({ key: pk, toast: null, pdp: pMap[pk] });
  });
  list.forEach(function (x) {
    const th = x.toast ? x.toast.reg + x.toast.ot : 0, ph = x.pdp ? x.pdp.reg + x.pdp.ot + x.pdp.other : 0;
    x.hoursDiff = x.toast && x.pdp ? prRound_(ph - th) : 0;
    x.name = x.toast ? x.toast.name : x.pdp.name;
  });
  list.sort(function (a, b) { return a.name.toLowerCase().localeCompare(b.name.toLowerCase()); });
  return { list: list, mainCode: mainCode,
    ghosts: Object.keys(ghosts).sort().map(function (k) { const g = ghosts[k]; return { key: k, name: g.name, jobs: g.jobs, hours: prRound_(g.hours), tips: prRound_(g.tips), grat: prRound_(g.grat) }; }) };
}

function prPersonOut_(x) {
  const t = x.toast, p = x.pdp;
  return {
    key: x.key, name: x.name, renamed: !!x.renamed, pdpName: p ? p.name : '', toastName: t ? t.name : '', status: x.status || [],
    jobs: t ? t.jobs.map(function (j) { return j.job + (j.rate ? ' $' + prRate_(j.rate) : ''); }) : [],
    toastReg: t ? prRound_(t.reg) : null, toastOt: t ? prRound_(t.ot) : null,
    pdpReg: p ? prRound_(p.reg + p.other) : null, pdpOt: p ? prRound_(p.ot) : null,
    diff: x.hoursDiff, codes: p ? Object.keys(p.codes).sort() : [], tips: p ? prRound_(p.tips) : null,
    level: x.level || 'ok'
  };
}

function prHoursFindings_(people, st, coCode, codeOwners, add) {
  const tol = st.hoursTol;
  const mark = function (x, level, text) {
    x.status = x.status || []; x.status.push(text);
    if (!x.level || PR_LEVELS.indexOf(level) < PR_LEVELS.indexOf(x.level)) x.level = level;
  };
  const noPdp = [], noToast = [], hours = [], ot = [], rates = [], names = [], codes = {};
  people.list.forEach(function (x) {
    const t = x.toast, p = x.pdp;
    if (t && !p) {
      if (t.reg + t.ot > tol) { noPdp.push(x); mark(x, 'fix', 'Not in PDP'); }
      return;
    }
    if (p && !t) {
      if (p.reg + p.ot + p.other > tol) { noToast.push(x); mark(x, 'fix', 'Not in Toast'); }
      return;
    }
    if (x.renamed) { names.push(x); mark(x, 'check', 'Name differs'); }
    if (Math.abs(x.hoursDiff) > tol) { hours.push(x); mark(x, 'fix', 'Hours differ'); }
    else if (Math.abs(p.ot - t.ot) > tol) { ot.push(x); mark(x, 'fix', 'Overtime differs'); }
    const rk = {};
    Object.keys(t.byRate).concat(Object.keys(p.byRate)).forEach(function (k) { rk[k] = true; });
    const offRates = Object.keys(rk).filter(function (k) { return Math.abs((t.byRate[k] || 0) - (p.byRate[k] || 0)) > tol; });
    if (Math.abs(x.hoursDiff) <= tol && offRates.length) { rates.push(x); mark(x, 'check', 'Pay rate differs'); }
    Object.keys(p.codes).forEach(function (c) { if (coCode && c && c !== coCode) { (codes[c] = codes[c] || []).push(x); mark(x, 'check', 'Company code ' + c); } });
  });
  const hrs = function (t) { return prHrs_(t.reg + t.ot) + ' h' + (t.ot ? ' (' + prHrs_(t.ot) + ' overtime)' : ''); };
  const pHrs = function (p) { return prHrs_(p.reg + p.ot + p.other) + ' h' + (p.ot ? ' (' + prHrs_(p.ot) + ' overtime)' : ''); };
  if (noPdp.length) {
    add({ key: 'noPdp', level: 'fix', area: 'hours', title: noPdp.length + ' employee' + (noPdp.length === 1 ? ' has' : 's have') + ' hours in Toast but are not in PDP',
      amount: noPdp.reduce(function (s, x) { return s + x.toast.jobs.reduce(function (a, j) { return a + (j.reg + 1.5 * j.ot) * j.rate; }, 0); }, 0),
      lines: noPdp.map(function (x) { return x.name + ': ' + hrs(x.toast) + ', ' + x.toast.jobs.map(function (j) { return j.job; }).join(' / ') + '. Not paid unless added: check the name matches PDP exactly and the employee is set up in PDP.'; }) });
  }
  if (noToast.length) {
    add({ key: 'noToast', level: 'fix', area: 'hours', title: noToast.length + ' employee' + (noToast.length === 1 ? ' is' : 's are') + ' paid hours in PDP but not in Toast',
      lines: noToast.map(function (x) { return x.name + ': ' + pHrs(x.pdp) + ' in PDP, nothing in Toast\'s payroll export. A name changed in Toast, or hours entered in PDP by hand.'; }) });
  }
  if (hours.length) {
    add({ key: 'hours', level: 'fix', area: 'hours', title: 'Hours differ between Toast and PDP for ' + hours.length + ' employee' + (hours.length === 1 ? '' : 's'),
      lines: hours.map(function (x) { return x.name + ': Toast ' + hrs(x.toast) + ', PDP ' + pHrs(x.pdp) + ' (' + (x.hoursDiff > 0 ? '+' : '') + prHrs_(x.hoursDiff) + ' h in PDP). A time card edited after PDP synced: re-sync, or fix the punch in Toast.'; }) });
  }
  if (ot.length) {
    add({ key: 'ot', level: 'fix', area: 'hours', title: 'Overtime differs for ' + ot.length + ' employee' + (ot.length === 1 ? '' : 's'),
      lines: ot.map(function (x) { return x.name + ': Toast ' + prHrs_(x.toast.ot) + ' h overtime, PDP ' + prHrs_(x.pdp.ot) + ' h. The total hours agree; the split between the weeks does not.'; }) });
  }
  if (names.length) {
    add({ key: 'names', level: 'check', area: 'hours', title: 'Names spelled differently in Toast and PDP',
      lines: names.map(function (x) { return 'Toast "' + x.toast.raw + '", PDP "' + x.pdp.name + '". Read as one person here; make Toast match PDP exactly so the next sync joins them.'; }) });
  }
  if (rates.length) {
    add({ key: 'rates', level: 'check', area: 'hours', title: 'Pay rate differs for ' + rates.length + ' employee' + (rates.length === 1 ? '' : 's'),
      lines: rates.map(function (x) {
        const side = function (m) { return Object.keys(m).filter(function (k) { return m[k] > 0.005; }).sort().map(function (k) { return prHrs_(m[k]) + ' h at $' + k; }).join(', '); };
        return x.name + ': Toast ' + side(x.toast.byRate) + '; PDP ' + side(x.pdp.byRate) + '.';
      }) });
  }
  Object.keys(codes).sort().forEach(function (c) {
    const list = codes[c];
    add({ key: 'code' + c, level: 'fix', area: 'hours', title: list.length + ' employee' + (list.length === 1 ? ' is' : 's are') + ' paid under company code ' + c + (codeOwners[c] ? ' (' + codeOwners[c] + ')' : ''),
      amount: list.reduce(function (s, x) { return s + x.pdp.tips; }, 0),
      lines: ['This property\'s code is ' + coCode + '. Move these hours to ' + coCode + ' in PDP, or confirm the employee was lent to the property and is paid by their home store.']
        .concat(list.map(function (x) { return x.name + ': ' + pHrs(x.pdp) + ', ' + prMoney_(x.pdp.tips) + ' tip share.'; })) });
  });
}

/**
 * PDP's own rows, week by week: the company minimum wage (hours paid below it,
 * with the tip share, must reach it), overtime with more than one rate, and
 * PDP's default position. Returns the minimum wage top-ups for the report.
 */
function prPayRuleFindings_(people, st, add) {
  const mw = st.minWage;
  const short = [], otRows = [], deflt = [], other = {};
  people.list.forEach(function (x) {
    const p = x.pdp;
    if (!p) return;
    Object.keys(p.otherPay).forEach(function (c) { other[c] = (other[c] || 0) + p.otherPay[c]; });
    Object.keys(p.weeks).sort().forEach(function (wk) {
      const w = p.weeks[wk];
      if (mw && w.tipped > 0.005) {
        const need = mw * w.tipped, got = w.tippedPay + w.tips;
        if (need - got > 0.005) short.push({ x: x, wk: wk, w: w, gap: prRound_(need - got) });
      }
      const rates = Object.keys(w.rates);
      if (w.ot > 0.005 && rates.length > 1) {
        // Overtime is 1.5 × the employee's rate. With more than one rate in the week, PDP pays it at the
        // rate of the job the overtime fell in; the weighted average of the week is the other reading.
        const avg = w.straight / w.hours;
        let gap = 0;
        Object.keys(w.otRates).forEach(function (r) { if (avg > +r) gap += 0.5 * (avg - r) * w.otRates[r]; });
        otRows.push({ x: x, wk: wk, gap: prRound_(gap),
          reason: prHrs_(w.ot) + ' h overtime at $' + Object.keys(w.otRates).sort(function (a, b) { return a - b; }).join(', $') + ' in a week worked at ' + rates.length + ' rates ($' + rates.sort(function (a, b) { return a - b; }).join(', $') + '; average $' + prRate_(avg) + ')' });
      }
    });
    const dk = Object.keys(p.defaults);
    if (dk.length) deflt.push({ x: x, rates: dk, tipped: p.tips > 0 || dk.some(function (r) { return +r < mw; }) });
  });
  const wkLabel = function (wk) { return wk === 'all' ? 'the period' : 'week ' + wk; };
  const topUp = short.map(function (r) {
    return { name: r.x.name, week: r.wk, weekLabel: wkLabel(r.wk), hours: prRound_(r.w.tipped), pay: prRound_(r.w.tippedPay), tips: prRound_(r.w.tips),
      rate: prRound_((r.w.tippedPay + r.w.tips) / r.w.tipped), amount: r.gap };
  }).sort(function (a, b) { return a.name.localeCompare(b.name) || String(a.week).localeCompare(String(b.week)); });
  const total = prRound_(topUp.reduce(function (s, r) { return s + r.amount; }, 0));
  if (topUp.length) {
    const who = {}; topUp.forEach(function (r) { who[r.name] = true; });
    add({ key: 'minWage', level: 'info', area: 'pay', amount: total,
      title: Object.keys(who).length + ' employee' + (Object.keys(who).length === 1 ? '' : 's') + ' below the $' + prRate_(mw) + ' company minimum: ' + prMoney_(total) + ' to be paid by payroll',
      lines: topUp.map(function (r) {
        return r.name + ', ' + r.weekLabel + ': ' + prHrs_(r.hours) + ' h below $' + prRate_(mw) + ' paid ' + prMoney_(r.pay) + ' + ' + prMoney_(r.tips) + ' tip share = $' + prRate_(r.rate) + ' an hour. Top-up ' + prMoney_(r.amount) + '.';
      }).concat(['The top-up is added on the payroll side; this lists who gets it and how much.']) });
  }
  if (otRows.length) {
    add({ key: 'otRate', level: 'check', area: 'pay', amount: otRows.reduce(function (s, r) { return s + r.gap; }, 0) || null,
      title: 'Overtime in a week with more than one rate: ' + otRows.length + ' employee-week' + (otRows.length === 1 ? '' : 's'),
      lines: otRows.map(function (r) { return r.x.name + ', ' + wkLabel(r.wk) + ': ' + r.reason + '.' + (r.gap > 0.5 ? ' At the average rate it would be ' + prMoney_(r.gap) + ' more.' : ''); })
        .concat(['Overtime is paid at 1.5 × the rate of the job it falls in. Confirm that is the rate meant for these weeks.']) });
  }
  const tippedDef = deflt.filter(function (r) { return r.tipped; }), restDef = deflt.filter(function (r) { return !r.tipped; });
  const defLine = function (r) {
    const jobs = r.x.toast ? r.rates.map(function (k) { const j = r.x.toast.jobs.filter(function (j) { return prRate_(j.rate) === k; })[0]; return (j ? j.job + ' ' : '') + '$' + k + ' (' + prHrs_(r.x.pdp.defaults[k]) + ' h)'; })
      : r.rates.map(function (k) { return '$' + k + ' (' + prHrs_(r.x.pdp.defaults[k]) + ' h)'; });
    return r.x.name + ': ' + jobs.join(', ') + '.';
  };
  if (tippedDef.length) {
    add({ key: 'defaultTipped', level: 'check', area: 'pay', title: 'PDP used its default position for ' + tippedDef.length + ' tipped employee' + (tippedDef.length === 1 ? '' : 's'),
      lines: ['PDP did not recognise the Toast job, so the tip share for these hours used the default position\'s points. Map the job in PDP and re-run the tip share if the points are wrong.'].concat(tippedDef.map(defLine)) });
  }
  if (restDef.length) {
    add({ key: 'defaultOther', level: 'info', area: 'pay', title: 'PDP used its default position for ' + restDef.length + ' employee' + (restDef.length === 1 ? '' : 's') + ' with no tips',
      lines: ['No tip share depends on it; mapping the jobs in PDP keeps the next period clean.'].concat(restDef.map(defLine)) });
  }
  const oc = Object.keys(other);
  if (oc.length) {
    add({ key: 'otherCodes', level: 'info', area: 'pay', title: 'Other amounts in PDP',
      lines: oc.sort().map(function (c) { return 'Earning code ' + c + ': ' + prMoney_(other[c]) + ' (not counted as tip share).'; }) });
  }  return { rows: topUp, total: total };
}

/** Tips in the payment details that Toast's payroll export does not give to anyone (no employee, or nobody clocked in). */
function prUnassignedFinding_(payments, toast, start, weekOf, add) {
  const pay = {}, rows = {};
  payments.forEach(function (p) {
    if (!PR_COUNTED_STATUS[p.status] || (!p.tip && !p.grat) || (start && !weekOf(p.day))) return;
    const k = prNameKey_(p.server) || '(no server)';
    const x = pay[k] = pay[k] || { name: p.server || '(no server)', tips: 0, grat: 0 };
    x.tips += p.tip; x.grat += p.grat;
    (rows[k] = rows[k] || []).push(p);
  });
  const tMap = {};
  toast.forEach(function (r) { const k = prNameKey_(r.employee); const t = tMap[k] = tMap[k] || { tips: 0, grat: 0 }; t.tips += r.tips; t.grat += r.grat; });
  const lines = [];
  let total = 0;
  Object.keys(pay).sort().forEach(function (k) {
    const x = pay[k], t = tMap[k] || { tips: 0, grat: 0 };
    const dt = prRound_(x.tips - t.tips), dg = prRound_(x.grat - t.grat);
    if (Math.abs(dt) < 0.01 && Math.abs(dg) < 0.01) return;
    total += dt + dg;
    const parts = [];
    if (Math.abs(dt) >= 0.01) parts.push(prMoney_(Math.abs(dt)) + ' tips');
    if (Math.abs(dg) >= 0.01) parts.push(prMoney_(Math.abs(dg)) + ' gratuity');
    let line = x.name + ': ' + parts.join(' and ') + (dt + dg > 0 ? ' not in' : ' more in') + ' Toast\'s payroll export';
    if (!tMap[k]) line += ' (no employee by this name in it)';
    const one = (rows[k] || []).filter(function (p) { return (Math.abs(dt) >= 0.01 && Math.abs(p.tip - dt) < 0.005) || (Math.abs(dg) >= 0.01 && Math.abs(p.grat - dg) < 0.005); });
    if (one.length === 1) line += '. One payment matches exactly: ' + prDayLabel_(one[0].day) + ' at ' + one[0].time + ', likely paid while nobody was clocked in to this job';
    lines.push(line + '.');
  });
  if (!lines.length) return;
  add({ key: 'unassigned', level: 'info', area: 'tips', amount: total,
    title: 'Toast\'s payroll export and payment details disagree by ' + prMoney_(Math.abs(total)),
    lines: lines.concat(['PDP shares tips from the payments, so these are in the pool when the weeks above agree. They explain a difference from Toast\'s payroll report.']) });
}

/** Toast's payroll export: overtime must be 1.5 × the job's own rate, tipped jobs included. */
function prToastOtFinding_(toast, add) {
  const bad = [];
  toast.forEach(function (r) {
    if (!(r.ot > 0.005) || !(r.rate > 0)) return;
    const due = prRound_(1.5 * r.rate * r.ot);
    if (Math.abs(due - r.otPay) > 0.05) bad.push({ r: r, due: due });
  });
  if (!bad.length) return;
  add({ key: 'otPay', level: 'fix', area: 'pay', amount: bad.reduce(function (s, b) { return s + b.due - b.r.otPay; }, 0),
    title: 'Overtime not paid at 1.5 × the rate for ' + bad.length + ' job' + (bad.length === 1 ? '' : 's'),
    lines: bad.map(function (b) {
      return prDisplayName_(b.r.employee) + ', ' + b.r.job + ': ' + prHrs_(b.r.ot) + ' h at $' + prRate_(b.r.rate) + ' should pay ' + prMoney_(b.due) + ' (1.5 × $' + prRate_(b.r.rate) + ' = $' + prRate_(1.5 * b.r.rate) + ' an hour); Toast shows ' + prMoney_(b.r.otPay) + '.';
    }) });
}

/**
 * The 2% withheld from the tip pool, by payment type. It covers card fees and
 * is kept on every type: payments under Other were likely paid by card at
 * some point. Shown only to explain the gap between Toast and PDP.
 */
function prWithheld_(payments, st, inPeriod) {
  const by = {};
  payments.forEach(function (p) {
    if (!PR_COUNTED_STATUS[p.status] || (!p.tip && !p.grat)) return;
    if (inPeriod && !inPeriod(p.day)) return;
    const t = prPaymentType_(p.type);
    by[t] = (by[t] || 0) + p.tip + p.grat;
  });
  const rows = Object.keys(PR_TYPE_LABELS).filter(function (t) { return by[t]; }).map(function (t) {
    return { type: t, label: PR_TYPE_LABELS[t], base: prRound_(by[t]), amount: prRound_(by[t] * st.withholdPct) };
  });
  return { rows: rows, base: prRound_(rows.reduce(function (s, r) { return s + r.base; }, 0)), total: prRound_(rows.reduce(function (s, r) { return s + r.amount; }, 0)) };
}
