/*******************************************************************************
 * MenuAudit.gs — the beverage menu audit: R365 inventory, Toast and the R365
 * recipes that connect them, priced by the property's liquor cost guidelines.
 * Plain JavaScript (no Apps Script services) so tests/ runs it in Node.
 * MenuAuditApi.gs reads and writes the sheets and calls these functions.
 *
 * ONE DATA SET PER PROPERTY, IN FIVE PARTS
 *   inventory   R365 Variance Details (or any R365 export with Item Name, Unit
 *               of Measure, a cost and a quantity): what is stocked
 *   toast       Toast Menu Item Export: what can be rung in. Toast never
 *               deletes an item, so the export is the whole history: archived
 *               items and modifiers are dropped as the file is read
 *   menu        R365 Menu Items: which Toast item deducts which recipe
 *   guidelines  pour size, cost percentages, set prices and the lists, from
 *               the property's Liquor Cost Guidelines workbook, then edited here
 *   requests    new products asked for, followed until they are sold
 *   Any part can be replaced at any time; the new version is compared with
 *   the one on file and the differences are recorded as change call-outs.
 *
 * HOW THE PARTS CONNECT
 *   Toast "TEQ Cimarron Blanco 1oz" → R365 menu item "Maximon - TEQ Cimarron
 *   Blanco 1oz" → recipe "MI TEQ Cimarron Blanco 1oz" → inventory item
 *   "TEQ Cimarron Blanco". A Toast name with no size is the standard pour.
 *   Names are compared without accents, punctuation, case, the category
 *   prefix (TEQ, MEZCAL, BTL, GL …) and the size. A close name (same words
 *   apart from a vintage, a bottle size or 'by', 'de') is only suggested; it
 *   counts once it is confirmed.
 ******************************************************************************/

/** Category prefixes dropped before names are compared. */
const MA_PREFIXES = ['teq', 'tequila', 'mezcal', 'cord', 'bour', 'bourbon', 'rum', 'gin', 'rye', 'vodka', 'scotch', 'whiskey',
  'whisky', 'sotol', 'amaro', 'brandy', 'aperitif', 'sherry', 'btl', 'gl', 'gls', 'draft', 'beer', 'cognac', 'absinthe',
  'raicilla', 'mi', 'bacanora', 'madeira', 'port', 'vermouth', 'can'];
/** First words that mark a Toast item as a beverage even when nothing links it. */
const MA_BEV_WORDS = MA_PREFIXES.concat(['na', 'spark', 'sparkling', 'red', 'white', 'rose', 'champagne', 'chard', 'cab', 'pinot']);
/** Words that do not tell two products apart. Words like blanco, reposado or extra always do. */
const MA_NOISE = ['the', 'by', 'de', 'del', 'la', 'ml', 'yr', 'year', 'lot', 'batch', 'mezcal', 'tequila', 'no', 'and'];
/** Item Category 1 values audited, and Category 2 values left out. */
const MA_KINDS = { Liquor: 'liquor', Wine: 'wine', Beer: 'beer' };
const MA_SKIP_CAT2 = ['Bar Consumables'];
/** Report groups in this order; others follow alphabetically. */
const MA_GROUP_ORDER = ['Tequila', 'Mezcal', 'Sotol', 'Rum', 'Bourbon', 'Rye', 'Whiskey', 'Scotch', 'Gin', 'Vodka', 'Cordial',
  'Amaro', 'Aperitif', 'Brandy', 'Cognac', 'Sherry', 'NA Bev', 'Absinthe', 'Liquor', 'Wine', 'Beer', 'Not in inventory'];
const MA_PARTS = ['inventory', 'toast', 'menu', 'guidelines'];
const MA_PART_LABELS = { inventory: 'Inventory', toast: 'Toast items', menu: 'R365 menu items', guidelines: 'Guidelines', requests: 'Requests' };
const MA_REQUEST_STATUSES = ['Requested', 'Ordered', 'Declined', 'Done'];

/** Guideline settings, with the Maximon workbook's values as defaults. Wine and beer have no workbook values yet. */
const MA_DEFAULT_SETTINGS = {
  pour: 2,              // standard pour, oz (1.5 at some properties)
  cogs: 0.17,           // cost percentage
  rail: 12,             // lowest price of a standard pour
  hvCost: 25,           // cost per oz above which an item is high value
  hvPct: 0.25,          // high value cost percentage
  hvRound: 100,         // high value price per oz rounds up to this
  allocPct: 0.15,       // allocated items' cost percentage
  wineBtlPct: 0.30, wineGlPct: 0.25, wineGlOz: 5,
  beerPct: 0.25, draftPct: 0.22, draftOz: 16,
  tolerance: 1,         // a price this far from the guideline is flagged
  costChangePct: 0.10,  // a cost change this large is called out
  setPriceMaxPct: 0.20, // a set price above this pour cost is called out
  r365Prefix: ''        // R365 menu item names start '<prefix> - '; read from the R365 upload
};
/** Oz per bottle for R365 units (the workbook's table). Other units are read from their size, e.g. (1.75 L), (15.5 GAL). */
const MA_DEFAULT_UNITS = { '500ml': 16.9, 'BTL (1 L)': 33.8, 'BTL (200 ML)': 6.8, 'BTL (350 ML)': 11.8, 'BTL (700 ML)': 23.7,
  'BTL (720 ML)': 24.3, 'BTL (750 ML)': 25.4, 'Cont (750 ML)': 25.4, 'BTL (900 ML)': 30.4 };
/** Lists kept with the guidelines. Values: set = price per oz; upcharge and cocktail = price; unit = oz. */
const MA_LISTS = ['set', 'allocated', 'ignore', 'd86', 'dnu', 'offer1', 'offer3', 'unit', 'upcharge', 'cocktail'];
const MA_LIST_LABELS = { set: 'Set prices (per oz)', allocated: 'Allocated', ignore: 'Ignore (not on the menu)', d86: '86 list',
  dnu: 'Do not use', offer1: '1 oz offered', offer3: '3 oz offered', unit: 'Unit sizes (oz)', upcharge: 'Upcharges', cocktail: 'Classic cocktails' };

/* ================================================================ text */

