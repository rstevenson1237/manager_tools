/*******************************************************************************
 * PayrollApi.gs — the payroll review's endpoints. The checks are in
 * Payroll.gs; this file reads and writes the four Payroll tabs.
 *
 * ONE PAY PERIOD PER PROPERTY. Each property keeps only its current pay
 * period: one row in Payroll Periods (the dates, the files, the Sales Summary
 * totals, the property's settings, PDP's daily totals typed in, and the
 * summary the dashboard shows), and its rows in Payroll Toast, Payroll
 * Payments and Payroll PDP. Uploading a file again replaces that file. A file
 * for another pay period starts that period: the other files of the old one
 * are removed, the settings are kept.
 ******************************************************************************/

const PR_UPLOAD_FORMAT = 'payroll: ';
const PR_ROW_SHEETS = { toast: 'payToast', payments: 'payPayments', pdp: 'payPdp' };

function payrollProperty_(property) {
  const p = String(property || '').trim();
  if (!p) throw new Error('Choose the property.');
  return p;
}

/** ------------------------------------------------------------- reading */

function prJson_(v, d) {
  if (v == null || v === '') return d;
  try { const x = JSON.parse(v); return x == null ? d : x; } catch (e) { return d; }
}
function prDateText_(v) {
  if (v instanceof Date) return v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0') + '-' + String(v.getDate()).padStart(2, '0');
  return String(v || '');
}
/** Payroll Periods: property → { start, end, files, sales, settings, daily, summary, updated }. */
function readPayrollPeriods_(ss) {
  const out = {};
  readDataRows_(ss, 'payPeriods').forEach(function (r) {
    out[String(r[0])] = { property: String(r[0]), start: prDateText_(r[1]), end: prDateText_(r[2]), files: prJson_(r[3], {}), sales: prJson_(r[4], null),
      settings: prJson_(r[5], {}), daily: prJson_(r[6], {}), summary: prJson_(r[7], null), updated: r[8] instanceof Date ? r[8].toISOString() : String(r[8] || '') };
  });
  return out;
}
function writePayrollPeriod_(ss, rec) {
  const rows = readDataRows_(ss, 'payPeriods').filter(function (r) { return String(r[0]) !== rec.property; });
  if (rec.keep !== false) {
    rows.push([rec.property, rec.start || '', rec.end || '', JSON.stringify(rec.files || {}), rec.sales ? JSON.stringify(rec.sales) : '',
      JSON.stringify(rec.settings || {}), JSON.stringify(rec.daily || {}), rec.summary ? JSON.stringify(rec.summary) : '', new Date().toISOString()]);
  }
  rows.sort(function (a, b) { return String(a[0]).localeCompare(String(b[0])); });
  writeDataRows_(ss, 'payPeriods', rows);
}
/** One property's rows of one tab; the tabs are kept in blocks by property. */
function readPayrollRows_(ss, kind, property) {
  const key = PR_ROW_SHEETS[kind];
  const from = { toast: prToastFromRow_, payments: prPaymentFromRow_, pdp: prPdpFromRow_ }[kind];
  return readDataRowsFor_(ss, key, 1, property).map(function (r) { r[1] = kind === 'payments' ? prDateText_(r[1]) : r[1]; return from(r); });
}
function writePayrollRows_(ss, kind, property, rows) {
  const key = PR_ROW_SHEETS[kind];
  const others = readDataRows_(ss, key).filter(function (r) { return String(r[0]) !== property; });
  writeDataRows_(ss, key, others.concat(rows));
}

/** Properties: the P&L's (active) plus any with a payroll period on file. */
function payrollProperties_(ss, config, periods) {
  const list = (config.properties || []).filter(function (p) { return p.active !== false; }).map(function (p) { return { code: p.code, name: p.name }; });
  const known = {};
  list.forEach(function (p) { known[p.code] = true; });
  Object.keys(periods).forEach(function (c) { if (!known[c]) { list.push({ code: c, name: c }); known[c] = true; } });
  return list.sort(function (a, b) { return a.name.localeCompare(b.name); });
}

/** Company code → property name, from the other properties' periods (to name the store borrowed staff belong to). */
function prCodeOwners_(periods, names, except) {
  const out = {};
  Object.keys(periods).forEach(function (c) {
    if (c === except) return;
    const p = periods[c];
    const code = (p.settings && p.settings.coCode) || (p.summary && p.summary.coCode);
    if (code) out[String(code).toUpperCase()] = names[c] || c;
  });
  return out;
}

