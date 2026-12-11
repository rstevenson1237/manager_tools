/*******************************************************************************
 * Store.gs — the data workbook's sheet layouts, and conversion between
 * parsed uploads, sheet rows, and the in-memory "store" Analysis.gs reads.
 * Plain JavaScript (no Apps Script services) so the Node harness runs the
 * exact same conversion the app uses.
 *
 * SHEETS (one data workbook for the whole portfolio)
 *   Actuals  category lines and subtotals: one row per month × property × line.
 *            The month-to-month history the portfolio and dashboard use;
 *            Monthly Facts are built from it for trends.
 *            The sales and beverage cost sub-lines (COS_SUB_LINES) are kept
 *            here too, as kind 'sub', so no view needs Detail to show them.
 *   Detail   sub-accounts from detailed uploads, one row per month × property
 *            × sub-account, kept sorted by property then month. Read one
 *            property at a time, only to explain flags in the period report
 *            and for the budget review.
 *   Budget   per property and year: rolled-up lines, the GL rows with a
 *            budget, one 'glzero' row naming the GL rows budgeted at zero,
 *            one 'days' row per month with the daily sales budget (for
 *            month-to-date; JSON in the Name column), the workbook's forecast
 *            of the year before (annual, in the Jan column) and one 'meta'
 *            row recording the upload (JSON in the Name column).
 *   Tags     the manager's notes and "timing / accrual" tags on a line.
 *   Uploads  one row per upload: who, when, which file, what it held.
 *   Inventory Checks  one row per inventory count export checked: totals,
 *            the price / quantity split, the checks, and a small JSON summary
 *            (value by account, by P&L line). About 20 cells a count.
 *   Inventory Flags   the items the rules picked from each count (about 50),
 *            each with its figures and the questions to ask. Every other
 *            item of the export is read, checked and dropped: nothing item-
 *            level is kept for items that did not need a second look.
 *            Only InventoryApi.gs reads these two, so they never slow the
 *            P&L views down.
 *   Labor Weeks   one row per property and week from the labor export
 *            (Labor.gs): sales, forecast, last year, the week's hour and pay
 *            totals, and the stage (schedule / partial / actual).
 *   Labor Jobs    one row per property, week and job code: hours and pay,
 *            overtime premium, hours added on top of the schedule. The
 *            long-term record; the dashboard reads only these two.
 *   Labor Items   what a week report names, and nothing else: the people off
 *            the schedule, on overtime, scheduled over 40 hours, the managers'
 *            schedule, and one summary row. About 60 rows a property-week.
 *            Kept only for the current and future weeks and each property's
 *            latest past week (laborItemWeeksToKeep_ in Labor.gs).
 *   Bev Audit     the beverage menu audit (MenuAudit.gs): one row per
 *            beverage item in each property's latest R365 inventory, with
 *            Recipe Linked (Yes / No), Toast (OK / Needs update), the name
 *            and price of the Toast button, and when the item first appeared
 *            in an inventory upload. The Toast and R365 menu item exports only
 *            set these flags; they are not kept.
 *   Bev Guidelines  pricing guidelines per property.
 *   Monthly Facts  one row per property-month, joining the P&L (actual and
 *            budget), labor (weeks split across months by day), the
 *            inventory checks and a snapshot of the menu audit. Rebuilt by
 *            every upload (Facts.gs). Trends read only this.
 *   _Config  settings (viewers, properties, flag rule, inventory, labor).
 ******************************************************************************/

/** P&L lines kept in Monthly Facts, actual and budget. */
const FACT_PNL_KEYS = ['NET_SALES', '4100', '4560', '4110', '4210', '4310', '4410', '4510', '4520',
  '5002', '5190', '5185', '5300', '5400', '5500', '5520', 'TOTAL_5000',
  '6110', '6201', '6209', '6275', 'TOTAL_6000',
  '7005', '7202', '7300', '7400', '7500', '7590', '9100', 'TOTAL_7000', '8100', 'TOTAL_8000', 'OPERATING_INCOME'];
