/*******************************************************************************
 * WineRules.gs — what a wine and a section are, how the three reports are
 * read, and what each one changes. Plain JavaScript (no Apps Script services)
 * so tests/ runs it in Node. Code.gs and Import.gs read and write the sheets.
 *
 * ONE ROW PER LINE OF THE WINE LIST
 *   A wine is known by its item name, normally the R365 one. When R365 keeps
 *   several vintages under one item, each has its own row: "X", "X (2)" ...,
 *   and `r365` names the item they share. Reports fill every row of an item.
 *   Fields come from two places that never overwrite each other:
 *   list fields    typed in the app: name, vintage, section, bin, price ...
 *   report fields  filled by uploads: unit, cost, count, vendor, Toast price ...
 *
 * THE THREE UPLOADS (wlDetectReport_ tells them apart by their columns)
 *   inventory   R365 Variance Details. Every count is replaced: a wine that is
 *               not in the file ends up with no count. Sets unit and cost.
 *   purchases   R365 Receiving by Purchased Item. The latest purchase of each
 *               wine sets vendor and date. Its cost is used only when it is
 *               for the unit the wine is counted in: a case price is not a
 *               bottle cost.
 *   toast       Toast menu item export. Every Toast price is replaced, from
 *               the button the wine is linked to, else the one named "BTL " +
 *               the item name, else the one named exactly as the item. The
 *               buttons are kept, to suggest links for the wines without one.
 *   Inventory and purchases add wines they see for the first time, as New.
 ******************************************************************************/

const WL_STATUS_NEW = 'New', WL_STATUS_ON = 'On list', WL_STATUS_OFF = 'Off list';
const WL_STATUSES = [WL_STATUS_NEW, WL_STATUS_ON, WL_STATUS_OFF];

/** The columns of the Wine List sheet, in order. `edit` marks the list fields. */
const WINE_COLUMNS = [
  { field: 'item',         header: 'Item',          type: 'text' },
  { field: 'status',       header: 'Status',        type: 'text',   edit: true },
  { field: 'name',         header: 'Name',          type: 'text',   edit: true },
  { field: 'vintage',      header: 'Vintage',       type: 'text',   edit: true },
  { field: 'section',      header: 'Section ID',    type: 'text',   edit: true },
  { field: 'bin',          header: 'Bin',           type: 'text',   edit: true },
  { field: 'price',        header: 'Menu Price',    type: 'number', edit: true },
  { field: 'par',          header: 'Par',           type: 'number', edit: true },
  { field: 'storage',      header: 'Storage',       type: 'text',   edit: true },
  { field: 'notes',        header: 'Notes',         type: 'text',   edit: true },
  { field: 'uom',          header: 'UofM',          type: 'text' },
  { field: 'cost',         header: 'Cost',          type: 'number' },
  { field: 'count',        header: 'Count',         type: 'number' },
  { field: 'vendor',       header: 'Vendor',        type: 'text' },
  { field: 'lastPurchase', header: 'Last Purchase', type: 'text' },   // yyyy-mm-dd
  { field: 'toastPrice',   header: 'Toast Price',   type: 'number' },
  { field: 'toastName',    header: 'Toast Button',  type: 'text' },     // set when linked by hand; blank: matched by name
  { field: 'cat2',         header: 'Category 2',    type: 'text' },
  { field: 'cat3',         header: 'Category 3',    type: 'text' },
  { field: 'r365',         header: 'R365 Item',     type: 'text' },     // blank: same as Item
  { field: 'costWas',      header: 'Previous Cost', type: 'number' },   // set while the cost is far from it
  { field: 'costOk',       header: 'Cost Checked',  type: 'number' },   // the cost someone said is right
  { field: 'editedBy',     header: 'Edited By',     type: 'text' },
  { field: 'editedAt',     header: 'Edited At',     type: 'text' }
];

/** Heading levels, as in the printed list's outline. */
const SECTION_LEVELS = { 1: 'Style', 2: 'Country', 3: 'Region', 4: 'Appellation', 5: 'Sub-appellation' };
const SECTION_COLUMNS = [
  { field: 'id',      header: 'Section ID', type: 'text' },
  { field: 'level',   header: 'Level',      type: 'number' },
  { field: 'title',   header: 'Title',      type: 'text' },
  { field: 'subtext', header: 'Subtext',    type: 'text' },
  { field: 'newPage', header: 'New Page',   type: 'flag' },
  { field: 'hidden',  header: 'Hidden',     type: 'flag' }
];