/** The review for one property, from what is on file. */
function payrollReview_(ss, property, periods, config) {
  const rec = periods[property];
  const names = {};
  (config.properties || []).forEach(function (p) { names[p.code] = p.name; });
  if (!rec) return null;
  return prBuildReview_({
    property: property, start: rec.start, files: rec.files || {}, sales: rec.sales,
    toast: rec.files.toast ? readPayrollRows_(ss, 'toast', property) : [],
    payments: rec.files.payments ? readPayrollRows_(ss, 'payments', property) : [],
    pdp: rec.files.pdp ? readPayrollRows_(ss, 'pdp', property) : [],
    settings: rec.settings, daily: rec.daily, codeOwners: prCodeOwners_(periods, names, property)
  });
}
/** Work out the review again and keep its summary on the period row (the dashboard reads only that). */
function refreshPayrollSummary_(ss, property) {
  const periods = readPayrollPeriods_(ss);
  const rec = periods[property];
  if (!rec) return null;
  const review = payrollReview_(ss, property, periods, readConfig_(ss));
  rec.summary = Object.assign({}, review.summary, { coCode: review.coCode });
  if (!rec.start && review.start) { rec.start = review.start; rec.end = review.end; }
  writePayrollPeriod_(ss, rec);
  return review;
}

/** ------------------------------------------------------------- dashboard */

/** Every property with its current pay period, files and counts. */
function getPayrollHome() {
  const ss = dataSpreadsheet_();
  requireAdmin_();
  const config = readConfig_(ss);
  const periods = readPayrollPeriods_(ss);
  const props = payrollProperties_(ss, config, periods).map(function (p) {
    const rec = periods[p.code];
    return Object.assign(p, rec ? { start: rec.start, end: rec.end, files: rec.files, summary: rec.summary, updated: rec.updated } : { files: {} });
  });
  return safe_({ properties: props, kinds: PR_KINDS, kindLabels: PR_KIND_LABELS });
}

/** ------------------------------------------------------------- uploads */

/**
 * Reads the chosen files and works out what saving them would do. Writes nothing.
 * @param {Array<{name, text, zip}>} files  CSV texts; the CSVs of a .zip carry the zip's name
 */