/** Monthly Facts columns after Property and Period: [field, heading]. */
const FACT_FIELDS = [['stage', 'Stage'], ['asOf', 'Data Through'], ['days', 'Days'], ['dataDays', 'Days With Data'], ['mtdShare', 'Budget Share To Date']]
  .concat(FACT_PNL_KEYS.map(function (k) { return ['a.' + k, k]; }))
  .concat(FACT_PNL_KEYS.map(function (k) { return ['b.' + k, 'Budget ' + k]; }))
  .concat([['labDays', 'Labor Days'], ['labSales', 'Labor Net Sales'], ['labHrs', 'Hourly Hrs'], ['labSchHrs', 'Hourly Sched Hrs'],
    ['labOtHrs', 'OT Hrs'], ['labOtPremium', 'OT Premium'], ['labAddedHrs', 'Added Hrs'], ['labFohHrs', 'FOH Hrs'], ['labBohHrs', 'BOH Hrs'],
    ['labMgmtHrs', 'Mgmt Sched Hrs'], ['labFohPay', 'FOH Pay'], ['labBohPay', 'BOH Pay'],
    ['invCounts', 'Inventory Counts'], ['invTotal', 'Inventory'], ['invFood', 'Inventory Food'], ['invLiquor', 'Inventory Liquor'],
    ['invBeer', 'Inventory Beer'], ['invWine', 'Inventory Wine'], ['invNa', 'Inventory NA Bev'], ['invPriceEffect', 'Inventory Price Effect'],
    ['invQtyEffect', 'Inventory Qty Effect'], ['invWentToZero', 'Inventory Went To Zero'],
    ['menuItems', 'Menu Items'], ['menuLinked', 'Menu Recipe Linked'], ['menuToast', 'Menu In Toast'], ['menuPriceOff', 'Menu Prices Off'],
    ['menuAt', 'Menu Snapshot At']]);

const SHEETS = {
  actuals: { name: 'Actuals', headers: ['Period', 'Property', 'Key', 'Name', 'Section', 'Kind', 'Amount', 'Pct',
    'Stage', 'Data Through', 'Upload ID'] },
  detail: { name: 'Detail', headers: ['Period', 'Property', 'Category', 'Code', 'Name', 'Amount', 'Upload ID'] },
  budget: { name: 'Budget', headers: ['Year', 'Property', 'Kind', 'Key', 'Name',
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] },
  tags: { name: 'Tags', headers: ['Period', 'Property', 'Key', 'Tag', 'Note', 'By', 'At'] },
  uploads: { name: 'Uploads', headers: ['Upload ID', 'At', 'By', 'File', 'Format', 'Detailed', 'Periods',
    'Properties', 'Rows', 'Warnings'] },
  invChecks: { name: 'Inventory Checks', headers: ['Count ID', 'Property', 'Period', 'Label', 'File', 'Uploaded At',
    'Uploaded By', 'Items', 'Stocked', 'Current Total', 'Previous Total', 'Price Effect', 'Quantity Effect', 'Tie-out Errors',
    'Picked', 'High Impact', 'High Impact Value', 'Summary'] },
  invFlags: { name: 'Inventory Flags', headers: ['Count ID', 'Key', 'Item', 'UofM', 'Inventory Acct', 'Cost Acct',
    'Current Qty', 'Current Cost', 'Current Total', 'Previous Qty', 'Previous Cost', 'Previous Total',
    'Price Effect', 'Quantity Effect', 'Impact', 'Flag', 'Sections', 'Reasons'] },
  laborWeeks: { name: 'Labor Weeks', headers: ['Week', 'Property', 'Location', 'Week End', 'Stage', 'Net Sales', 'Forecast', 'Prior Year',
    'Actual Hrs', 'Scheduled Hrs', 'Other Hrs', 'OT Hrs', 'Actual $', 'Scheduled $', 'Other $',
    'Uploaded At', 'Uploaded By', 'File', 'Upload ID'] },
  laborJobs: { name: 'Labor Jobs', headers: ['Week', 'Property', 'Job', 'Actual Hrs', 'Scheduled Hrs', 'Other Hrs', 'OT Hrs',
    'Actual $', 'Scheduled $', 'Other $', 'Employees', 'OT Premium $', 'Added Hrs', 'Added $'] },
  laborItems: { name: 'Labor Items', headers: ['Week', 'Property', 'Section', 'Employee', 'Jobs', 'Group', 'Sched Hrs', 'Actual Hrs',
    'Hours', 'Amount', 'Detail'] },
  bevAudit: { name: 'Bev Audit', headers: ['Property', 'Item', 'UofM', 'Cost', 'Qty', 'Category 1', 'Category 2', 'Category 3',
    'Recipe Linked', 'Toast', 'Toast Button', 'Toast Price', 'Added'] },
  bevGuide: { name: 'Bev Guidelines', headers: ['Property', 'Kind', 'Name', 'Value'] },
  facts: { name: 'Monthly Facts', headers: ['Property', 'Period'].concat(FACT_FIELDS.map(function (f) { return f[1]; })) }
};

