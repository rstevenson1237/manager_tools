/*******************************************************************************
 * Facts.gs — Monthly Facts, and the trends read from them. Plain JavaScript
 * with no Apps Script services, so the Node tests run it.
 *
 * MONTHLY FACTS (SHEETS.facts): one row per property-month, rebuilt from the
 * other tabs after every upload (refreshFacts_ in Code.gs):
 *   P&L        the lines in FACT_PNL_KEYS (Store.gs), actual and budget; the
 *              stage, the data-through date, days in the month, days with
 *              data, and the share of the month's sales budget to date.
 *   Labor      past weeks (stage 'actual') split across months by day: a
 *              week's figures are 1/7 per day. Hourly = FOH + BOH; management
 *              is scheduled hours only. Uses the job code groups in _Config.
 *   Inventory  every count checked for the month, added together: value in
 *              total and by P&L line, price and quantity effect, value of
 *              items that went to zero.
 *   Menu audit a snapshot of each property's counts (items, recipe linked, in
 *              Toast, prices off the guideline), taken at each menu audit
 *              upload for the month it was made. The menu audit keeps only
 *              its current state, so a snapshot is kept when the facts are
 *              rebuilt.
 *
 * TRENDS (TREND_DEFS). Each trend is a sum of fields, or a ratio of two sums,
 * over the properties in it. "All properties" adds the fields across
 * properties first, then takes the ratio. Rules:
 *   - A property counts in a month only if it has the trend's data that month
 *     (P&L for P&L lines, labor weeks for labor, a count for inventory).
 *   - Same store: only properties with data both that month and the same
 *     month last year; last year is drawn for the same properties.
 *   - Month to date: P&L dollar lines are projected to the full month (the
 *     actual divided by the budget's share of the month's sales to date, or
 *     by the share of days). Ratios are not projected.
 *   - Budget: P&L trends only; for "All properties" only when every property
 *     in the point has a budget.
 ******************************************************************************/

const FACT_LABOR_GROUPS = ['FOH', 'BOH'];

/* ------------------------------------------------------------------ build */

/**
 * The facts for every property-month the sources hold.
 * @param {Object} src {
 *   store       rowsToStore_ result (actuals and budgets; no detail needed),
 *   laborWeeks  laborWeekFromRow_ list, laborJobs laborJobFromRow_ list, groupOf (job → group),
 *   invChecks   inventoryCheckFromRow_ list,
 *   previous    facts as they were (their menu snapshots are kept),
 *   menu        { 'property|period': { items, linked, toast, priceOff, at } } new snapshots }
 * @return {Object[]} facts, sorted by property then period
 */