/** The live buttons of the last Toast upload. */
const TOAST_COLUMNS = [
  { field: 'name',    header: 'Name',    type: 'text' },
  { field: 'price',   header: 'Price',   type: 'number' },
  { field: 'created', header: 'Created', type: 'text' }
];

const WL_REPORTS = [
  { key: 'inventory', label: 'Inventory' },
  { key: 'purchases', label: 'Purchases' },
  { key: 'toast',     label: 'Toast prices' }
];

/* ================================================================ values */

function wlText_(v) { return v == null ? '' : String(v).replace(/^\uFEFF/, '').trim(); }
/** The name as compared: one space between words, lower case. */
function wlKey_(v) { return wlText_(v).replace(/\s+/g, ' ').toLowerCase(); }
/** A number, or null when blank or unreadable: "$1,250.00" → 1250, "($2.50)" → -2.5. */
function wlNumber_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const s = wlText_(v).replace(/[$,\s]/g, '');
  if (!s) return null;
  const n = Number(s.replace(/[()]/g, ''));
  if (!isFinite(n)) return null;
  return /^\(.*\)$/.test(s) ? -n : n;
}
/** A checkbox, or what people type for one. */
function wlFlag_(v) { return v === true || /^(true|yes|y|x|1)$/i.test(wlText_(v)); }
/** '12/5/2026 12:00:00 AM', '12/05/26', '2026-12-05' or a Date → '2026-12-05'; '' when unreadable. */
function wlDate_(v) {
  const p = function (n) { return ('0' + n).slice(-2); };
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return isNaN(v) ? '' : v.getFullYear() + '-' + p(v.getMonth() + 1) + '-' + p(v.getDate());
  }
  const s = wlText_(v);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?!\d)/);
  return m ? (m[3].length === 2 ? '20' : '') + m[3] + '-' + p(m[1]) + '-' + p(m[2]) : '';
}

/** A cell as its column's type. */
function wlRead_(col, v) {
  if (col.type === 'number') return wlNumber_(v);
  if (col.type === 'flag') return wlFlag_(v);
  return wlText_(v);
}
/** Sheet values (header row first) → objects, by header name. Rows without `keyField` are skipped. */
function wlFromValues_(columns, values, keyField) {
  const head = (values[0] || []).map(wlKey_);
  const at = columns.map(function (c) { return head.indexOf(wlKey_(c.header)); });
  return values.slice(1).map(function (r) {
    const o = {};
    columns.forEach(function (c, i) { o[c.field] = wlRead_(c, at[i] === -1 ? '' : r[at[i]]); });
    return o;
  }).filter(function (o) { return o[keyField] !== '' && o[keyField] != null; });
}
function wlToValues_(columns, list) {
  return list.map(function (o) {
    return columns.map(function (c) { return o[c.field] == null ? '' : o[c.field]; });
  });
}

function newWine_(item) {
  const w = {};
  WINE_COLUMNS.forEach(function (c) { w[c.field] = c.type === 'number' ? null : ''; });
  w.item = item;
  w.status = WL_STATUS_NEW;
  return w;
}

/** The R365 item a row belongs to, as compared. */
function wlItemKey_(w) { return wlKey_(w.r365 || w.item); }

/** Another row for the same R365 item: "X (2)", with the report fields of the first. */
function anotherVintage_(w, wines) {
  const base = w.r365 || w.item, used = {};
  wines.forEach(function (x) { used[wlKey_(x.item)] = true; });
  let n = 2;
  while (used[wlKey_(base + ' (' + n + ')')]) n++;
  const copy = newWine_(base + ' (' + n + ')');
  copy.r365 = base;
  ['name', 'section', 'status', 'uom', 'cost', 'costWas', 'costOk', 'count', 'vendor', 'lastPurchase', 'cat2', 'cat3'].forEach(function (f) { copy[f] = w[f]; });
  return copy;
}

/* ================================================================ costs that look wrong */

/**
 * The invoice import can mix up case and bottle, so a cost far from the last
 * one is called out. The first two are the inventory audit's (INV_RULES).
 * Most wines sell for 2 to 7 times their cost, so a cost far outside that is
 * called out too: it shows a mistake that was there from the start.
 */
const WL_COST_RATIO = 2.5;
const WL_PACK_SIZES = [2, 4, 6, 8, 10, 12, 15, 20, 24, 30, 36, 48], WL_PACK_TOLERANCE = 0.03;
const WL_MIN_MARKUP = 1.5, WL_MAX_MARKUP = 10;

