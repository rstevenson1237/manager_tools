/*******************************************************************************
 * WineRules.gs — what a wine and a section are, how the three reports are
 * read, and what each one changes. Plain JavaScript (no Apps Script services)
 * so tests/ runs it in Node. Code.gs and Import.gs read and write the sheets.
 *
 * ONE ROW PER WINE
 *   A wine is one inventory item, known by its R365 item name. Its fields come
 *   from two places that never overwrite each other:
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
 *               the live button named "BTL " + the item name or, without one,
 *               the button named exactly as the item. "GL " buttons are glasses.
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
  { field: 'cat2',         header: 'Category 2',    type: 'text' },
  { field: 'cat3',         header: 'Category 3',    type: 'text' },
  { field: 'editedBy',     header: 'Edited By',     type: 'text' },
  { field: 'editedAt',     header: 'Edited At',     type: 'text' }
];

/** Heading levels, as in the printed list's outline. */
const SECTION_LEVELS = { 1: 'Style', 2: 'Country', 3: 'Region', 4: 'Appellation' };
const SECTION_COLUMNS = [
  { field: 'id',      header: 'Section ID', type: 'text' },
  { field: 'level',   header: 'Level',      type: 'number' },
  { field: 'title',   header: 'Title',      type: 'text' },
  { field: 'subtext', header: 'Subtext',    type: 'text' },
  { field: 'newPage', header: 'New Page',   type: 'flag' },
  { field: 'hidden',  header: 'Hidden',     type: 'flag' }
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
  if (out.rows.some(function (r) { return /\uFFFD/.test(r.item); })) {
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

/** Every live button: { item, price, created, btl }. Which ones are wines is known only against the list. */
function parseToast_(cells) {
  const rows = [];
  cells.forEach(function (c) {
    if (!c('name') || wlFlag_(c('archived')) || wlFlag_(c('modifier'))) return;
    const m = c('name').match(/^BTL\s+(.+)$/i);
    rows.push({ item: m ? m[1] : c('name'), btl: !!m, price: wlNumber_(c('base price')), created: wlDate_(c('created date')) });
  });
  if (!rows.length) throw new Error('This Toast export has no live items.');
  return { rows: rows, warnings: [] };
}

/* ================================================================ applying a report */

/**
 * A report applied to the wines on file. Nothing passed in is changed.
 * @return {{ wines: [], updated: number, added: [items], unmatched: [items], missing: [items], otherUnit: [items], older: number, warnings: [] }}
 *   unmatched  BTL buttons with no wine of that name
 *   missing    wines on the list that the file does not have
 *   otherUnit  wines bought in another unit than they are counted in (cost kept)
 *   older      purchases before the one on file (skipped)
 */
function applyWineReport_(onFile, report) {
  const wines = onFile.map(function (w) { return Object.assign({}, w); });
  const by = {}, inFile = {};
  wines.forEach(function (w) { by[wlKey_(w.item)] = w; });
  const out = { wines: wines, updated: 0, added: [], unmatched: [], missing: [], otherUnit: [], older: 0, warnings: report.warnings.slice() };
  if (report.kind === 'inventory') wines.forEach(function (w) { w.count = null; });
  if (report.kind === 'toast') { applyToast_(out, by, report.rows); return out; }

  report.rows.forEach(function (r) {
    let w = by[wlKey_(r.item)];
    inFile[wlKey_(r.item)] = true;
    if (!w) {
      w = by[wlKey_(r.item)] = newWine_(r.item);
      wines.push(w);
      out.added.push(r.item);
    } else if (report.kind === 'purchases' && w.lastPurchase > r.date) {
      out.older++;
      return;
    } else {
      out.updated++;
    }
    if (r.cat2) w.cat2 = r.cat2;
    if (r.cat3) w.cat3 = r.cat3;
    if (report.kind === 'inventory') {
      w.uom = r.uom; w.count = r.count;
      if (r.cost != null) w.cost = r.cost;
      return;
    }
    w.vendor = r.vendor; w.lastPurchase = r.date;
    if (!w.uom || wlKey_(w.uom) === wlKey_(r.uom)) {
      if (r.cost) { w.cost = r.cost; w.uom = r.uom; }
    } else {
      out.otherUnit.push(w.item);
    }
  });
  if (report.kind === 'inventory') {
    out.missing = wines.filter(function (w) { return w.status === WL_STATUS_ON && !inFile[wlKey_(w.item)]; })
      .map(function (w) { return w.item; });
  }
  return out;
}

/** Toast prices, into `out`. `by` is every wine by its key. */
function applyToast_(out, by, buttons) {
  const found = {};
  buttons.forEach(function (b) {
    const k = wlKey_(b.item);
    if (by[k]) (found[k] = found[k] || []).push(b);
    else if (b.btl) out.unmatched.push(b.item);
  });
  out.wines.forEach(function (w) {
    const all = found[wlKey_(w.item)] || [], btl = all.filter(function (b) { return b.btl; });
    const use = btl.length ? btl : all;
    w.toastPrice = null;
    if (!use.length) {
      if (w.status === WL_STATUS_ON) out.missing.push(w.item);
      return;
    }
    const pick = use.reduce(function (a, b) { return b.created >= a.created ? b : a; });
    w.toastPrice = pick.price;
    out.updated++;
    if (use.some(function (b) { return b.price !== pick.price; })) {
      out.warnings.push('"' + w.item + '" has several live Toast buttons, at ' +
        use.map(function (b) { return '$' + b.price; }).join(' and ') + '. $' + pick.price + ' is used.');
    }
  });
}

/* ================================================================ the old workbook */

/**
 * The List and Sections sheets of the print_wine_list workbook, as wines and
 * sections. There, a wine points to its section by a code that contains the
 * row ("003-Champagne") and goes stale when sections move, so the title is
 * tried before the number, as its Sync Section Codes did. A wine with any
 * text in Notes was left off the printed list; "NEW" marked a new one.
 */
function readOldWorkbook_(listValues, sectionValues, newId) {
  const byCode = {}, byTitle = {}, byNumber = {}, warnings = [], sections = [];
  sectionValues.slice(1).forEach(function (r, i) {
    const code = wlText_(r[0]), title = wlText_(r[2]);
    if (!title) return;
    const label = wlKey_(r[1]);
    const level = Number(Object.keys(SECTION_LEVELS).filter(function (n) { return n === label || wlKey_(SECTION_LEVELS[n]) === label; })[0]);
    if (!level) { warnings.push('Sections row ' + (i + 2) + ', "' + title + '", has no heading level and was left out.'); return; }
    const s = { id: newId(), level: level, title: title, subtext: wlText_(r[3]), newPage: wlFlag_(r[4]), hidden: wlFlag_(r[5]) };
    sections.push(s);
    if (code) byCode[wlKey_(code)] = s.id;
    if (parseInt(code, 10)) byNumber[parseInt(code, 10)] = s.id;
    (byTitle[wlKey_(title)] = byTitle[wlKey_(title)] || []).push(s.id);
  });

  const head = (listValues[0] || []).map(wlText_);
  if (head.indexOf('Section') === -1 || (head.indexOf('Item') === -1 && head.indexOf('Name') === -1)) {
    throw new Error('The List sheet needs Item, Name and Section columns.');
  }
  const wines = [], seen = {}, lost = [], twice = [];
  let otherPrices = 0;
  listValues.slice(1).forEach(function (r) {
    const v = function (name) { const i = head.indexOf(name); return i === -1 || /^#(N\/A|REF!|VALUE!|NAME\?|DIV\/0!|ERROR!)$/.test(r[i]) ? '' : r[i]; };
    const item = wlText_(v('Item')) || wlText_(v('Name'));
    if (!item) return;
    if (seen[wlKey_(item)]) { twice.push(item); return; }
    seen[wlKey_(item)] = true;
    const w = newWine_(item);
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
  if (twice.length) warnings.push('Items that are in the List twice, where the first row is used (' + twice.length + '): ' + twice.slice(0, 5).join('; ') + (twice.length > 5 ? ' …' : ''));
  if (otherPrices) warnings.push('NewPrice is not copied (' + otherPrices + ' filled in). Menu prices come from MenuPrice.');
  return { wines: wines, sections: sections, warnings: warnings };
}