function payrollUploadPlan_(ss, property, files) {
  const config = readConfig_(ss);
  const periods = readPayrollPeriods_(ss);
  const onFile = periods[property] || null;
  const items = [], kinds = {}, salesParts = {}, warnings = [];
  let salesName = '';
  (files || []).forEach(function (f) {
    const name = String(f.name || ''), rows = Utilities.parseCsv(String(f.text || '').replace(/^\uFEFF/, ''));
    const kind = prDetect_(rows);
    if (!kind) { if (!f.zip) items.push({ name: name, error: 'Not recognised: upload the Toast Payroll Export, Payment Details, Sales Summary, or the PDP grid export.' }); return; }
    if (kind.indexOf('sales:') === 0) {
      salesParts[kind.slice(6)] = rows;
      if (!salesName) salesName = f.zip || name;
      return;
    }
    if (kinds[kind]) { items.push({ name: name, error: 'Two ' + PR_KIND_LABELS[kind] + ' files: choose one.' }); return; }
    try {
      const parsed = kind === 'toast' ? prParseToast_(rows) : kind === 'payments' ? prParsePayments_(rows) : prParsePdp_(rows);
      let period = prPeriodFromName_(name);
      if (!period && kind === 'payments') {
        const days = parsed.rows.filter(function (p) { return p.tip || p.grat; }).map(function (p) { return p.day; }).sort();
        if (days.length) period = { start: days[0], end: days[days.length - 1], fromData: true };
      }
      kinds[kind] = { kind: kind, name: name, parsed: parsed, period: period };
    } catch (e) {
      items.push({ name: name, error: e.message });
    }
  });
  if (Object.keys(salesParts).length) {
    const parsed = prParseSales_(salesParts);
    let period = prPeriodFromName_(salesName);
    if (!period && parsed.summary.firstDay) period = { start: parsed.summary.firstDay, end: parsed.summary.lastDay, fromData: true };
    kinds.sales = { kind: 'sales', name: salesName, parsed: parsed, period: period };
  }
  // The batch's pay period: a date in a file name first, then the payments' own days.
  const named = ['payments', 'toast', 'sales'].map(function (k) { return kinds[k] && kinds[k].period && !kinds[k].period.fromData ? kinds[k].period : null; }).filter(Boolean)[0];
  const fromData = ['payments', 'sales'].map(function (k) { return kinds[k] && kinds[k].period; }).filter(Boolean)[0];
  const batch = named || fromData || null;
  const start = batch ? batch.start : (onFile && onFile.start) || '';
  const newPeriod = !!(batch && onFile && onFile.start && batch.start !== onFile.start);
  const dropped = newPeriod ? PR_KINDS.filter(function (k) { return onFile.files[k] && !kinds[k]; }) : [];
  if (newPeriod) {
    warnings.push('Starts the pay period beginning ' + prDayLabel_(batch.start) + ', ' + batch.start.slice(0, 4) + ' (on file: ' + prDayLabel_(onFile.start) + ').'
      + (dropped.length ? ' Only one pay period is kept per property: ' + dropped.map(function (k) { return PR_KIND_LABELS[k]; }).join(', ') + ' of the old one will be removed.' : ''));
    if (batch.start < onFile.start) warnings.push('This pay period is older than the one on file.');
  }
  if (!batch && !(onFile && onFile.start) && Object.keys(kinds).length) warnings.push('No dates found yet: the pay period is set by the payment details or a Toast file name with dates.');
  // Which property the Toast file says it is.
  let suggest = null;
  const loc = kinds.toast && kinds.toast.parsed.location;
  if (loc) {
    const mapped = (config.labor && config.labor.locations || {})[loc];
    const byName = (config.properties || []).filter(function (p) { return String(p.name).toLowerCase() === loc.toLowerCase(); })[0];
    suggest = mapped || (byName && byName.code) || null;
    if (suggest && suggest !== property) warnings.push('The Toast payroll export is for "' + loc + '", which looks like another property. Check the property chosen.');
  }
  PR_KINDS.forEach(function (k) {
    const x = kinds[k];
    if (!x) return;
    const p = x.parsed;
    const rows = k === 'sales' ? p.summary.parts.length : k === 'payments' ? p.rows.filter(function (r) { return r.tip || r.grat; }).length : p.rows.length;
    const per = x.period;
    const w = p.warnings.slice();
    if (per && start && (per.start !== start)) w.push('Its dates (' + prSpanLabel_(per.start, per.end) + ') are not the pay period of the other files.');
    items.push({ name: x.name, kind: k, label: PR_KIND_LABELS[k], rows: rows, start: per ? per.start : '', end: per ? per.end : '', warnings: w,
      replaces: !newPeriod && onFile && onFile.files[k] ? onFile.files[k] : null,
      detail: k === 'payments' ? p.rows.length + ' payments, ' + rows + ' with tips or gratuity'
        : k === 'toast' ? p.rows.length + ' employee-job rows' + (loc ? ' · ' + loc : '')
        : k === 'pdp' ? p.rows.length + ' rows' : p.summary.parts.length + ' reports read' });
  });
  return { property: property, items: items, kinds: kinds, start: start, batch: batch, newPeriod: newPeriod, dropped: dropped, warnings: warnings,
    suggest: suggest, onFile: onFile, ready: Object.keys(kinds).length > 0 };
}

/** What the files are and what saving them would do. */
function previewPayrollUpload(property, files) {
  const ss = dataSpreadsheet_();
  requireAdmin_();
  property = payrollProperty_(property);
  const plan = payrollUploadPlan_(ss, property, files);
  return safe_({ property: property, items: plan.items, start: plan.start, newPeriod: plan.newPeriod, dropped: plan.dropped,
    warnings: plan.warnings, suggest: plan.suggest, ready: plan.ready,
    onFile: plan.onFile ? { start: plan.onFile.start, end: plan.onFile.end, files: plan.onFile.files } : null });
}