function costJumped_(from, to) { return from > 0 && to > 0 && (to / from >= WL_COST_RATIO || from / to >= WL_COST_RATIO); }
/** A new cost from a report. The one before is kept while the new one is far from it. */
function setCost_(w, cost) {
  if (cost == null) return;
  const before = w.costWas != null ? w.costWas : w.cost;
  w.cost = cost;
  w.costWas = before > 0 && (cost <= 0 || costJumped_(before, cost)) ? before : null;
}
function wlMoney_(v) {
  const p = Number(v).toFixed(2).split('.');
  return '$' + p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (p[1] === '00' ? '' : '.' + p[1]);
}

/** What looks wrong about a wine's cost, or ''. */
function wineCostIssue_(w) {
  if (w.cost == null) return '';
  if (w.cost <= 0) return w.count > 0 ? 'Counted ' + w.count + ' but the cost is ' + wlMoney_(w.cost) + (w.costWas ? ' (was ' + wlMoney_(w.costWas) + ')' : '') : '';
  const price = w.price || w.toastPrice, what = w.price ? 'menu price' : 'Toast price';
  const fits = function (cost) { return price / cost >= WL_MIN_MARKUP && price / cost < WL_MAX_MARKUP; };
  // A jump from a cost that did not fit the price to one that does is a correction.
  if (w.costWas > 0 && costJumped_(w.costWas, w.cost) && !(price && fits(w.cost) && !fits(w.costWas))) {
    const up = w.cost > w.costWas, r = up ? w.cost / w.costWas : w.costWas / w.cost;
    const pack = WL_PACK_SIZES.filter(function (p) { return Math.abs(r - p) / p <= WL_PACK_TOLERANCE; })[0];
    return 'Cost went from ' + wlMoney_(w.costWas) + ' to ' + wlMoney_(w.cost) + ' (' + (up ? '×' : '÷') + (r >= 9.95 ? Math.round(r) : r.toFixed(1)) + ').' +
      (!pack ? ' Which is right?' : up ? ' Looks like a case price on one bottle, or the earlier cost was too low.' : ' Looks like a bottle price split as a case of ' + pack + ', or the earlier cost was a case price.');
  }
  if (!price || fits(w.cost) || (w.costOk > 0 && !costJumped_(w.costOk, w.cost))) return '';
  if (w.cost > price) return 'Cost ' + wlMoney_(w.cost) + ' is above the ' + wlMoney_(price) + ' ' + what + '. Maybe a case price' + (w.price ? '.' : ', or the button is for a glass.');
  if (price / w.cost < WL_MIN_MARKUP) return 'Cost ' + wlMoney_(w.cost) + ' is ' + Math.round(w.cost / price * 100) + '% of the ' + wlMoney_(price) + ' ' + what;
  return 'Cost ' + wlMoney_(w.cost) + ' is very low for a ' + wlMoney_(price) + ' ' + what + '. Maybe split as a case.';
}

/* ================================================================ edits */

/** Check one wine's edits. Returns clean values; throws with what is wrong. */
function cleanWineEdit_(fields, sectionIds) {
  const out = {};
  Object.keys(fields || {}).forEach(function (f) {
    const col = WINE_COLUMNS.filter(function (c) { return c.field === f && c.edit; })[0];
    if (!col) throw new Error('"' + f + '" cannot be edited.');
    const v = wlRead_(col, fields[f]);
    if (col.type === 'number') {
      if (v == null && wlText_(fields[f])) throw new Error(col.header + ' must be a number.');
      if (v != null && v < 0) throw new Error(col.header + ' cannot be negative.');
    }
    if (f === 'status' && WL_STATUSES.indexOf(v) === -1) throw new Error('Unknown status "' + v + '".');
    if (f === 'section' && v && sectionIds.indexOf(v) === -1) throw new Error('That section no longer exists. Refresh the page.');
    out[f] = v;
  });
  return out;
}