function maNorm_(s) {
  let t = String(s == null ? '' : s);
  if (t.normalize) t = t.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  return t.toLowerCase().replace(/&/g, ' and ').replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
/** The comparable name: normalized, without leading category prefixes. */
function maKey_(name) {
  const t = maNorm_(name).split(' ').filter(Boolean);
  while (t.length > 1 && MA_PREFIXES.indexOf(t[0]) !== -1) t.shift();
  return t.join(' ');
}
/** 'TEQ X 1oz' → { base: 'TEQ X', size: 1 }; 'X SINGLE' → size 'SINGLE'; no size → null. */
function maSplitSize_(name) {
  const s = String(name || '').trim();
  let m = s.match(/\s+(\d+(?:\.\d+)?)\s*oz$/i);
  if (m) return { base: s.slice(0, m.index).trim(), size: Number(m[1]) };
  m = s.match(/\s+(single|double)$/i);
  if (m) return { base: s.slice(0, m.index).trim(), size: m[1].toUpperCase() };
  return { base: s, size: null };
}
/** A name's words once noise, vintages (19xx, 20xx) and bottle sizes (375, 750 …) are dropped, sorted. */
function maLooseSig_(key) {
  const out = {};
  key.split(' ').forEach(function (w) {
    if (w && MA_NOISE.indexOf(w) === -1 && !/^(19|20)\d\d$/.test(w) && !/^(100|200|375|500|700|750)$/.test(w)) out[w] = true;
  });
  const sig = Object.keys(out).sort();
  return sig.length >= 2 ? sig.join(' ') : '';
}
/** Two names are close when their loose signatures are the same. */
function maLoose_(a, b) { const A = maLooseSig_(a); return !!A && A === maLooseSig_(b); }
function maMoney_(v) {
  if (typeof v === 'number') return v;
  const s = String(v == null ? '' : v).replace(/[$,\s]/g, '');
  if (!s) return 0;
  const neg = /^\(.*\)$/.test(s);
  const n = Number(s.replace(/[()]/g, ''));
  return isFinite(n) ? (neg ? -n : n) : 0;
}
function maRound2_(n) { return Math.round(n * 100) / 100; }
function maFirstWord_(name) { return maNorm_(name).split(' ')[0] || ''; }
/** 'MEZCAL Del Maguey Vida' → 'Del Maguey Vida' (POS names drop the prefix). */
function maDropPrefix_(name) { return String(name).replace(/^\S+\s*/, ''); }

/* ================================================================ reading the files */

function maHeaderIndex_(rows, need) {
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const cells = rows[i].map(function (c) { return String(c || '').replace(/^﻿/, '').trim().toLowerCase(); });
    if (need.every(function (n) { return cells.indexOf(n) !== -1; })) return { row: i, cells: cells };
  }
  return null;
}
function maCol_(head, names) {
  for (let i = 0; i < names.length; i++) { const j = head.cells.indexOf(names[i]); if (j !== -1) return j; }
  return -1;
}

/** Which part a CSV is: 'inventory' | 'toast' | 'menu' | null. */
function maDetectPart_(rows) {
  if (maHeaderIndex_(rows, ['item id', 'name', 'base price', 'archived'])) return 'toast';
  if (maHeaderIndex_(rows, ['name', 'is recipe assigned', 'recipe'])) return 'menu';
  if (maHeaderIndex_(rows, ['item name'])) {
    const h = maHeaderIndex_(rows, ['item name']);
    if (maCol_(h, ['unit of measure', 'uofm', 'u of m', 'uom']) !== -1) return 'inventory';
  }
  return null;
}

/** Inventory items: { items: [{ name, uom, cost, qty, cat1, cat2, cat3, used, theo }], warnings }. */
function maParseInventory_(rows) {
  const h = maHeaderIndex_(rows, ['item name']);
  if (!h) throw new Error('This is not an R365 inventory export: no Item Name column.');
  const c = {
    name: maCol_(h, ['item name']), uom: maCol_(h, ['unit of measure', 'uofm', 'u of m', 'uom']),
    cost: maCol_(h, ['current $ cost', 'current cost', 'unit cost', 'cost']), qty: maCol_(h, ['current qty', 'qty', 'quantity']),
    used: maCol_(h, ['actual']), theo: maCol_(h, ['theoretical']),
    c1: maCol_(h, ['item category 1', 'category 1']), c2: maCol_(h, ['item category 2', 'category 2']), c3: maCol_(h, ['item category 3', 'category 3'])
  };
  if (c.cost === -1) throw new Error('The inventory export has no cost column (Current $ Cost).');
  const cell = function (r, i) { return i === -1 ? '' : String(r[i] == null ? '' : r[i]).trim(); };
  const items = [], seen = {}, warnings = [];
  rows.slice(h.row + 1).forEach(function (r) {
    const name = cell(r, c.name);
    if (!name) return;
    const k = name.toLowerCase();
    if (seen[k]) { warnings.push('"' + name + '" appears twice; the first row is used.'); return; }
    seen[k] = true;
    items.push({ name: name, uom: cell(r, c.uom), cost: maMoney_(cell(r, c.cost)), qty: maMoney_(cell(r, c.qty)),
      cat1: cell(r, c.c1), cat2: cell(r, c.c2), cat3: cell(r, c.c3),
      used: c.used === -1 ? null : maMoney_(cell(r, c.used)), theo: c.theo === -1 ? null : maMoney_(cell(r, c.theo)) });
  });
  if (!items.length) throw new Error('The inventory export has no items.');
  return { items: items, warnings: warnings };
}

/** Live Toast items only: { items: [{ id, name, price, created }], archived, modifiers, total }. */
function maParseToast_(rows) {
  const h = maHeaderIndex_(rows, ['item id', 'name', 'base price', 'archived']);
  if (!h) throw new Error('This is not a Toast menu item export: it needs Item ID, Name, Base Price and Archived.');
  const c = { id: maCol_(h, ['item id']), guid: maCol_(h, ['guid']), name: maCol_(h, ['name']), price: maCol_(h, ['base price']),
    created: maCol_(h, ['created date']), archived: maCol_(h, ['archived']), modifier: maCol_(h, ['modifier']) };
  const cell = function (r, i) { return i === -1 ? '' : String(r[i] == null ? '' : r[i]).trim(); };
  const yes = function (v) { return /^(yes|true|y)$/i.test(v); };
  const out = { items: [], archived: 0, modifiers: 0, total: 0, warnings: [] };
  rows.slice(h.row + 1).forEach(function (r) {
    const name = cell(r, c.name);
    if (!name) return;
    out.total++;
    if (yes(cell(r, c.archived))) { out.archived++; return; }
    if (yes(cell(r, c.modifier))) { out.modifiers++; return; }
    out.items.push({ id: cell(r, c.id) || cell(r, c.guid) || name, name: name, price: maMoney_(cell(r, c.price)), created: maToastDate_(cell(r, c.created)) });
  });
  if (out.items.some(function (i) { return /�/.test(i.name); })) {
    out.warnings.push('Some names have unreadable characters (�): the file was read with the wrong encoding.');
  }
  if (!out.items.length) throw new Error('The Toast export has no live items.');
  return out;
}
function maToastDate_(s) {
  const m = String(s || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return String(s || '').slice(0, 10);
  return m[3] + '-' + ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2);
}