function buildFacts_(src) {
  const by = {};
  const fact = function (prop, period) {
    const k = prop + '|' + period;
    if (!by[k]) {
      const y = Number(period.slice(0, 4)), m = Number(period.slice(5, 7));
      by[k] = { property: prop, period: period, stage: '', asOf: '', days: new Date(y, m, 0).getDate(), dataDays: null, mtdShare: null };
    }
    return by[k];
  };
  const store = src.store || { actuals: {}, budgets: {} };

  // P&L actuals.
  Object.keys(store.actuals || {}).forEach(function (prop) {
    Object.keys(store.actuals[prop]).forEach(function (period) {
      const m = store.actuals[prop][period], f = fact(prop, period);
      f.stage = m.stage; f.asOf = m.asOf || '';
      f.dataDays = f.days;
      f.mtdShare = 1;
      if (m.stage === 'mtd' && m.asOf && m.asOf.slice(0, 7) === period) {
        const day = Number(m.asOf.slice(8, 10));
        f.dataDays = Math.min(day, f.days);
        const byYear = budgetYear_(store, prop, period);
        f.mtdShare = factRound_(budgetMonthFraction_(byYear ? byYear.daily : null, Number(period.slice(0, 4)), Number(period.slice(5, 7)), day), 4);
      }
      FACT_PNL_KEYS.forEach(function (k) { f['a.' + k] = factRound_(m.lines[k] ? m.lines[k].amount : 0); });
    });
  });
  // Budgets, for every month of a budgeted year.
  Object.keys(store.budgets || {}).forEach(function (prop) {
    Object.keys(store.budgets[prop]).forEach(function (year) {
      for (let mi = 1; mi <= 12; mi++) {
        const period = year + '-' + (mi < 10 ? '0' : '') + mi;
        const b = budgetMonth_(store, prop, period);
        if (!b) continue;
        const f = fact(prop, period);
        FACT_PNL_KEYS.forEach(function (k) { f['b.' + k] = factRound_(b[k] || 0); });
      }
    });
  });

  // Labor: past weeks, a seventh of the week to each day's month.
  const groupOf = src.groupOf || function () { return 'NONE'; };
  const jobsByWeek = {};
  (src.laborJobs || []).forEach(function (j) { (jobsByWeek[j.property + '|' + j.week] = jobsByWeek[j.property + '|' + j.week] || []).push(j); });
  (src.laborWeeks || []).forEach(function (w) {
    if (w.stage !== 'actual') return;
    const t = { sales: w.sales.net, hrs: 0, sch: 0, ot: 0, prem: 0, added: 0, foh: 0, boh: 0, mgmt: 0, fohPay: 0, bohPay: 0 };
    (jobsByWeek[w.property + '|' + w.week] || []).forEach(function (j) {
      const grp = groupOf(j.job), x = j.totals, e = j.extra || {};
      if (grp === 'MGMT') { t.mgmt += x.s; return; }
      if (FACT_LABOR_GROUPS.indexOf(grp) === -1) return;
      t.hrs += x.a + x.o; t.sch += x.s; t.ot += x.ot; t.prem += e.otPremium || 0; t.added += e.addedHrs || 0;
      if (grp === 'FOH') { t.foh += x.a + x.o; t.fohPay += x.aa + x.oa; } else { t.boh += x.a + x.o; t.bohPay += x.aa + x.oa; }
    });
    for (let i = 0; i < 7; i++) {
      const d = laborAddDays_(w.week, i), f = fact(w.property, d.slice(0, 7));
      f.labDays = (f.labDays || 0) + 1;
      [['labSales', 'sales'], ['labHrs', 'hrs'], ['labSchHrs', 'sch'], ['labOtHrs', 'ot'], ['labOtPremium', 'prem'], ['labAddedHrs', 'added'],
        ['labFohHrs', 'foh'], ['labBohHrs', 'boh'], ['labMgmtHrs', 'mgmt'], ['labFohPay', 'fohPay'], ['labBohPay', 'bohPay']].forEach(function (p) {
        f[p[0]] = (f[p[0]] || 0) + t[p[1]] / 7;
      });
    }
  });

  // Inventory: every count of the month added together.
  const invLine = { invFood: ['5002'], invLiquor: ['5300'], invBeer: ['5400'], invWine: ['5500'], invNa: ['5190'] };
  (src.invChecks || []).forEach(function (c) {
    const f = fact(c.property, c.period), pnl = (c.summary && c.summary.pnl) || {};
    f.invCounts = (f.invCounts || 0) + 1;
    f.invTotal = (f.invTotal || 0) + c.current;
    f.invPriceEffect = (f.invPriceEffect || 0) + c.priceEffect;
    f.invQtyEffect = (f.invQtyEffect || 0) + c.qtyEffect;
    f.invWentToZero = (f.invWentToZero || 0) + ((c.summary && c.summary.wentToZero && c.summary.wentToZero.value) || 0);
    Object.keys(invLine).forEach(function (field) {
      f[field] = (f[field] || 0) + invLine[field].reduce(function (s, k) { return s + (pnl[k] ? Number(pnl[k][0]) || 0 : 0); }, 0);
    });
  });

  // Menu audit snapshots: the ones kept, then the new ones.
  const setMenu = function (prop, period, m) {
    const f = fact(prop, period);
    f.menuItems = m.items; f.menuLinked = m.linked; f.menuToast = m.toast; f.menuPriceOff = m.priceOff; f.menuAt = m.at || '';
  };
  (src.previous || []).forEach(function (p) {
    if (p.menuItems != null) setMenu(p.property, p.period, { items: p.menuItems, linked: p.menuLinked, toast: p.menuToast, priceOff: p.menuPriceOff, at: p.menuAt });
  });
  Object.keys(src.menu || {}).forEach(function (k) { const i = k.indexOf('|'); setMenu(k.slice(0, i), k.slice(i + 1), src.menu[k]); });

  return Object.keys(by).map(function (k) {
    const f = by[k];
    FACT_FIELDS.forEach(function (x) { if (typeof f[x[0]] === 'number' && x[0] !== 'mtdShare') f[x[0]] = factRound_(f[x[0]]); });
    return f;
  }).sort(function (a, b) { return a.property < b.property ? -1 : a.property > b.property ? 1 : (a.period < b.period ? -1 : a.period > b.period ? 1 : 0); });
}