/** Check a sections outline. `newId` makes an id for a section not on file. */
function cleanSections_(list, onFile, newId) {
  if (!Array.isArray(list)) throw new Error('No sections to save.');
  const known = {}, used = {};
  (onFile || []).forEach(function (s) { known[s.id] = true; });
  return list.map(function (s, i) {
    const title = wlText_(s.title), level = Number(s.level);
    if (!title) throw new Error('Section ' + (i + 1) + ' has no title.');
    if (!SECTION_LEVELS[level]) throw new Error('"' + title + '" has no heading level.');
    const id = known[s.id] && !used[s.id] ? s.id : newId();
    used[id] = true;
    return { id: id, level: level, title: title, subtext: wlText_(s.subtext), newPage: wlFlag_(s.newPage), hidden: wlFlag_(s.hidden) };
  });
}

/* ================================================================ the printed list */

/** How wines are ordered within a section. The first is used until an administrator picks another. */
const WL_PRINT_ORDERS = ['name', 'price', 'bin'];

/**
 * The list as it prints: { items, left }.
 *   items  headings { h: level, t: title, s: subtext, page: starts a new page }
 *          and wines { n: name and vintage, b: bin, p: price }, top to bottom
 *   left   wines on the list that do not print: { noName, noSection, hidden: [item names] }
 * Only wines with status On list print. A section with no wine in it or under
 * it is left out, and so is a hidden one with everything under it. A new page
 * asked for by a section that is left out starts at the next one that prints.
 */
function wlPrintList_(sections, wines, order) {
  const items = [], left = { noName: [], noSection: [], hidden: [] }, by = {}, rows = [];
  const byName = function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }) || a.vintage.localeCompare(b.vintage); };
  const compare = {
    name: byName,
    price: function (a, b) { return (a.price == null) - (b.price == null) || a.price - b.price || byName(a, b); },
    bin: function (a, b) { return !a.bin - !b.bin || a.bin.localeCompare(b.bin, undefined, { numeric: true }) || byName(a, b); }
  }[order] || byName;

  sections.forEach(function (s, i) {
    let end = i + 1;
    while (end < sections.length && sections[end].level > s.level) end++;
    rows.push({ s: s, end: end, hidden: s.hidden });
    by[s.id] = { row: rows[i], wines: [] };
  });
  rows.forEach(function (r, i) { if (r.hidden) for (let j = i + 1; j < r.end; j++) rows[j].hidden = true; });

  wines.filter(function (w) { return w.status === WL_STATUS_ON; }).forEach(function (w) {
    if (!w.name) left.noName.push(w.item);
    else if (!by[w.section]) left.noSection.push(w.item);
    else if (by[w.section].row.hidden) left.hidden.push(w.item);
    else by[w.section].wines.push(w);
  });

  let page = false;
  rows.forEach(function (r, i) {
    page = page || (r.s.newPage && !r.hidden);
    let any = false;
    for (let j = i; j < r.end && !any; j++) any = by[rows[j].s.id].wines.length > 0;
    if (!any) return;
    items.push({ h: r.s.level, t: r.s.title, s: r.s.subtext, page: page });
    page = false;
    by[r.s.id].wines.sort(compare).forEach(function (w) {
      const dated = !w.vintage || w.name.slice(-w.vintage.length) === w.vintage; // some names already end with it
      items.push({ n: dated ? w.name : w.name + ' ' + w.vintage, b: w.bin, p: w.price });
    });
  });
  return { items: items, left: left };
}

/* ================================================================ reading the reports */

/** The header row within the first rows of a file (R365 puts report lines above it). */
function wlHeader_(rows, need) {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const cells = rows[i].map(wlKey_);
    if (need.every(function (n) { return cells.indexOf(n) !== -1; })) return { row: i, cells: cells };
  }
  return null;
}
const WL_NEED = {
  inventory: ['item name', 'unit of measure', 'current $ cost', 'current qty', 'item category 1'],
  purchases: ['itemname', 'transactiondate', 'amounteach'],
  toast: ['name', 'base price', 'archived', 'modifier']
};
/** 'inventory' | 'purchases' | 'toast' | null */
function wlDetectReport_(rows) {
  return Object.keys(WL_NEED).filter(function (k) { return wlHeader_(rows, WL_NEED[k]); })[0] || null;
}
/** Rows below the header, with a reader by column name. */
function wlRows_(rows, kind) {
  const h = wlHeader_(rows, WL_NEED[kind]);
  return rows.slice(h.row + 1).map(function (r) {
    return function (name) { const i = h.cells.indexOf(name); return i === -1 ? '' : wlText_(r[i]); };
  });
}