/** R365 menu items: { prefix, items: [{ name, recipe, cat1, cat2, cat3 }] }; names without the property prefix. */
function maParseMenu_(rows, prefixHint) {
  const h = maHeaderIndex_(rows, ['name', 'is recipe assigned', 'recipe']);
  if (!h) throw new Error('This is not an R365 menu items export: it needs Name, Is Recipe Assigned and Recipe.');
  const c = { name: maCol_(h, ['name']), assigned: maCol_(h, ['is recipe assigned']), recipe: maCol_(h, ['recipe']),
    c1: maCol_(h, ['category 1']), c2: maCol_(h, ['category 2']), c3: maCol_(h, ['category 3']) };
  const cell = function (r, i) { return i === -1 ? '' : String(r[i] == null ? '' : r[i]).trim(); };
  const raw = rows.slice(h.row + 1).filter(function (r) { return cell(r, c.name); });
  const counts = {};
  raw.forEach(function (r) { const m = cell(r, c.name).match(/^(.+?) - /); if (m) counts[m[1]] = (counts[m[1]] || 0) + 1; });
  let prefix = String(prefixHint || '').trim();
  if (!prefix) prefix = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0] || '';
  const items = [], seen = {}, warnings = [];
  let other = 0;
  raw.forEach(function (r) {
    let name = cell(r, c.name);
    if (prefix && name.indexOf(prefix + ' - ') === 0) name = name.slice(prefix.length + 3);
    else if (prefix) { other++; return; }
    const k = name.toLowerCase();
    if (seen[k]) return;
    seen[k] = true;
    const assigned = /^(yes|true|y)$/i.test(cell(r, c.assigned));
    items.push({ name: name, recipe: assigned ? cell(r, c.recipe) : '', cat1: cell(r, c.c1), cat2: cell(r, c.c2), cat3: cell(r, c.c3) });
  });
  if (other) warnings.push(other + ' rows belong to another location (not "' + prefix + ' - …") and were left out.');
  if (!items.length) throw new Error('The R365 menu items export has no items for "' + prefix + '".');
  return { prefix: prefix, items: items, warnings: warnings };
}

/* ================================================================ guidelines */

function maDefaultGuidelines_() {
  const lists = {};
  MA_LISTS.forEach(function (l) { lists[l] = {}; });
  Object.keys(MA_DEFAULT_UNITS).forEach(function (u) { lists.unit[u] = MA_DEFAULT_UNITS[u]; });
  return { settings: JSON.parse(JSON.stringify(MA_DEFAULT_SETTINGS)), lists: lists };
}

/**
 * The Liquor Cost Guidelines workbook, from its sheets' values:
 * { Guidelines: [][], Deletes: [][], Audit: [][] }. The Guidelines tab is a
 * column of labels with values beside them, in blocks: the settings, the
 * allocated list, "Cost Percentage - Set Price" (name, price per oz),
 * upcharges, "Classic Cocktails", "Unit Sizes - OZ", "Ignore List".
 */
function maParseGuidelinesWorkbook_(sheets) {
  const g = maDefaultGuidelines_();
  const rows = (sheets.Guidelines || []).map(function (r) { return [String(r[0] == null ? '' : r[0]).trim(), r[1]]; });
  if (!rows.length) throw new Error('The workbook has no Guidelines tab.');
  const num = function (v) { const n = typeof v === 'number' ? v : Number(String(v).replace(/[$,%\s]/g, '')); return isFinite(n) ? n : null; };
  const s = g.settings;
  let block = '', property = '';
  const warnings = [];
  rows.forEach(function (r) {
    const label = r[0], v = r[1], low = label.toLowerCase();
    if (!label) return;
    if (low === 'property') { property = String(v || '').trim(); return; }
    if (low === 'pour size') { if (num(v)) s.pour = num(v); return; }
    if (low === 'cost percentage') { if (num(v)) s.cogs = num(v); return; }
    if (/^rail/.test(low)) { if (num(v)) s.rail = num(v); return; }
    if (/^cost percentage - high value/.test(low)) {
      if (num(v)) s.hvPct = num(v);
      const m = label.match(/\$\s*(\d+(?:\.\d+)?)/); if (m) s.hvCost = Number(m[1]);
      return;
    }
    if (/^cost percentage - allocated/.test(low)) { if (num(v)) s.allocPct = num(v); block = 'allocated'; return; }
    if (/^cost percentage - set price/.test(low)) { block = 'set'; return; }
    if (low === 'classic cocktails') { block = 'cocktail'; return; }
    if (/^unit sizes/.test(low)) { block = 'unit'; g.lists.unit = {}; return; }
    if (low === 'ignore list') { block = 'ignore'; return; }
    if (block === 'allocated') { g.lists.allocated[label] = true; return; }
    if (block === 'set') {
      if (num(v) == null) { warnings.push('Set price for "' + label + '" is not a number; skipped.'); return; }
      if (/upcharge/i.test(label)) { g.lists.upcharge[label] = num(v); return; }
      g.lists.set[label] = num(v); return;
    }
    if (block === 'cocktail' && num(v) != null) { g.lists.cocktail[label] = num(v); return; }
    if (block === 'unit' && num(v)) { g.lists.unit[label] = num(v); return; }
    if (block === 'ignore') { g.lists.ignore[label] = true; return; }
  });
  (sheets.Deletes || []).slice(1).forEach(function (r) {
    const a = String(r[0] == null ? '' : r[0]).trim(), e = String(r[4] == null ? '' : r[4]).trim();
    if (a) g.lists.d86[a] = true;
    if (e) g.lists.dnu[e] = true;
  });
  // Audit tab: A = 1oz tick box, B = 3oz tick box, F = item.
  (sheets.Audit || []).slice(1).forEach(function (r) {
    const item = String(r[5] == null ? '' : r[5]).trim();
    if (!item) return;
    if (r[0] === true || /^true$/i.test(String(r[0]))) g.lists.offer1[item] = true;
    if (r[1] === true || /^true$/i.test(String(r[1]))) g.lists.offer3[item] = true;
  });
  if (property) s.r365Prefix = property;
  return { guidelines: g, property: property, warnings: warnings };
}