function factRound_(n, places) { const p = Math.pow(10, places == null ? 2 : places); return Math.round((Number(n) || 0) * p) / p; }

/** Fact ⇄ Monthly Facts row. Missing values are blank cells. */
function factRow_(f) {
  return [f.property, f.period].concat(FACT_FIELDS.map(function (x) { const v = f[x[0]]; return v == null ? '' : v; }));
}
function factFromRow_(r) {
  const f = { property: String(r[0]), period: periodText_(r[1]) };
  FACT_FIELDS.forEach(function (x, i) {
    const v = r[i + 2];
    if (x[0] === 'stage' || x[0] === 'menuAt') f[x[0]] = String(v == null ? '' : v);
    else if (x[0] === 'asOf') f.asOf = v ? dateText_(v) : '';
    else f[x[0]] = v === '' || v == null ? null : Number(v);
  });
  return f;
}

/* ----------------------------------------------------------------- trends */

/**
 * The trends. num / den: fields added up (a leading '-' subtracts); den
 * empty = a sum. factor: 100 for a %. perDay: the denominator is per day of
 * data (days on hand). src: which data a property needs that month.
 * up: 1 when higher is better. flow: a P&L amount, projected in a
 * month-to-date month.
 */
const TREND_GROUPS = [
  { key: 'pnl', label: 'P&L' }, { key: 'cos', label: 'Cost of sales and mix' }, { key: 'lines', label: 'P&L lines ($)' },
  { key: 'labor', label: 'Labor (weekly exports)' }, { key: 'inv', label: 'Inventory' }, { key: 'menu', label: 'Menu audit' }];