/** Key used in Tags for the manager's free-text note on a whole month. */
const NOTE_KEY = '_NOTE';

/**
 * Rows to write for one parsed P&L upload.
 * @param {Object} parsed  result of parsePnlRows_
 * @param {string} asOf    'YYYY-MM-DD' — the date the data runs through
 * @return {{ actuals: [][], detail: [][], months: [{property, propertyName, period, stage}] }}
 */
function parsedToRows_(parsed, asOf, uploadId, settleDays) {
  const actuals = [], detail = [], months = [];
  parsed.groups.forEach(function (g) {
    // A trailing-12 report's later months can be after the data-through date
    // only if it was run early; the newest month is the open one.
    const stage = stageFor_(g.period, asOf, settleDays);
    months.push({ property: g.propertyCode, propertyName: g.propertyName, period: g.period, stage: stage,
      problems: g.problems });
    g.summary.forEach(function (l) {
      actuals.push([g.period, g.propertyCode, l.key, l.name, l.section || '', l.kind, round2_(l.amount),
        l.pct == null ? '' : l.pct, stage, asOf, uploadId]);
    });
    subLineRows_(g.period, g.propertyCode, g.detail, stage, asOf, uploadId).forEach(function (r) { actuals.push(r); });
    g.detail.forEach(function (l) {
      if (!l.amount) return; // R365 lists every account for every column; keep only posted ones
      detail.push([g.period, g.propertyCode, l.category, l.code, l.name, round2_(l.amount), uploadId]);
    });
  });
  return { actuals: actuals, detail: detail.sort(byPropertyThenPeriod_), months: months };
}

/** Actuals rows for the sales and beverage cost sub-lines of one property-month, from its sub-account detail. */
function subLineRows_(period, property, detail, stage, asOf, uploadId) {
  const byCode = {};
  (detail || []).forEach(function (d) { byCode[d.code] = (byCode[d.code] || 0) + (Number(d.amount) || 0); });
  const lines = {};
  addCosSubLines_(lines, function (c) { return byCode[c]; });
  return Object.keys(lines).map(function (k) {
    const l = lines[k];
    return [period, property, l.key, l.name, l.section, 'sub', round2_(l.amount), '', stage, asOf, uploadId];
  });
}

/** Sort order for Detail: property, then month, so one property is one block of rows. */
function byPropertyThenPeriod_(a, b) {
  const pa = String(a[1]), pb = String(b[1]);
  if (pa !== pb) return pa < pb ? -1 : 1;
  const ta = dateText_(a[0]), tb = dateText_(b[0]);
  return ta < tb ? -1 : (ta > tb ? 1 : 0);
}
/** Sort order for Labor Items: week, then property, so one week is one block of rows (new weeks are added at the end). */
function byWeekThenProperty_(a, b) {
  const ta = dateText_(a[0]), tb = dateText_(b[0]);
  if (ta !== tb) return ta < tb ? -1 : 1;
  const pa = String(a[1]), pb = String(b[1]);
  return pa < pb ? -1 : (pa > pb ? 1 : 0);
}
/** Is the list already in this order? */
function isSorted_(rows, compare) {
  for (let i = 1; i < rows.length; i++) if (compare(rows[i - 1], rows[i]) > 0) return false;
  return true;
}

/**
 * Rows to write for one parsed budget.
 * @param {Object=} meta { at, by, file } — who uploaded it, kept with the budget
 */