/** Any of the three reports: { kind, rows: [...], warnings }. */
function parseWineReport_(rows) {
  const kind = wlDetectReport_(rows);
  if (!kind) {
    throw new Error('This file is not one of the three reports: R365 Variance Details, R365 Receiving by Purchased Item, ' +
      'or the Toast menu item export. Check that it was saved as CSV with every column.');
  }
  const out = { inventory: parseInventory_, purchases: parsePurchases_, toast: parseToast_ }[kind](wlRows_(rows, kind));
  out.kind = kind;
  if (out.rows.some(function (r) { return /\uFFFD/.test(r.item || r.name); })) {
    out.warnings.push('Some names have unreadable characters. Export the file again.');
  }
  return out;
}

function parseInventory_(cells) {
  const rows = [], seen = {}, warnings = [];
  cells.forEach(function (c) {
    const item = c('item name');
    if (!item || wlKey_(c('item category 1')) !== 'wine') return;
    if (seen[wlKey_(item)]) { warnings.push('"' + item + '" is in the file twice. The first row is used.'); return; }
    seen[wlKey_(item)] = true;
    rows.push({ item: item, uom: c('unit of measure'), cost: wlNumber_(c('current $ cost')), count: wlNumber_(c('current qty')) || 0,
      cat2: c('item category 2'), cat3: c('item category 3') });
  });
  if (!rows.length) throw new Error('This inventory report has no wine (Item Category 1 = Wine).');
  return { rows: rows, warnings: warnings };
}

/** The latest purchase of each wine in the file. Charges coded to wine ("Split Case Fee", unit Each) are left out. */
function parsePurchases_(cells) {
  const latest = {}, charges = {};
  const category = function (v) { return wlKey_(v) === 'none' ? '' : v; };
  cells.forEach(function (c) {
    const item = c('itemname'), cat1 = wlKey_(c('itemcategory1'));
    if (!item || (cat1 && cat1 !== 'wine')) return;
    const p = { item: item, vendor: c('vendorname'), date: wlDate_(c('transactiondate')), uom: c('purchaseunit'), cost: wlNumber_(c('amounteach')),
      cat2: category(c('itemcategory2')), cat3: category(c('itemcategory3')) };
    if (!p.date) return; // subtotal lines
    if (wlKey_(p.uom) === 'each' && !p.cat2) { charges[item] = true; return; }
    const was = latest[wlKey_(item)];
    if (!was || p.date >= was.date) latest[wlKey_(item)] = p;
  });
  const rows = Object.keys(latest).map(function (k) { return latest[k]; });
  if (!rows.length) throw new Error('This purchases report has no wine.');
  return { rows: rows, warnings: Object.keys(charges).map(function (i) { return '"' + i + '" is a charge, not a wine, and is left out.'; }) };
}

/** Every live button, glasses aside: { name, price, created }. Which ones are wines is known only against the list. */
function parseToast_(cells) {
  const rows = [];
  cells.forEach(function (c) {
    if (!c('name') || wlFlag_(c('archived')) || wlFlag_(c('modifier')) || /^GLS?\s/i.test(c('name'))) return;
    rows.push({ name: c('name'), price: wlNumber_(c('base price')), created: wlDate_(c('created date')) });
  });
  if (!rows.length) throw new Error('This Toast export has no live items.');
  return { rows: rows, warnings: [] };
}

/* ================================================================ applying a report */

/**
 * A report applied to the wines on file. Nothing passed in is changed.
 * @return {{ wines: [], updated: number, added: [items], unmatched: [items], missing: [items], otherUnit: [items], older: number, costs: [], warnings: [] }}
 *   unmatched  BTL buttons with no wine of that name
 *   missing    wines on the list that the file does not have
 *   otherUnit  wines bought in another unit than they are counted in (cost kept)
 *   older      purchases before the one on file (skipped)
 *   costs      costs this report brings that look wrong: ['item: why']
 */