const BEV_SALES_ = ['a.4310', 'a.4410', 'a.4510', 'a.4520'];
const TREND_DEFS = [
  { key: 'OI_PCT', group: 'pnl', label: 'Operating income %', num: ['a.OPERATING_INCOME'], den: ['a.NET_SALES'], factor: 100, src: 'pnl', up: 1 },
  { key: 'OPERATING_INCOME', group: 'pnl', label: 'Operating income ($)', num: ['a.OPERATING_INCOME'], src: 'pnl', up: 1, flow: true },
  { key: 'NET_SALES', group: 'pnl', label: 'Net sales', num: ['a.NET_SALES'], src: 'pnl', up: 1, flow: true },
  { key: 'PRIME_PCT', group: 'pnl', label: 'Prime cost %', num: ['a.TOTAL_5000', 'a.TOTAL_6000'], den: ['a.NET_SALES'], factor: 100, src: 'pnl' },
  { key: 'COS_PCT', group: 'pnl', label: 'Cost of sales %', num: ['a.TOTAL_5000'], den: ['a.NET_SALES'], factor: 100, src: 'pnl' },
  { key: 'LABOR_PCT', group: 'pnl', label: 'Labor %', num: ['a.TOTAL_6000'], den: ['a.NET_SALES'], factor: 100, src: 'pnl' },
  { key: 'EXP_PCT', group: 'pnl', label: 'Expenses (7000) %', num: ['a.TOTAL_7000'], den: ['a.NET_SALES'], factor: 100, src: 'pnl' },
  { key: 'COMPS_PCT', group: 'pnl', label: 'Discounts & comps % of gross sales', num: ['-a.4560'], den: ['a.4100'], factor: 100, src: 'pnl' },
  { key: 'FOOD_COST_PCT', group: 'cos', label: 'Food cost % of food sales', num: ['a.5002'], den: ['a.4110'], factor: 100, src: 'pnl' },
  { key: 'BEV_COST_PCT', group: 'cos', label: 'Beer, wine & liquor cost % of their sales', num: ['a.5185'], den: BEV_SALES_, factor: 100, src: 'pnl' },
  { key: 'LIQUOR_COST_PCT', group: 'cos', label: 'Liquor cost % of liquor sales', num: ['a.5300'], den: ['a.4310'], factor: 100, src: 'pnl' },
  { key: 'BEER_COST_PCT', group: 'cos', label: 'Beer cost % of beer sales', num: ['a.5400'], den: ['a.4410'], factor: 100, src: 'pnl' },
  { key: 'WINE_COST_PCT', group: 'cos', label: 'Wine cost % of wine sales', num: ['a.5500'], den: ['a.4510'], factor: 100, src: 'pnl' },
  { key: 'NA_COST_PCT', group: 'cos', label: 'NA beverage cost % of NA sales', num: ['a.5190'], den: ['a.4210'], factor: 100, src: 'pnl' },
  { key: 'BEV_MIX_PCT', group: 'cos', label: 'Beer, wine & liquor share of net sales', num: BEV_SALES_, den: ['a.NET_SALES'], factor: 100, src: 'pnl', up: 1 },
  { key: 'WINE_MIX_PCT', group: 'cos', label: 'Wine share of beer, wine & liquor sales', num: ['a.4510'], den: BEV_SALES_, factor: 100, src: 'pnl', up: 1 },
  { key: '4110', group: 'lines', label: '4110 Food Sales', num: ['a.4110'], src: 'pnl', up: 1, flow: true },
  { key: 'BEV_SALES', group: 'lines', label: 'Beer, wine & liquor sales', num: BEV_SALES_, src: 'pnl', up: 1, flow: true },
  { key: '5002', group: 'lines', label: '5002 Food Cost', num: ['a.5002'], src: 'pnl', flow: true },
  { key: '5185', group: 'lines', label: '5185 Beer, Wine & Liquor', num: ['a.5185'], src: 'pnl', flow: true },
  { key: '6110', group: 'lines', label: '6110 Management', num: ['a.6110'], src: 'pnl', flow: true },
  { key: '6201', group: 'lines', label: '6201 FOH Hourly', num: ['a.6201'], src: 'pnl', flow: true },
  { key: '6209', group: 'lines', label: '6209 BOH Hourly', num: ['a.6209'], src: 'pnl', flow: true },
  { key: '6275', group: 'lines', label: '6275 Payroll Related', num: ['a.6275'], src: 'pnl', flow: true },
  { key: '7005', group: 'lines', label: '7005 Direct Operating', num: ['a.7005'], src: 'pnl', flow: true },
  { key: '7202', group: 'lines', label: '7202 Music & Entertainment', num: ['a.7202'], src: 'pnl', flow: true },
  { key: '7300', group: 'lines', label: '7300 Marketing', num: ['a.7300'], src: 'pnl', flow: true },
  { key: '7400', group: 'lines', label: '7400 Utilities', num: ['a.7400'], src: 'pnl', flow: true },
  { key: '7500', group: 'lines', label: '7500 General & Admin', num: ['a.7500'], src: 'pnl', flow: true },
  { key: '7590', group: 'lines', label: '7590 Repairs & Maintenance', num: ['a.7590'], src: 'pnl', flow: true },
  { key: '9100', group: 'lines', label: '9100 Management Fee', num: ['a.9100'], src: 'pnl', flow: true },
  { key: '8100', group: 'lines', label: '8100 Occupancy', num: ['a.8100'], src: 'pnl', flow: true },
  { key: 'LAB_SALES_PER_HR', group: 'labor', label: 'Net sales per hourly labor hour', num: ['labSales'], den: ['labHrs'], factor: 1, src: 'labor', up: 1, unit: 'money' },
  { key: 'LAB_HOURLY_PCT', group: 'labor', label: 'Hourly labor % of net sales', num: ['labFohPay', 'labBohPay'], den: ['labSales'], factor: 100, src: 'labor' },
  { key: 'LAB_FOH_PCT', group: 'labor', label: 'FOH labor % of net sales', num: ['labFohPay'], den: ['labSales'], factor: 100, src: 'labor' },
  { key: 'LAB_BOH_PCT', group: 'labor', label: 'BOH labor % of net sales', num: ['labBohPay'], den: ['labSales'], factor: 100, src: 'labor' },
  { key: 'LAB_SCHED_PCT', group: 'labor', label: 'Hours worked % of hours scheduled (hourly)', num: ['labHrs'], den: ['labSchHrs'], factor: 100, src: 'labor' },
  { key: 'LAB_OT_PCT', group: 'labor', label: 'Overtime hours % of hours worked', num: ['labOtHrs'], den: ['labHrs'], factor: 100, src: 'labor' },
  { key: 'LAB_OT_WEEK', group: 'labor', label: 'Overtime premium per week ($)', num: ['labOtPremium'], den: ['labDays'], factor: 7, src: 'labor', unit: 'money' },
  { key: 'LAB_ADDED_WEEK', group: 'labor', label: 'Hours added over the schedule per week', num: ['labAddedHrs'], den: ['labDays'], factor: 7, src: 'labor', unit: 'hours' },
  { key: 'INV_DAYS_FOOD', group: 'inv', label: 'Food inventory: days on hand', num: ['invFood'], den: ['a.5002'], perDay: true, src: 'pnlinv', unit: 'days' },
  { key: 'INV_DAYS_BEV', group: 'inv', label: 'Beer, wine & liquor inventory: days on hand', num: ['invLiquor', 'invBeer', 'invWine'], den: ['a.5185'], perDay: true, src: 'pnlinv', unit: 'days' },
  { key: 'INV_TOTAL', group: 'inv', label: 'Inventory on hand ($)', num: ['invTotal'], src: 'inv' },
  { key: 'INV_PRICE_EFFECT', group: 'inv', label: 'Inventory change from price ($)', num: ['invPriceEffect'], src: 'inv' },
  { key: 'MENU_LINKED_PCT', group: 'menu', label: 'Beverage items with a recipe link %', num: ['menuLinked'], den: ['menuItems'], factor: 100, src: 'menu', up: 1 },
  { key: 'MENU_TOAST_PCT', group: 'menu', label: 'Beverage items in Toast %', num: ['menuToast'], den: ['menuItems'], factor: 100, src: 'menu', up: 1 },
  { key: 'MENU_PRICE_OFF', group: 'menu', label: 'Toast prices off the guideline', num: ['menuPriceOff'], src: 'menu', unit: 'number' }
];