function budgetToRows_(budget, property, meta) {
  const rows = [];
  const blank11 = ['', '', '', '', '', '', '', '', '', '', ''];
  if (meta) {
    const info = { at: meta.at || '', by: meta.by || '', file: meta.file || '',
      checks: (budget.checks || []).map(function (c) { return { label: c.label, ok: c.ok, detail: c.detail }; }) };
    rows.push([budget.year, property, 'meta', 'upload', JSON.stringify(info), ''].concat(blank11));
  }
  if (budget.forecast) {
    const f = budget.forecast;
    Object.keys(f.lines).forEach(function (k) {
      rows.push([budget.year, property, 'forecast', k, String(f.year), round2_(f.lines[k])].concat(blank11));
    });
    if (f.net != null) rows.push([budget.year, property, 'forecast', 'NET_SALES', String(f.year), round2_(f.net)].concat(blank11));
  }
  Object.keys(budget.lines).forEach(function (k) {
    rows.push([budget.year, property, 'line', k, '', ].concat(budget.lines[k].map(round2_)));
  });
  // GL rows budgeted at zero all year are named in one row: the budget review
  // still needs to know the budget has them.
  const zero = {};
  Object.keys(budget.gl).forEach(function (code) {
    const g = budget.gl[code];
    const months = g.months.map(round2_);
    if (months.some(function (v) { return v; })) rows.push([budget.year, property, 'gl', code, g.name].concat(months));
    else zero[code] = g.name;
  });
  if (Object.keys(zero).length) rows.push([budget.year, property, 'glzero', 'gl', JSON.stringify(zero), ''].concat(blank11));
  // The daily sales budget: one row per month, the days' values as JSON.
  const byMonth = {};
  Object.keys(budget.daily).sort().forEach(function (d) {
    const m = byMonth[d.slice(0, 7)] = byMonth[d.slice(0, 7)] || { gross: [], banquet: [] };
    const day = Number(d.slice(8, 10)) - 1;
    m.gross[day] = round2_(budget.daily[d].gross);
    m.banquet[day] = round2_(budget.daily[d].banquet);
  });
  Object.keys(byMonth).sort().forEach(function (month) {
    const m = byMonth[month];
    const fill = function (a) { const out = []; for (let i = 0; i < a.length; i++) out.push(a[i] == null ? null : a[i]); return out; };
    rows.push([budget.year, property, 'days', month, JSON.stringify({ gross: fill(m.gross), banquet: fill(m.banquet) }), '']
      .concat(blank11));
  });
  return rows;
}

/**
 * Remove the rows for the given (property, period) pairs, keeping the rest.
 * Used before writing an upload so a month is replaced, never duplicated.
 */
function withoutMonths_(rows, months) {
  const drop = {};
  months.forEach(function (m) { drop[m.property + '|' + m.period] = true; });
  return rows.filter(function (r) { return !drop[r[1] + '|' + periodText_(r[0])]; });
}

/** The line a sub-line is part of ('5300' → '5185'). */
function subLineParent_(key) {
  const sub = COS_SUB_LINES.filter(function (s) { return s.key === key; })[0];
  return sub ? sub.parent : '';
}

/** Build the store Analysis.gs reads from the sheets' rows. */
function addBudgetMonths_(lines, key, months) {
  lines[key] = lines[key] ? lines[key].map(function (v, i) { return v + months[i]; }) : months;
}