function applyWineReport_(onFile, report) {
  const wines = onFile.map(function (w) { return Object.assign({}, w); });
  const by = {}, inFile = {}, issues = {};
  wines.forEach(function (w) { (by[wlItemKey_(w)] = by[wlItemKey_(w)] || []).push(w); issues[w.item] = wineCostIssue_(w); });
  const out = { wines: wines, updated: 0, added: [], unmatched: [], missing: [], otherUnit: [], older: 0, costs: [], warnings: report.warnings.slice() };
  if (report.kind === 'inventory') wines.forEach(function (w) { w.count = null; });
  if (report.kind === 'toast') { applyToast_(out, report.rows); return out; }

  report.rows.forEach(function (r) {
    const k = wlKey_(r.item);
    inFile[k] = true;
    if (!by[k]) {
      by[k] = [newWine_(r.item)];
      wines.push(by[k][0]);
      out.added.push(r.item);
    } else if (report.kind === 'purchases' && by[k][0].lastPurchase > r.date) {
      out.older++;
      return;
    } else {
      out.updated++;
    }
    const otherUnit = report.kind === 'purchases' && by[k][0].uom && wlKey_(by[k][0].uom) !== wlKey_(r.uom);
    if (otherUnit) out.otherUnit.push(r.item);
    by[k].forEach(function (w) {
      if (r.cat2) w.cat2 = r.cat2;
      if (r.cat3) w.cat3 = r.cat3;
      if (report.kind === 'inventory') {
        w.uom = r.uom; w.count = r.count;
        setCost_(w, r.cost);
        return;
      }
      w.vendor = r.vendor; w.lastPurchase = r.date;
      if (r.cost && !otherUnit) { setCost_(w, r.cost); w.uom = r.uom; }
    });
    const bad = by[k].filter(function (w) { const i = wineCostIssue_(w); return i && i !== issues[w.item]; })[0];
    if (bad) out.costs.push(r.item + ': ' + wineCostIssue_(bad));
  });
  if (report.kind === 'inventory') {
    out.missing = wines.filter(function (w) { return w.status === WL_STATUS_ON && !inFile[wlItemKey_(w)]; })
      .map(function (w) { return w.item; });
  }
  return out;
}

/** Live buttons by their name as compared. */
function toastByName_(buttons) {
  const by = {};
  buttons.forEach(function (b) { (by[wlKey_(b.name)] = by[wlKey_(b.name)] || []).push(b); });
  return by;
}
/** The buttons that carry a wine's price: the one it is linked to, else BTL + its item name, else the item name exactly. */
function toastButtonsOf_(w, by) {
  if (w.toastName) return by[wlKey_(w.toastName)] || [];
  return by['btl ' + wlItemKey_(w)] || by[wlItemKey_(w)] || [];
}

/** Toast prices, into `out` (its wines, counts and lists). */
function applyToast_(out, buttons) {
  const by = toastByName_(buttons), used = {};
  out.wines.forEach(function (w) {
    const use = toastButtonsOf_(w, by);
    w.toastPrice = null;
    if (!use.length) {
      if (w.status === WL_STATUS_ON) out.missing.push(w.item);
      return;
    }
    const pick = use.reduce(function (a, b) { return b.created >= a.created ? b : a; });
    w.toastPrice = pick.price;
    used[wlKey_(pick.name)] = true;
    out.updated++;
    if (use.some(function (b) { return b.price !== pick.price; })) {
      out.warnings.push('"' + w.item + '" has several live Toast buttons, at ' +
        use.map(function (b) { return '$' + b.price; }).join(' and ') + '. $' + pick.price + ' is used.');
    }
  });
  Object.keys(by).forEach(function (k) {
    if (/^btl /.test(k) && !used[k]) out.unmatched.push(by[k][0].name.replace(/^BTL\s+/i, ''));
  });
}

/* ================================================================ linking wines to Toast buttons */

/** Words that say little about which wine it is. */
const WL_COMMON_WORDS = /^(btl|de|la|le|les|du|des|et|and|the|grand|cru|1er|blanc|rouge|red|white)$/;
/** A suggestion this good, with no other close to it, can be picked in bulk. */
const WL_CLOSE_MATCH = 0.8;

/** What a name says: { words, year, size in liters }. `uom` settles the size where it has one. */
function wineNameParts_(name, uom) {
  let s = String(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const unit = String(uom || '').match(/\(([\d.]+)\s*(ML|L)\)/i);
  let size = unit ? Number(unit[1]) / (/ml/i.test(unit[2]) ? 1000 : 1) : 0.75;
  const said = s.match(/\b(1\.5|3|6)\s*l\b/) || s.match(/\b(1\.5)\b/);
  if (said) size = Number(said[1]);
  else if (/\b375\s*(ml)?\b/.test(s)) size = 0.375;
  else if (/\bmagnum\b/.test(s)) size = 1.5;
  s = s.replace(/\b(1\.5|3|6)\s*l\b|\b1\.5\b|\b375\s*(ml)?\b|\bmagnum\b/g, ' ');
  let year = (s.match(/\b(19|20)\d\d\b/) || [''])[0];
  const short = s.match(/\s(\d\d)\s*$/); // "La Crau 16"
  if (!year && short) { year = (Number(short[1]) > 50 ? '19' : '20') + short[1]; s = s.slice(0, short.index); }
  const words = {}; // without the year, and the five-digit codes some buttons end with
  s.replace(/\b(19|20)\d\d\b|\b\d{5}\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').split(' ').forEach(function (t) {
    if (t.length > 1 && !WL_COMMON_WORDS.test(t)) words[t] = true;
  });
  return { words: Object.keys(words), year: year, size: size };
}