function trendDef_(key) { return TREND_DEFS.filter(function (d) { return d.key === key; })[0] || null; }
/** The kind of number a trend is: pct, money, hours, days or number. */
function trendUnit_(d) { return d.unit || (d.den && d.factor === 100 ? 'pct' : 'money'); }

/** Does a property-month have the data a trend needs? */
function factHas_(f, src) {
  if (!f) return false;
  const pnl = !!f.stage, labor = f.labDays > 0, inv = f.invCounts > 0, menu = f.menuItems > 0;
  return src === 'pnl' ? pnl : src === 'labor' ? labor : src === 'inv' ? inv : src === 'pnlinv' ? pnl && inv : src === 'menu' ? menu : false;
}

/** Sum of fields over facts ('-' subtracts); source 'b' reads the budget fields. null when a fact lacks one. */
function factSum_(facts, fields, source, project) {
  let s = 0;
  for (let i = 0; i < facts.length; i++) {
    const f = facts[i];
    let part = 0;
    for (let j = 0; j < fields.length; j++) {
      let name = fields[j], sign = 1;
      if (name.charAt(0) === '-') { sign = -1; name = name.slice(1); }
      if (source === 'b') name = name.replace(/^a\./, 'b.');
      const v = f[name];
      if (v == null) return null;
      part += sign * v;
    }
    s += project && f.stage === 'mtd' && f.mtdShare > 0 ? part / f.mtdShare : part;
  }
  return s;
}