/** Save the files: each replaces its kind for the property; a new pay period clears the old one first. */
function commitPayrollUpload(property, files) {
  const ss = dataSpreadsheet_();
  requireAdmin_();
  property = payrollProperty_(property);
  const lock = LockService.getScriptLock();
  try { lock.waitLock(30000); }
  catch (e) { throw new Error('Another upload is being saved. Try again in a moment.'); }
  try {
    const plan = payrollUploadPlan_(ss, property, files);
    if (!plan.ready) throw new Error((plan.items.filter(function (i) { return i.error; })[0] || {}).error || 'No file to save.');
    const at = new Date().toISOString(), by = currentUserEmail_();
    const rec = plan.onFile ? Object.assign({}, plan.onFile) : { property: property, files: {}, settings: {}, daily: {}, sales: null };
    rec.property = property;
    if (plan.newPeriod) {
      plan.dropped.forEach(function (k) { if (PR_ROW_SHEETS[k]) writePayrollRows_(ss, k, property, []); });
      rec.files = {}; rec.daily = {}; rec.sales = null;
    }
    const days = (prCleanSettings_(rec.settings).periodDays) - 1;
    if (plan.start) { rec.start = plan.start; rec.end = prAddDays_(plan.start, days); }
    const saved = [];
    PR_KINDS.forEach(function (k) {
      const x = plan.kinds[k];
      if (!x) return;
      let rows = 0;
      if (k === 'toast') { rows = x.parsed.rows.length; writePayrollRows_(ss, k, property, x.parsed.rows.map(function (r) { return prToastRow_(property, r); })); }
      if (k === 'payments') {
        const keep = x.parsed.rows.filter(function (r) { return r.tip || r.grat; });
        rows = keep.length;
        writePayrollRows_(ss, k, property, keep.map(function (r) { return prPaymentRow_(property, r); }));
      }
      if (k === 'pdp') { rows = x.parsed.rows.length; writePayrollRows_(ss, k, property, x.parsed.rows.map(function (r) { return prPdpRow_(property, r); })); }
      if (k === 'sales') { rec.sales = x.parsed.summary; rows = x.parsed.summary.parts.length; }
      rec.files[k] = { file: x.name, at: at, by: by, rows: rows, start: x.period ? x.period.start : '', end: x.period ? x.period.end : '',
        location: k === 'toast' ? x.parsed.location : '' };
      appendDataRow_(ss, 'uploads', [Utilities.getUuid().slice(0, 8), at, by, x.name, PR_UPLOAD_FORMAT + k, '', rec.start || '', property, rows, '']);
      saved.push(PR_KIND_LABELS[k]);
    });
    writePayrollPeriod_(ss, rec);
    const review = refreshPayrollSummary_(ss, property);
    SpreadsheetApp.flush();
    return safe_({ saved: saved, newPeriod: plan.newPeriod, summary: review ? review.summary : null });
  } finally {
    lock.releaseLock();
  }
}

/** Remove the property's pay period (its files and typed-in PDP totals). The settings are kept. */
function removePayrollPeriod(property) {
  const ss = dataSpreadsheet_();
  requireAdmin_();
  property = payrollProperty_(property);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const rec = readPayrollPeriods_(ss)[property];
    Object.keys(PR_ROW_SHEETS).forEach(function (k) { writePayrollRows_(ss, k, property, []); });
    if (rec) writePayrollPeriod_(ss, { property: property, files: {}, settings: rec.settings, daily: {}, sales: null, summary: null });
    return { removed: true };
  } finally {
    lock.releaseLock();
  }
}

/** ------------------------------------------------------------- report */

/** The property's review, with its settings and the job titles to share pooled add-backs. */
function getPayrollReport(property) {
  const ss = dataSpreadsheet_();
  requireAdmin_();
  property = payrollProperty_(property);
  const periods = readPayrollPeriods_(ss);
  const rec = periods[property];
  const review = rec && Object.keys(rec.files || {}).length ? payrollReview_(ss, property, periods, readConfig_(ss)) : null;
  return safe_({ property: property, review: review, settings: prCleanSettings_(rec && rec.settings), defaults: PR_DEFAULTS,
    kindLabels: PR_KIND_LABELS, areas: PR_AREAS, updated: rec ? rec.updated : '' });
}

/** Save a property's settings (company code, minimum wage, tolerances, who shares each pool's add-back). */
function savePayrollSettings(property, settings) {
  const ss = dataSpreadsheet_();
  requireAdmin_();
  property = payrollProperty_(property);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const rec = readPayrollPeriods_(ss)[property] || { property: property, files: {}, daily: {}, sales: null };
    rec.settings = prCleanSettings_(settings);
    writePayrollPeriod_(ss, rec);
    if (Object.keys(rec.files || {}).length) refreshPayrollSummary_(ss, property);
    return safe_(rec.settings);
  } finally {
    lock.releaseLock();
  }
}

/** Save PDP's daily totals typed in from PDP's dashboard ({ 'YYYY-MM-DD': amount }), to find the day to re-sync. */
function savePayrollDaily(property, daily) {
  const ss = dataSpreadsheet_();
  requireAdmin_();
  property = payrollProperty_(property);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const rec = readPayrollPeriods_(ss)[property];
    if (!rec || !rec.start) throw new Error('Upload the pay period\'s files first.');
    const clean = {};
    Object.keys(daily || {}).forEach(function (d) {
      const v = daily[d];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || v === '' || v == null) return;
      const n = Number(String(v).replace(/[$,]/g, ''));
      if (isFinite(n)) clean[d] = Math.round(n * 100) / 100;
    });
    rec.daily = clean;
    writePayrollPeriod_(ss, rec);
    refreshPayrollSummary_(ss, property);
    return safe_(clean);
  } finally {
    lock.releaseLock();
  }
}