/**
 * The likely buttons of every wine that has none: { item: [{ name, price, close }] },
 * best first, at most three. Names are compared by the words they share, rare
 * words counting most. A button of another bottle size or vintage is never
 * suggested, nor one that already belongs to a wine. `close` marks a clear
 * best match; when two wines want the same button, only the better one has it.
 */
function suggestToastButtons_(wines, buttons) {
  const by = toastByName_(buttons), taken = {}, open = [];
  wines.forEach(function (w) {
    const mine = toastButtonsOf_(w, by);
    if (mine.length) taken[wlKey_(mine[0].name)] = true; else open.push(w);
  });
  const free = Object.keys(by).filter(function (k) { return !taken[k] && !/\d\s*oz\b/.test(k); }).map(function (k) {
    return Object.assign(wineNameParts_(by[k][0].name), { button: by[k].reduce(function (a, b) { return b.created >= a.created ? b : a; }) });
  });
  const withWord = {};
  free.forEach(function (f, i) { f.words.forEach(function (t) { (withWord[t] = withWord[t] || []).push(i); }); });
  const weight = function (t) { return 1 / Math.sqrt((withWord[t] || [0]).length); };
  const total = function (words) { return words.reduce(function (n, t) { return n + weight(t); }, 0); };
  free.forEach(function (f) { f.total = total(f.words); });

  const out = {}, best = {};
  open.forEach(function (w) {
    const p = wineNameParts_(w.r365 || w.item, w.uom);
    if (!p.year && /^\d{4}$/.test(w.vintage)) p.year = w.vintage;
    const mine = total(p.words), shared = {};
    p.words.forEach(function (t) { (withWord[t] || []).forEach(function (i) { shared[i] = (shared[i] || 0) + weight(t); }); });
    const list = Object.keys(shared).map(function (i) { return { f: free[i], score: 2 * shared[i] / (mine + free[i].total) }; })
      .filter(function (c) { return c.score >= 0.4 && c.f.size === p.size && !(p.year && c.f.year && p.year !== c.f.year); })
      .sort(function (a, b) { return b.score - a.score || String(b.f.year).localeCompare(a.f.year); }).slice(0, 3);
    if (!list.length) return;
    const clear = list[0].score >= WL_CLOSE_MATCH && list[0].f.button.price > 0 && !(list[1] && list[0].score - list[1].score < 0.05);
    out[w.item] = list.map(function (c, i) { return { name: c.f.button.name, price: c.f.button.price, close: !i && clear }; });
    const k = list[0].f.button.name;
    if (!clear) return;
    if (best[k] && best[k].score >= list[0].score) { out[w.item][0].close = false; return; }
    if (best[k]) out[best[k].item][0].close = false;
    best[k] = { item: w.item, score: list[0].score };
  });
  return out;
}

/* ================================================================ the old workbook */

/**
 * The List and Sections sheets of the print_wine_list workbook, as wines and
 * sections. There, a wine points to its section by a code that contains the
 * row ("003-Champagne") and goes stale when sections move, so the title is
 * tried before the number, as its Sync Section Codes did. A wine with any
 * text in Notes was left off the printed list; "NEW" marked a new one. An item
 * listed twice is two vintages, unless one of the rows was never filled in.
 */