/** A trend's value over a set of property-months, or null. */
function trendValue_(d, facts, source, project) {
  if (!facts.length) return null;
  if (source === 'b' && d.src !== 'pnl') return null;
  const num = factSum_(facts, d.num, source, project && d.flow);
  if (num == null) return null;
  if (!d.den) return num;
  let den = factSum_(facts, d.den, source, false);
  if (d.perDay) {
    // Cost per day of data: each month's cost over its own days.
    den = 0;
    for (let i = 0; i < facts.length; i++) {
      const c = factSum_([facts[i]], d.den, source, false);
      const days = source === 'b' ? facts[i].days : (facts[i].dataDays || facts[i].days);
      if (c == null || !days) return null;
      den += c / days;
    }
    return den ? num / den : null;
  }
  return den ? num / den * (d.factor || 1) : null;
}

/**
 * Monthly series of one trend for one property, or 'ALL' properties.
 * @param {Object[]} facts   all facts (factFromRow_)
 * @param {string[]} props   the active property codes ('ALL' uses them all)
 * @param {Object=} opts     { sameStore: true }
 */
function buildFactTrend_(facts, props, prop, key, endPeriod, months, opts) {
  opts = opts || {};
  const d = trendDef_(key);
  if (!d) throw new Error('Unknown trend: ' + key);
  const at = {};
  facts.forEach(function (f) { at[f.property + '|' + f.period] = f; });
  const codes = prop === 'ALL' ? props : [prop];
  const same = !!opts.sameStore && prop === 'ALL';
  const points = [];
  for (let i = months - 1; i >= 0; i--) {
    const period = periodAdd_(endPeriod, -i), lyPeriod = periodAdd_(period, -12);
    let inPoint = codes.filter(function (c) { return factHas_(at[c + '|' + period], d.src); });
    if (same) inPoint = inPoint.filter(function (c) { return factHas_(at[c + '|' + lyPeriod], d.src); });
    const now = inPoint.map(function (c) { return at[c + '|' + period]; });
    // Last year for the same properties; one property shows its last year even in a month not on file yet.
    const ly = (prop === 'ALL' ? inPoint : codes).map(function (c) { return at[c + '|' + lyPeriod]; });
    const stages = now.map(function (f) { return f.stage; }).filter(Boolean);
    const mtd = !!d.flow && stages.indexOf('mtd') !== -1;
    const point = {
      period: period, properties: now.length,
      stage: d.src === 'pnl' || d.src === 'pnlinv'
        ? (stages.indexOf('mtd') !== -1 ? 'mtd' : stages.indexOf('preliminary') !== -1 ? 'preliminary' : stages.length ? 'settled' : null)
        : (now.length ? 'settled' : null),
      actual: trendValue_(d, now, 'a', true),
      raw: mtd ? trendValue_(d, now, 'a', false) : null,
      projected: mtd,
      dataDays: mtd && now.length === 1 ? now[0].dataDays : null,
      budget: trendValue_(d, now, 'b', false),
      ly: ly.length && ly.every(function (f) { return factHas_(f, d.src); }) ? trendValue_(d, ly, 'a', false) : null
    };
    points.push(point);
  }
  return { property: prop, key: key, label: d.label, unit: trendUnit_(d), isPct: trendUnit_(d) === 'pct', up: d.up || -1,
    sameStore: same, points: points };
}