function rowsToStore_(sheetRows, properties, rules) {
  const store = { properties: properties || [], actuals: {}, detail: {}, budgets: {}, tags: {}, notes: {},
    rules: Object.assign({}, DEFAULT_RULES, rules || {}) };

  (sheetRows.actuals || []).forEach(function (r) {
    const period = periodText_(r[0]), prop = String(r[1]);
    const byProp = store.actuals[prop] = store.actuals[prop] || {};
    const m = byProp[period] = byProp[period] || { stage: String(r[8] || 'settled'), asOf: dateText_(r[9]), lines: {} };
    const kind = String(r[5]), amount = Number(r[6]) || 0, pct = r[7] === '' || r[7] == null ? null : Number(r[7]);
    m.lines[String(r[2])] = kind === 'sub'
      ? { key: String(r[2]), name: String(r[3]), section: String(r[4] || ''), kind: kind, parent: subLineParent_(String(r[2])), amount: amount, pct: null }
      : { key: String(r[2]), name: String(r[3]), section: String(r[4] || ''), kind: kind, amount: amount, pct: pct };
    if (kind === 'sub') m.hasSub = true;
  });

  (sheetRows.detail || []).forEach(function (r) {
    const period = periodText_(r[0]), prop = String(r[1]);
    const byProp = store.detail[prop] = store.detail[prop] || {};
    (byProp[period] = byProp[period] || []).push({ category: String(r[2]), code: String(r[3]), name: String(r[4]),
      amount: Number(r[5]) || 0 });
  });

  (sheetRows.budget || []).forEach(function (r) {
    const year = Number(r[0]), prop = String(r[1]), kind = String(r[2]), key = String(r[3]);
    const byProp = store.budgets[prop] = store.budgets[prop] || {};
    const b = byProp[year] = byProp[year] || { lines: {}, gl: {}, daily: {}, forecast: null, meta: null };
    const months = r.slice(5, 17).map(function (v) { return Number(v) || 0; });
    if (kind === 'meta') {
      try { b.meta = JSON.parse(String(r[4] || '{}')); } catch (e) { b.meta = {}; }
      return;
    }
    if (kind === 'forecast') {
      b.forecast = b.forecast || { year: Number(r[4]) || year - 1, lines: {} };
      b.forecast.lines[key] = months[0];
      return;
    }
    if (kind === 'line' && key === '9010') addBudgetMonths_(b.lines, '6110', months);   // saved before corporate allocations moved to 6110
    else if (kind === 'line') addBudgetMonths_(b.lines, key, months);
    else if (kind === 'gl') b.gl[key] = { name: String(r[4]), months: months };
    else if (kind === 'glzero') {
      let names = {};
      try { names = JSON.parse(String(r[4] || '{}')); } catch (e) { names = {}; }
      Object.keys(names).forEach(function (code) {
        if (!b.gl[code]) b.gl[code] = { name: String(names[code]), months: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
      });
    } else if (kind === 'days') {
      let days = {};
      try { days = JSON.parse(String(r[4] || '{}')); } catch (e) { days = {}; }
      const month = periodText_(r[3]);
      (days.gross || []).forEach(function (v, i) {
        if (v == null && (days.banquet || [])[i] == null) return;
        b.daily[month + '-' + String(i + 1).padStart(2, '0')] = { gross: Number(v) || 0, banquet: Number((days.banquet || [])[i]) || 0 };
      });
    }
    else if (kind === 'daily') b.daily[dateText_(r[3])] = { gross: months[0], banquet: months[1] };   // saved before the 'days' rows
  });

  (sheetRows.tags || []).forEach(function (r) {
    const period = periodText_(r[0]), prop = String(r[1]), key = String(r[2]);
    if (key === NOTE_KEY) {
      (store.notes[prop] = store.notes[prop] || {})[period] = String(r[4] || '');
      return;
    }
    const byProp = store.tags[prop] = store.tags[prop] || {};
    (byProp[period] = byProp[period] || {})[key] = { tag: String(r[3] || ''), note: String(r[4] || '') };
  });

  // Properties seen in data but not configured are still shown.
  const known = {};
  store.properties.forEach(function (p) { known[p.code] = true; });
  Object.keys(store.actuals).forEach(function (code) {
    if (!known[code]) store.properties.push({ code: code, name: code, active: true });
  });
  // Sales and beverage cost sub-lines (see COS_SUB_LINES): actuals are saved
  // with them (from uploads before that, they come from the detail when it is
  // loaded); budgets add them from the GL rows.
  Object.keys(store.actuals).forEach(function (prop) {
    Object.keys(store.actuals[prop]).forEach(function (period) {
      const m = store.actuals[prop][period];
      const hasSub = m.hasSub;
      delete m.hasSub;
      const det = store.detail[prop] && store.detail[prop][period];
      if (!det || hasSub) return;
      const byCode = {};
      det.forEach(function (d) { byCode[d.code] = (byCode[d.code] || 0) + d.amount; });
      addCosSubLines_(m.lines, function (c) { return byCode[c]; });
    });
  });
  Object.keys(store.budgets).forEach(function (prop) {
    Object.keys(store.budgets[prop]).forEach(function (year) {
      const b = store.budgets[prop][year];
      COS_SUB_LINES.forEach(function (sub) {
        const rows = sub.codes.map(function (c) { return b.gl[c]; }).filter(Boolean);
        if (!rows.length) return;
        const months = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(function (i) {
          return rows.reduce(function (s, g) { return s + (g.months[i] || 0); }, 0);
        });
        if (months.some(function (v) { return v; })) b.lines[sub.key] = months;
      });
    });
  });
  return store;
}

/* ------------------------------------------------- moving older data over */

/**
 * Budget rows saved before the compact layout: the day-by-day rows become one
 * 'days' row per month, and GL rows budgeted at zero all year one 'glzero'
 * row. Returns the new rows, or null when there is nothing to change.
 */
function compactBudgetRows_(rows) {
  const groups = {}, order = [];
  rows.forEach(function (r) {
    const k = Number(r[0]) + '|' + String(r[1]);
    if (!groups[k]) { groups[k] = []; order.push(k); }
    groups[k].push(r);
  });
  let changed = false;
  const out = [];
  order.forEach(function (k) {
    const g = groups[k];
    const daily = {}, zero = {}, keep = [];
    let moved = 0;
    g.forEach(function (r) {
      const kind = String(r[2]);
      if (kind === 'daily') { daily[dateText_(r[3])] = { gross: Number(r[5]) || 0, banquet: Number(r[6]) || 0 }; moved++; return; }
      if (kind === 'gl' && r.slice(5, 17).every(function (v) { return !Number(v); })) {
        zero[String(r[3])] = { name: String(r[4]), months: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
        moved++;
        return;
      }
      if (kind === 'glzero') {
        let names = {};
        try { names = JSON.parse(String(r[4] || '{}')); } catch (e) { names = {}; }
        Object.keys(names).forEach(function (c) { zero[c] = { name: String(names[c]), months: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }; });
        return;
      }
      if (kind === 'days') {
        let days = {};
        try { days = JSON.parse(String(r[4] || '{}')); } catch (e) { days = {}; }
        const month = periodText_(r[3]);
        (days.gross || []).forEach(function (v, i) {
          if (v == null && (days.banquet || [])[i] == null) return;
          daily[month + '-' + String(i + 1).padStart(2, '0')] = { gross: Number(v) || 0, banquet: Number((days.banquet || [])[i]) || 0 };
        });
        return;
      }
      keep.push(r);
    });
    if (!moved) { g.forEach(function (r) { out.push(r); }); return; }
    changed = true;
    keep.concat(budgetToRows_({ year: Number(g[0][0]), lines: {}, gl: zero, daily: daily }, String(g[0][1])))
      .forEach(function (r) { out.push(r); });
  });
  return changed ? out : null;
}

/** Sub-line rows for Actuals months saved before sub-lines were kept there, from their detail. */
function missingSubLineRows_(actualsRows, detailRows) {
  const has = {}, first = {};
  actualsRows.forEach(function (r) {
    const k = String(r[1]) + '|' + periodText_(r[0]);
    if (String(r[5]) === 'sub') has[k] = true;
    if (!first[k]) first[k] = r;
  });
  const det = {};
  detailRows.forEach(function (r) {
    const k = String(r[1]) + '|' + periodText_(r[0]);
    (det[k] = det[k] || []).push({ code: String(r[3]), amount: Number(r[5]) || 0 });
  });
  const out = [];
  Object.keys(det).forEach(function (k) {
    const a = first[k];
    if (has[k] || !a) return;
    subLineRows_(periodText_(a[0]), String(a[1]), det[k], String(a[8] || 'settled'), dateText_(a[9]), String(a[10] || ''))
      .forEach(function (r) { out.push(r); });
  });
  return out;
}

/** Sheets may turn '2026-10' into a Date; always read periods back as 'YYYY-MM'. */
function periodText_(v) {
  if (v instanceof Date) return v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0');
  return String(v).slice(0, 7);
}
function dateText_(v) {
  if (v instanceof Date) {
    return v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0') + '-' + String(v.getDate()).padStart(2, '0');
  }
  return String(v || '').slice(0, 10);
}
function round2_(n) { return Math.round((Number(n) || 0) * 100) / 100; }