function readOldWorkbook_(listValues, sectionValues, newId) {
  const byCode = {}, byTitle = {}, byNumber = {}, warnings = [], sections = [];
  sectionValues.slice(1).forEach(function (r, i) {
    const code = wlText_(r[0]), title = wlText_(r[2]);
    if (!title) return;
    const label = wlKey_(r[1]).replace(/^\d+\s*-\s*(?=\D)/, ''); // "3-REGION" is Region
    const level = Number(Object.keys(SECTION_LEVELS).filter(function (n) { return n === label || wlKey_(SECTION_LEVELS[n]) === label; })[0]);
    if (!level) { warnings.push('Sections row ' + (i + 2) + ', "' + title + '", has no heading level and was left out.'); return; }
    const s = { id: newId(), level: level, title: title, subtext: wlText_(r[3]), newPage: wlFlag_(r[4]), hidden: wlFlag_(r[5]) };
    sections.push(s);
    if (code) byCode[wlKey_(code)] = s.id;
    if (parseInt(code, 10)) byNumber[parseInt(code, 10)] = s.id;
    (byTitle[wlKey_(title)] = byTitle[wlKey_(title)] || []).push(s.id);
  });

  const head = (listValues[0] || []).map(wlText_);
  if (head.indexOf('Item') === -1) { // someone typed after it in the heading
    const i = head.findIndex(function (h) { return /^item\b/i.test(h); });
    if (i !== -1) { warnings.push('The heading "' + head[i] + '" is read as Item.'); head[i] = 'Item'; }
  }
  if (head.indexOf('Section') === -1 || (head.indexOf('Item') === -1 && head.indexOf('Name') === -1)) {
    throw new Error('The List sheet needs Item, Name and Section columns.');
  }
  const wines = [], seen = {}, lost = [], twice = [], vintages = [];
  let otherPrices = 0;
  listValues.slice(1).forEach(function (r) {
    const v = function (name) { const i = head.indexOf(name); return i === -1 || /^#(N\/A|REF!|VALUE!|NAME\?|DIV\/0!|ERROR!)$/.test(r[i]) ? '' : r[i]; };
    const item = wlText_(v('Item')) || wlText_(v('Name'));
    if (!item) return;
    const first = seen[wlKey_(item)];
    if (first && !wlText_(v('Name')) && !wlText_(v('Section'))) { twice.push(item); return; }
    const w = first ? anotherVintage_(first, wines) : newWine_(item);
    if (first) vintages.push(item); else seen[wlKey_(item)] = w;
    w.section = '';
    w.name = wlText_(v('Name')); w.vintage = wlText_(v('Vintage')); w.bin = wlText_(v('Bin'));
    w.price = wlNumber_(v('MenuPrice')) || null; w.par = wlNumber_(v('Par')) || null; w.storage = wlText_(v('StorageLocation'));
    w.uom = wlText_(v('UofM')); w.cost = wlNumber_(v('Cost')) || null; w.count = wlNumber_(v('Count')); w.vendor = wlText_(v('Vendor'));
    w.lastPurchase = wlDate_(v('LastPurchase')); w.toastPrice = wlNumber_(v('ToastPrice')) || null;
    w.cat2 = wlText_(v('Category2')); w.cat3 = wlText_(v('Category3'));
    const note = wlText_(v('Notes'));
    if (/^new$/i.test(note) || (!note && !w.name)) w.status = WL_STATUS_NEW;
    else { w.status = note ? WL_STATUS_OFF : WL_STATUS_ON; w.notes = note; }
    const raw = wlText_(v('Section'));
    if (raw) {
      const dash = raw.indexOf('-');
      const titled = byTitle[wlKey_(dash === -1 ? raw : raw.slice(dash + 1))] || [];
      w.section = byCode[wlKey_(raw)] || (titled.length === 1 ? titled[0] : '') || (dash === -1 ? byNumber[parseInt(raw, 10)] : '') || '';
      if (!w.section) lost.push(item + ' (' + raw + ')');
    }
    if (wlNumber_(v('NewPrice'))) otherPrices++;
    wines.push(w);
  });
  if (!wines.length) throw new Error('The List sheet has no wines.');
  if (lost.length) warnings.push('Wines whose section is not in the Sections sheet, copied with no section (' + lost.length + '): ' + lost.slice(0, 5).join('; ') + (lost.length > 5 ? ' …' : ''));
  if (vintages.length) warnings.push('Extra rows for an R365 item that is already in the List, copied as separate vintages (' + vintages.length + '): ' + vintages.slice(0, 5).join('; ') + (vintages.length > 5 ? ' …' : ''));
  if (twice.length) warnings.push('Repeated items with no name and no section, left out (' + twice.length + '): ' + twice.slice(0, 5).join('; ') + (twice.length > 5 ? ' …' : ''));
  if (otherPrices) warnings.push('NewPrice is not copied (' + otherPrices + ' filled in). Menu prices come from MenuPrice.');
  return { wines: wines, sections: sections, warnings: warnings };
}