/** Sheet rows ⇄ guidelines. Row: [property, kind, name, value]; kind 'setting' or a list name. */
function maGuidelinesToRows_(property, g) {
  const out = [];
  Object.keys(MA_DEFAULT_SETTINGS).forEach(function (k) { out.push([property, 'setting', k, g.settings[k] == null ? '' : g.settings[k]]); });
  MA_LISTS.forEach(function (l) {
    Object.keys(g.lists[l] || {}).sort().forEach(function (n) { out.push([property, l, n, g.lists[l][n] === true ? '' : g.lists[l][n]]); });
  });
  return out;
}
function maGuidelinesFromRows_(rows) {
  if (!rows.length) return null;
  const g = maDefaultGuidelines_();
  g.lists.unit = {};
  rows.forEach(function (r) {
    const kind = String(r[1]), name = String(r[2]), v = r[3];
    if (kind === 'setting') {
      if (!(name in MA_DEFAULT_SETTINGS)) return;
      g.settings[name] = typeof MA_DEFAULT_SETTINGS[name] === 'number' ? (v === '' || v == null || !isFinite(Number(v)) ? MA_DEFAULT_SETTINGS[name] : Number(v)) : String(v || '');
      return;
    }
    if (MA_LISTS.indexOf(kind) === -1 || !name) return;
    g.lists[kind][name] = (kind === 'set' || kind === 'unit' || kind === 'upcharge' || kind === 'cocktail') ? Number(v) : true;
  });
  if (!Object.keys(g.lists.unit).length) Object.keys(MA_DEFAULT_UNITS).forEach(function (u) { g.lists.unit[u] = MA_DEFAULT_UNITS[u]; });
  return g;
}
/** Settings from the edit form, checked. Lists come as { listName: { name: value|true } }. */
function maCleanGuidelines_(input) {
  const g = maDefaultGuidelines_();
  const s = (input && input.settings) || {};
  Object.keys(MA_DEFAULT_SETTINGS).forEach(function (k) {
    if (!(k in s)) return;
    if (typeof MA_DEFAULT_SETTINGS[k] === 'number') {
      const n = Number(s[k]);
      if (!isFinite(n) || n < 0) throw new Error('Guideline "' + k + '" must be a number of 0 or more.');
      if (/Pct$|^cogs$/.test(k) && (n <= 0 || n >= 1)) throw new Error('Guideline "' + k + '" is a percentage: enter it as a decimal between 0 and 1 (17% is 0.17).');
      g.settings[k] = n;
    } else g.settings[k] = String(s[k] || '').trim();
  });
  if (!(g.settings.pour > 0)) throw new Error('The standard pour must be more than 0 oz.');
  const lists = (input && input.lists) || {};
  MA_LISTS.forEach(function (l) {
    if (!lists[l]) return;
    g.lists[l] = {};
    Object.keys(lists[l]).forEach(function (n) {
      const name = String(n).trim(); if (!name) return;
      const v = lists[l][n];
      if (l === 'set' || l === 'unit' || l === 'upcharge' || l === 'cocktail') {
        const num = Number(v);
        if (!isFinite(num) || num <= 0) throw new Error(MA_LIST_LABELS[l] + ': "' + name + '" needs a number above 0.');
        g.lists[l][name] = num;
      } else g.lists[l][name] = true;
    });
  });
  return g;
}

/* ================================================================ pricing */

/** Oz in one unit of an item: the guideline table first, then the size in the unit's name. */
function maOzPerUnit_(uom, units) {
  const u = String(uom || '').trim();
  if (units && units[u]) return Number(units[u]);
  const lower = {};
  Object.keys(units || {}).forEach(function (k) { lower[k.toLowerCase()] = units[k]; });
  if (lower[u.toLowerCase()]) return Number(lower[u.toLowerCase()]);
  const m = u.match(/\(?\s*(\d+(?:\.\d+)?)\s*(l|ml|gal|oz-fl|oz)\b/i) || u.match(/^(\d+(?:\.\d+)?)\s*(l|ml|gal|oz)$/i);
  if (!m) return null;
  const n = Number(m[1]), unit = m[2].toLowerCase();
  if (unit === 'l') return maRound2_(n * 33.814);
  if (unit === 'ml') return maRound2_(n * 0.033814);
  if (unit === 'gal') return n * 128;
  return n;
}
/** Units per purchase unit for items bought by the case: 'Case (24 EA)' → 24; otherwise 1. */
function maEachPerUnit_(uom) {
  const m = String(uom || '').match(/\((\d+)\s*EA/i);
  return m ? Number(m[1]) : 1;
}

/** The workbook's liquor rule: { perOz, basis } or null when the cost per oz is unknown. */
function maLiquorPerOz_(item, g) {
  const s = g.settings, L = g.lists;
  if (L.set[item.name] != null) return { perOz: L.set[item.name], basis: 'set price' };
  const oz = maOzPerUnit_(item.uom, L.unit);
  if (!oz || !(item.cost > 0)) return null;
  const cpo = item.cost / oz;
  if (L.allocated[item.name]) return { perOz: Math.ceil(cpo / s.allocPct - 1e-9), basis: 'allocated ' + Math.round(s.allocPct * 100) + '%', cpo: cpo };
  if (cpo > s.hvCost) return { perOz: Math.ceil(cpo / s.hvPct / s.hvRound - 1e-9) * s.hvRound, basis: 'high value ' + Math.round(s.hvPct * 100) + '%', cpo: cpo };
  const std = Math.ceil(cpo / s.cogs - 1e-9);
  if (std < s.rail / s.pour) return { perOz: s.rail / s.pour, basis: 'rail', cpo: cpo };
  return { perOz: std, basis: Math.round(s.cogs * 100) + '%', cpo: cpo };
}

/**
 * The guideline price of one pour: { price, basis, unitCost } or null.
 * pour: { kind, fmt: 'POUR'|'BTL'|'GL'|'EACH'|'DRAFT', oz }.
 */
function maGuidePrice_(item, pour, g) {
  const s = g.settings;
  if (pour.kind === 'liquor') {
    const p = maLiquorPerOz_(item, g);
    if (!p) return null;
    const cpo = p.cpo != null ? p.cpo : (maOzPerUnit_(item.uom, g.lists.unit) ? item.cost / maOzPerUnit_(item.uom, g.lists.unit) : null);
    return { price: maRound2_(p.perOz * pour.oz), basis: p.basis, cost: cpo == null ? null : cpo * pour.oz, cpo: cpo };
  }
  if (!(item.cost > 0)) return null;
  if (pour.fmt === 'BTL' || pour.fmt === 'EACH') {
    const each = item.cost / maEachPerUnit_(item.uom);
    const pct = pour.kind === 'wine' ? s.wineBtlPct : s.beerPct;
    return { price: Math.ceil(each / pct - 1e-9), basis: Math.round(pct * 100) + '%', cost: each };
  }
  const oz = maOzPerUnit_(item.uom, g.lists.unit);
  if (!oz) return null;
  const pct = pour.kind === 'wine' ? s.wineGlPct : s.draftPct;
  const cost = item.cost / oz * pour.oz;
  return { price: Math.ceil(cost / pct - 1e-9), basis: Math.round(pct * 100) + '%', cost: cost, cpo: item.cost / oz };
}

/* ================================================================ change call-outs */

/**
 * What changed between the part on file and a new upload of it.
 * Returns [{ kind, item, before, after, detail }]. A first upload returns a
 * single 'first' entry rather than every item as new.
 */
function maDiffPart_(part, before, after, g) {
  if (!before || !before.length) return [{ kind: 'first', item: '', before: '', after: String(after.length), detail: 'First upload: ' + after.length + ' items' }];
  if (part === 'inventory') return maDiffInventory_(before, after, g);
  if (part === 'toast') return maDiffToast_(before, after);
  if (part === 'menu') return maDiffMenu_(before, after);
  return [];
}
function maIsBevItem_(it) { return !!MA_KINDS[it.cat1] && MA_SKIP_CAT2.indexOf(it.cat2) === -1; }
function maDiffInventory_(before, after, g) {
  const out = [], was = {}, now = {};
  before.forEach(function (i) { was[i.name.toLowerCase()] = i; });
  after.forEach(function (i) { now[i.name.toLowerCase()] = i; });
  const pct = g.settings.costChangePct;
  after.forEach(function (i) {
    const o = was[i.name.toLowerCase()];
    if (!maIsBevItem_(i) && !(o && maIsBevItem_(o))) return;
    if (!o) { out.push({ kind: 'new product', item: i.name, before: '', after: i.uom + ' · $' + i.cost.toFixed(2), detail: [i.cat1, i.cat2].filter(Boolean).join(' · ') }); return; }
    if (o.uom !== i.uom) out.push({ kind: 'unit change', item: i.name, before: o.uom, after: i.uom, detail: '' });
    if (o.cost > 0 && Math.abs(i.cost - o.cost) / o.cost >= pct && Math.abs(i.cost - o.cost) >= 0.5) {
      const kind = MA_KINDS[i.cat1];
      let detail = '';
      if (kind === 'liquor') {
        const a = maLiquorPerOz_(o, g), b = maLiquorPerOz_(i, g);
        if (a && b && a.perOz !== b.perOz) detail = 'Guideline ' + (g.settings.pour) + ' oz price $' + maRound2_(a.perOz * g.settings.pour) + ' → $' + maRound2_(b.perOz * g.settings.pour);
        else if (a && b) detail = 'Guideline price unchanged (' + b.basis + ')';
      }
      out.push({ kind: 'cost change', item: i.name, before: '$' + o.cost.toFixed(2), after: '$' + i.cost.toFixed(2) + ' (' + (i.cost > o.cost ? '+' : '−') + Math.round(Math.abs(i.cost - o.cost) / o.cost * 100) + '%)', detail: detail });
    }
    if (o.qty > 0 && !(i.qty > 0)) out.push({ kind: 'sold through', item: i.name, before: String(maRound2_(o.qty)), after: '0', detail: '' });
  });
  before.forEach(function (o) {
    if (!now[o.name.toLowerCase()] && maIsBevItem_(o)) out.push({ kind: 'product gone', item: o.name, before: o.uom + ' · $' + o.cost.toFixed(2), after: '', detail: 'No longer in the R365 export' });
  });
  return out;
}
function maDiffToast_(before, after) {
  const out = [], was = {}, now = {};
  before.forEach(function (i) { was[i.id] = i; });
  after.forEach(function (i) { now[i.id] = i; });
  after.forEach(function (i) {
    const o = was[i.id];
    if (!o) { out.push({ kind: 'new Toast item', item: i.name, before: '', after: '$' + i.price, detail: i.created ? 'created ' + i.created : '' }); return; }
    if (o.name !== i.name) out.push({ kind: 'renamed', item: i.name, before: o.name, after: i.name, detail: '' });
    if (Math.abs(o.price - i.price) >= 0.005) out.push({ kind: 'price change', item: i.name, before: '$' + o.price, after: '$' + i.price, detail: '' });
  });
  before.forEach(function (o) { if (!now[o.id]) out.push({ kind: 'archived', item: o.name, before: '$' + o.price, after: '', detail: 'No longer live in Toast' }); });
  return out;
}
function maDiffMenu_(before, after) {
  const out = [], was = {};
  before.forEach(function (i) { was[i.name.toLowerCase()] = i; });
  after.forEach(function (i) {
    const o = was[i.name.toLowerCase()];
    const r0 = o ? o.recipe : '', r1 = i.recipe;
    if (r0 === r1) return;
    if (!r0 && !r1) return;
    if (!o && !r1) return;
    out.push({ kind: !r0 ? 'recipe assigned' : !r1 ? 'recipe removed' : 'recipe changed', item: i.name, before: r0, after: r1, detail: '' });
  });
  return out;
}
/** Guideline edits: settings and list entries added, removed or changed. */
function maDiffGuidelines_(before, after) {
  const out = [];
  if (!before) return [{ kind: 'first', item: '', before: '', after: '', detail: 'Guidelines set up' }];
  Object.keys(MA_DEFAULT_SETTINGS).forEach(function (k) {
    if (String(before.settings[k]) !== String(after.settings[k])) out.push({ kind: 'setting', item: k, before: String(before.settings[k]), after: String(after.settings[k]), detail: '' });
  });
  MA_LISTS.forEach(function (l) {
    const a = before.lists[l] || {}, b = after.lists[l] || {};
    Object.keys(b).forEach(function (n) {
      if (!(n in a)) out.push({ kind: 'added to ' + MA_LIST_LABELS[l], item: n, before: '', after: b[n] === true ? '' : String(b[n]), detail: '' });
      else if (String(a[n]) !== String(b[n])) out.push({ kind: MA_LIST_LABELS[l] + ' changed', item: n, before: String(a[n]), after: String(b[n]), detail: '' });
    });
    Object.keys(a).forEach(function (n) { if (!(n in b)) out.push({ kind: 'removed from ' + MA_LIST_LABELS[l], item: n, before: a[n] === true ? '' : String(a[n]), after: '', detail: '' }); });
  });
  return out;
}

/* ================================================================ the audit */

/**
 * The audit of one property.
 * @param {Object} d { property, inventory: [], toast: [], menu: [], guidelines, matches: [{ kind, name, item }],
 *                     requests: [], parts: { part: { at, by, file, rows } }, changes: [] }
 * @return {Object} { counts, sections: { key: rows[] }, links, settings, suggestions }
 */
function maBuildAudit_(d) {
  const g = d.guidelines || maDefaultGuidelines_();
  const s = g.settings, L = g.lists;
  const lowerSet = function (obj) { const o = {}; Object.keys(obj || {}).forEach(function (k) { o[k.toLowerCase()] = obj[k]; }); return o; };
  const ignore = lowerSet(L.ignore), d86 = lowerSet(L.d86), dnu = lowerSet(L.dnu);
  const sec = {};
  ['conflict', 'price', 'notInToast', 'noRecipe', 'toastNoRecipe', 'recipeLink', 'noDepletion', 'costUnit', 'lists', 'naming', 'requests', 'suggest']
    .forEach(function (k) { sec[k] = []; });
  let seq = 0;
  const add = function (key, row) { row.id = key + ':' + (++seq); sec[key].push(row); return row; };

  /* ---- inventory items */
  const items = (d.inventory || []).filter(maIsBevItem_).map(function (i) {
    return Object.assign({}, i, { kind: MA_KINDS[i.cat1], group: i.cat1 === 'Liquor' ? (i.cat2 || 'Liquor') : i.cat1, key: maKey_(i.name) });
  });
  const byKey = {}, byName = {}, bySig = {};
  items.forEach(function (i) {
    if (!byKey[i.key]) byKey[i.key] = i;
    byName[i.name.toLowerCase()] = i;
    const sig = maLooseSig_(i.key);
    if (sig) (bySig[sig] = bySig[sig] || []).push(i);
  });
  const confirmed = {};
  (d.matches || []).forEach(function (m) {
    const it = byName[String(m.item).toLowerCase()];
    if (it) confirmed[m.kind + '|' + maKey_(maSplitSize_(String(m.name).replace(/^MI\s+/i, '')).base)] = it;
  });
  const suggested = {};
  /** The inventory item a name stands for: exact, confirmed, or null (a close one is remembered as a suggestion). */
  const find = function (kind, name, key) {
    if (byKey[key]) return byKey[key];
    if (confirmed[kind + '|' + key]) return confirmed[kind + '|' + key];
    if (!suggested[kind + '|' + key]) {
      const close = bySig[maLooseSig_(key)] || [];
      if (close.length === 1) suggested[kind + '|' + key] = { kind: kind, name: name, item: close[0] };
    }
    return null;
  };

  /* ---- recipes (from the R365 menu items) */
  const recipes = {}, menuByName = {};
  (d.menu || []).forEach(function (m) {
    menuByName[m.name.toLowerCase()] = m;
    if (!m.recipe || recipes[m.recipe]) return;
    const sz = maSplitSize_(m.recipe.replace(/^MI\s+/i, ''));
    const fw = maFirstWord_(sz.base);
    const fmt = fw === 'gl' || fw === 'gls' ? 'GL' : fw === 'btl' ? 'BTL' : fw === 'draft' ? 'DRAFT' : null;
    const key = maKey_(sz.base);
    recipes[m.recipe] = { name: m.recipe, size: typeof sz.size === 'number' ? sz.size : null, fmt: fmt, key: key,
      item: find('recipe', m.recipe, key), cat1: m.cat1 };
  });
  const itemRecipes = {};
  Object.keys(recipes).forEach(function (r) { const x = recipes[r]; if (x.item) (itemRecipes[x.item.name] = itemRecipes[x.item.name] || []).push(x); });

  /* ---- live Toast items */
  const pours = [];
  (d.toast || []).forEach(function (t) {
    const sz = maSplitSize_(t.name);
    const menu = menuByName[t.name.toLowerCase()] || null;
    const rec = menu && menu.recipe ? recipes[menu.recipe] : null;
    const key = maKey_(sz.base);
    const named = find('toast', t.name, key);
    // The name says what the guest is sold; the recipe is what R365 deducts, and is checked against it.
    const item = named || (rec && rec.item);
    const fw = maFirstWord_(t.name);
    const bev = !!item || !!(rec && MA_KINDS[rec.cat1]) || !!(menu && MA_KINDS[menu.cat1]) || MA_BEV_WORDS.indexOf(fw) !== -1 ||
      !!suggested['toast|' + key];
    if (!bev) return;
    pours.push({ id: t.id, name: t.name, price: t.price, created: t.created, size: sz.size, fw: fw, menu: menu, recipe: rec, named: named, item: item });
  });
  const itemPours = {};
  pours.forEach(function (p) { if (p.item) (itemPours[p.item.name] = itemPours[p.item.name] || []).push(p); });

  /** The pour a Toast item sells: { kind, fmt, oz, label } or null (DOUBLE and other unknowns). */
  const pourOf = function (p, it) {
    if (it.kind === 'liquor') {
      if (p.size === 'DOUBLE') return null;
      const oz = p.size == null || p.size === 'SINGLE' ? s.pour : p.size;
      return { kind: 'liquor', fmt: 'POUR', oz: oz, label: oz + ' oz' };
    }
    const rf = p.recipe ? p.recipe.fmt : null;
    if (it.kind === 'wine') {
      const gl = p.fw === 'gl' || p.fw === 'gls' || (!(p.fw === 'btl') && rf === 'GL');
      if (!gl) return { kind: 'wine', fmt: 'BTL', oz: null, label: 'bottle' };
      const oz = typeof p.size === 'number' ? p.size : (p.recipe && p.recipe.size) || s.wineGlOz;
      return { kind: 'wine', fmt: 'GL', oz: oz, label: oz + ' oz glass' };
    }
    const draft = p.fw === 'draft' || rf === 'DRAFT' || /keg/i.test(it.uom);
    if (!draft) return { kind: 'beer', fmt: 'EACH', oz: null, label: 'each' };
    const oz = typeof p.size === 'number' ? p.size : (p.recipe && p.recipe.size) || s.draftOz;
    return { kind: 'beer', fmt: 'DRAFT', oz: oz, label: oz + ' oz draft' };
  };
  const recipeName = function (it, pour) {
    if (pour.kind === 'liquor') return 'MI ' + it.name + ' ' + pour.oz + 'oz';
    if (pour.fmt === 'GL') return 'MI GL ' + it.name;
    if (pour.fmt === 'BTL') return 'MI BTL ' + it.name;
    if (pour.fmt === 'DRAFT') return 'MI ' + it.name + ' ' + pour.oz + 'oz';
    return 'MI ' + it.name;
  };
  const prefix = s.r365Prefix || d.property;
  const miRow = function (toastName, it, pour) {
    return { name: prefix + ' - ' + toastName, recipe: recipeName(it, pour), cat1: it.cat1, cat2: it.cat2, cat3: it.cat3 };
  };

  /* ---- per inventory item */
  items.forEach(function (it) {
    const n = it.name.toLowerCase();
    const ps = itemPours[it.name] || [], rs = itemRecipes[it.name] || [];
    const value = maRound2_(it.qty * it.cost);
    // property lists
    if (d86[n] && ps.length && !(it.qty > 0)) add('lists', { group: it.group, item: it.name, issue: 'On the 86 list and sold through, but still live in Toast', toast: ps.map(function (p) { return p.name; }), action: 'archive' });
    if (d86[n] && it.qty > 0) add('lists', { group: it.group, item: it.name, issue: 'On the 86 list: selling down ' + maRound2_(it.qty) + ' on hand' + (L.set[it.name] != null ? ' at its set price' : ''), toast: [], action: 'info' });
    if (dnu[n] && (ps.length || it.qty > 0)) add('lists', { group: it.group, item: it.name, issue: 'Marked do not use, but ' + (ps.length ? 'live in Toast' : maRound2_(it.qty) + ' on hand'), toast: ps.map(function (p) { return p.name; }), action: ps.length ? 'archive' : 'info' });
    if (L.set[it.name] != null && !d86[n] && it.kind === 'liquor') {
      const oz = maOzPerUnit_(it.uom, L.unit);
      if (oz && it.cost > 0 && it.cost / oz / L.set[it.name] > s.setPriceMaxPct) {
        add('lists', { group: it.group, item: it.name, issue: 'Set price $' + L.set[it.name] + ' an oz is now ' + Math.round(it.cost / oz / L.set[it.name] * 100) + '% pour cost ($' + (it.cost / oz).toFixed(2) + ' an oz)', toast: [], action: 'review' });
      }
    }
    // cost and unit
    const oz = maOzPerUnit_(it.uom, L.unit);
    if (!(it.cost > 0)) add('costUnit', { group: it.group, item: it.name, issue: 'No cost in R365' });
    else if (it.kind !== 'beer' && !oz) add('costUnit', { group: it.group, item: it.name, issue: 'Unit "' + (it.uom || 'blank') + '" has no size: add it to the unit sizes or fix the unit in R365' });
    else if (it.kind !== 'beer' && oz && it.cost / oz < 0.25) add('costUnit', { group: it.group, item: it.name, issue: 'Cost $' + it.cost.toFixed(2) + ' per ' + it.uom + ' looks too low ($' + (it.cost / oz).toFixed(2) + ' an oz)' });
    if (/\b375\b/.test(it.name) && oz && oz > 20) add('costUnit', { group: it.group, item: it.name, issue: 'Name says 375 ml but the unit is ' + it.uom });
    if (ignore[n] || d86[n] || dnu[n]) return;
    // in inventory, not in Toast
    if (!ps.length) {
      const row = add('notInToast', { group: it.group, item: it.name, qty: it.qty, value: value, recipes: rs.length, onHand: it.qty > 0, toastRows: [], miRows: [] });
      if (it.kind === 'liquor' && it.qty > 0) {
        const per = maLiquorPerOz_(it, g);
        const sizes = [s.pour].concat(L.offer1[it.name] ? [1] : []).concat(L.offer3[it.name] ? [3] : []);
        sizes.forEach(function (oz2) {
          const nm = it.name + (oz2 === s.pour ? '' : ' ' + oz2 + 'oz');
          row.toastRows.push({ size: oz2, cat1: it.cat1, cat2: it.cat2, cat3: it.cat3, name: nm, price: per ? maRound2_(per.perOz * oz2) : '',
            pos: maDropPrefix_(it.name) + ' ' + oz2 + 'oz' });
          row.miRows.push(miRow(nm, it, { kind: 'liquor', oz: oz2 }));
        });
      }
    }
    // in inventory, no recipe
    if (!rs.length) add('noRecipe', { group: it.group, item: it.name, qty: it.qty, value: value, toast: ps.map(function (p) { return p.name; }), sold: ps.length > 0 });
    // used, but nothing deducted it
    if (it.used > 0 && it.theo === 0 && ps.length) add('noDepletion', { group: it.group, item: it.name, used: it.used, cost: maRound2_(it.used * it.cost), toast: ps.map(function (p) { return p.name; }) });
    // prices and conflicts
    const slots = {};
    ps.forEach(function (p) {
      const pour = pourOf(p, it);
      if (!pour) return;
      const slot = pour.fmt + '|' + (pour.oz || '');
      (slots[slot] = slots[slot] || { pour: pour, list: [] }).list.push(p);
      if (!(p.price > 0)) return;
      const gp = maGuidePrice_(it, pour, g);
      if (!gp) return;
      const diff = maRound2_(p.price - gp.price);
      if (Math.abs(diff) >= s.tolerance) {
        add('price', { group: it.group, item: it.name, toast: p.name, kind: it.kind, pour: pour.label, price: p.price, target: gp.price, basis: gp.basis,
          diff: diff, dir: diff < 0 ? 'under' : 'over', unitCost: gp.cpo != null ? gp.cpo : gp.cost, costLabel: gp.cpo != null ? 'oz' : (pour.fmt === 'EACH' ? 'each' : 'bottle'),
          pourCost: gp.cost != null && p.price > 0 ? gp.cost / p.price : null });
      }
    });
    Object.keys(slots).forEach(function (k) {
      const sl = slots[k];
      if (sl.list.length < 2) return;
      const prices = {};
      sl.list.forEach(function (p) { prices[p.price] = true; });
      const sorted = sl.list.slice().sort(function (a, b) { return a.price - b.price || String(b.created).localeCompare(String(a.created)); });
      const newest = sl.list.slice().sort(function (a, b) { return String(b.created).localeCompare(String(a.created)); })[0];
      add('conflict', { group: it.group, item: it.name, pour: sl.pour.label, differ: Object.keys(prices).length > 1,
        entries: sorted.map(function (p) { return { name: p.name, price: p.price, created: p.created, keep: p === newest }; }) });
    });
  });

  /* ---- per Toast item */
  pours.forEach(function (p) {
    const it = p.item;
    const group = it ? it.group : 'Not in inventory';
    const pour = it ? pourOf(p, it) : null;
    if (!p.recipe) {
      const row = add('toastNoRecipe', { group: group, toast: p.name, price: p.price, item: it ? it.name : '', sold: !!p.menu, miRows: [] });
      if (it && pour) row.miRows.push(miRow(p.name, it, pour));
    } else {
      if (p.named && p.recipe.item && p.named !== p.recipe.item) {
        const row = add('recipeLink', { group: group, toast: p.name, recipe: p.recipe.name, problem: 'wrong product', recipeItem: p.recipe.item.name, nameItem: p.named.name, miRows: [] });
        const np = pourOf(p, p.named);
        if (np) row.miRows.push(miRow(p.name, p.named, np));
      } else if (it && it.kind === 'liquor' && pour && p.recipe.size != null && Math.abs(p.recipe.size - pour.oz) > 0.01) {
        add('recipeLink', { group: group, toast: p.name, recipe: p.recipe.name, problem: 'wrong size', toastOz: pour.oz, recipeOz: p.recipe.size,
          miRows: [miRow(p.name, it, pour)] });
      }
    }
    // naming and price clean-up
    if (p.price === 0) add('naming', { group: group, toast: p.name, issue: 'No base price ($0)' });
    if (it && it.kind === 'liquor') {
      if (p.size === 'SINGLE' || p.size === 'DOUBLE') add('naming', { group: group, toast: p.name, issue: p.size + ' is not a size the property sells: rename to the oz' });
      else if (typeof p.size === 'number' && p.size !== s.pour && p.size !== 1 && p.size !== 3) add('naming', { group: group, toast: p.name, issue: p.size + ' oz is not a size the property sells' });
      else if (MA_PREFIXES.indexOf(p.fw) === -1) add('naming', { group: group, toast: p.name, issue: 'No category prefix (an older name)' });
    }
  });

  /* ---- requests */
  (d.requests || []).forEach(function (r) {
    if (r.status === 'Declined' || r.status === 'Done') return;
    const it = byName[String(r.r365Name || r.item).toLowerCase()] || byKey[maKey_(r.r365Name || r.item)] || null;
    const ps = it ? (itemPours[it.name] || []) : [], rs = it ? (itemRecipes[it.name] || []) : [];
    const stage = !it ? 'not in R365 yet' : !ps.length ? 'in R365, not in Toast' : !rs.length ? 'in Toast, no recipe' : 'in Toast with a recipe';
    add('requests', { group: it ? it.group : 'Not in inventory', id2: r.id, item: r.item, item365: it ? it.name : '', status: r.status, stage: stage, done: !!(it && ps.length && rs.length),
      requested: r.requestedAt, vendor: r.vendor });
  });

  /* ---- suggestions */
  Object.keys(suggested).forEach(function (k) {
    const x = suggested[k];
    add('suggest', { group: x.item.group, kind: x.kind, name: x.name, item: x.item.name });
  });

  const counts = {};
  Object.keys(sec).forEach(function (k) { counts[k] = sec[k].length; });
  return {
    property: d.property, counts: counts, sections: sec, settings: s,
    totals: { items: items.length, value: maRound2_(items.reduce(function (t, i) { return t + i.qty * i.cost; }, 0)),
      pours: pours.length, recipes: Object.keys(recipes).length,
      linkedRecipes: Object.keys(recipes).filter(function (r) { return recipes[r].item; }).length }
  };
}

/** Sort a section's rows into report groups: [{ group, rows }]. */
function maGroupRows_(rows) {
  const by = {};
  rows.forEach(function (r) { (by[r.group] = by[r.group] || []).push(r); });
  return Object.keys(by).sort(function (a, b) {
    const ia = MA_GROUP_ORDER.indexOf(a), ib = MA_GROUP_ORDER.indexOf(b);
    return (ia === -1 ? 50 : ia) - (ib === -1 ? 50 : ib) || a.localeCompare(b);
  }).map(function (k) { return { group: k, rows: by[k] }; });
}

/* ================================================================ import files */

function maCsvCell_(v) {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function maCsv_(rows) { return rows.map(function (r) { return r.map(maCsvCell_).join(','); }).join('\r\n') + '\r\n'; }

/** Toast batch import (new items), the workbook's columns. rows: toastRows from notInToast. */
function maToastBatchCsv_(rows) {
  return maCsv_([['Category 1', 'Category 2', 'Category 3', 'Name', 'Price', 'POS Name', 'Kitchen Name', 'Description', 'Calories', 'SKU', 'PLU']]
    .concat(rows.map(function (r) { return [r.cat1, r.cat2, r.cat3, r.name, r.price, r.pos, r.pos, '', '', '', '']; })));
}
/** R365 menu item update, for the procurement office. */
function maMenuItemCsv_(rows) {
  const seen = {};
  return maCsv_([['Name', 'Recipe', 'Category 1', 'Category 2', 'Category 3']].concat(rows.filter(function (r) {
    if (seen[r.name]) return false; seen[r.name] = true; return true;
  }).map(function (r) { return [r.name, r.recipe, r.cat1, r.cat2, r.cat3]; })));
}

/* ================================================================ sheet rows */
/* Layouts are in Store.gs (SHEETS.bev*). Each part keeps one row per item per property. */

function maItemRow_(property, i) { return [property, i.name, i.uom, i.cost, i.qty, i.cat1, i.cat2, i.cat3, i.used == null ? '' : i.used, i.theo == null ? '' : i.theo]; }
function maItemFromRow_(r) {
  const n = function (v) { return v === '' || v == null ? null : Number(v); };
  return { name: String(r[1]), uom: String(r[2]), cost: Number(r[3]) || 0, qty: Number(r[4]) || 0, cat1: String(r[5]), cat2: String(r[6]), cat3: String(r[7]), used: n(r[8]), theo: n(r[9]) };
}
function maToastRow_(property, t) { return [property, t.id, t.name, t.price, t.created]; }
function maToastFromRow_(r) { return { id: String(r[1]), name: String(r[2]), price: Number(r[3]) || 0, created: String(r[4]) }; }
function maMenuRow_(property, m) { return [property, m.name, m.recipe, m.cat1, m.cat2, m.cat3]; }
function maMenuFromRow_(r) { return { name: String(r[1]), recipe: String(r[2]), cat1: String(r[3]), cat2: String(r[4]), cat3: String(r[5]) }; }
function maChangeRow_(property, at, part, c, by, uploadId) { return [property, at, part, c.kind, c.item, c.before, c.after, c.detail, by, uploadId]; }
function maChangeFromRow_(r) {
  return { property: String(r[0]), at: String(r[1]), part: String(r[2]), kind: String(r[3]), item: String(r[4]), before: String(r[5]), after: String(r[6]),
    detail: String(r[7]), by: String(r[8]), uploadId: String(r[9]) };
}
function maPartRow_(property, part, p) { return [property, part, p.file, p.at, p.by, p.rows, p.detail || '', p.uploadId]; }
function maPartFromRow_(r) { return { property: String(r[0]), part: String(r[1]), file: String(r[2]), at: String(r[3]), by: String(r[4]), rows: Number(r[5]) || 0, detail: String(r[6]), uploadId: String(r[7]) }; }
function maRequestRow_(q) { return [q.id, q.property, q.status, q.item, q.format, q.price === '' || q.price == null ? '' : q.price, q.vendor, q.r365Name, q.requestedAt, q.requestedBy, q.notes]; }
function maRequestFromRow_(r) {
  return { id: String(r[0]), property: String(r[1]), status: String(r[2]), item: String(r[3]), format: String(r[4]), price: r[5] === '' ? '' : Number(r[5]),
    vendor: String(r[6]), r365Name: String(r[7]), requestedAt: String(r[8]), requestedBy: String(r[9]), notes: String(r[10]) };
}
function maMatchRow_(property, m) { return [property, m.kind, m.name, m.item, m.by || '', m.at || '']; }
function maMatchFromRow_(r) { return { kind: String(r[1]), name: String(r[2]), item: String(r[3]), by: String(r[4]), at: String(r[5]) }; }
