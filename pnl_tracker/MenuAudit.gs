/*******************************************************************************
 * MenuAudit.gs — the beverage menu audit: one list of the property's
 * beverage inventory items, with two flags on each, priced by the property's
 * liquor cost guidelines. Plain JavaScript (no Apps Script services) so
 * tests/ runs it in Node. MenuAuditApi.gs reads and writes the sheet.
 *
 * THE INVENTORY IS THE SOURCE OF TRUTH
 *   One row per beverage item in the R365 inventory export (Bev Audit), with:
 *   Recipe linked  Yes: an R365 menu item deducts it through its recipe.
 *                  No: it needs to be linked.
 *   Toast          OK: a live Toast button is named exactly as the item, and
 *                  its price is recorded. Needs update: there is no such
 *                  button (missing, or named some other way).
 *
 * THE THREE UPLOADS
 *   inventory   R365 Variance Details (or any R365 export with Item Name, Unit
 *               of Measure and a cost): replaces the list. Items still
 *               stocked keep their flags; new items start at No and Needs
 *               update.
 *   toast       Toast Menu Item Export: sets the Toast flag and price of
 *               every item. The file itself is not kept.
 *   menu        R365 Menu Items: sets Recipe linked on every item. The file
 *               itself is not kept.
 *   A recipe is linked to an item by its name: "MI " + the item, then the
 *   size ("MI TEQ Cimarron Blanco 1oz"); wine recipes may put BTL or GL after
 *   "MI ".
 ******************************************************************************/

/** Item Category 1 values audited, and Category 2 values left out. */
const MA_KINDS = { Liquor: 'liquor', Wine: 'wine', Beer: 'beer' };
const MA_SKIP_CAT2 = ['Bar Consumables'];
/** Report groups in this order; others follow alphabetically. */
const MA_GROUP_ORDER = ['Tequila', 'Mezcal', 'Sotol', 'Rum', 'Bourbon', 'Rye', 'Whiskey', 'Scotch', 'Gin', 'Vodka', 'Cordial',
  'Amaro', 'Aperitif', 'Brandy', 'Cognac', 'Sherry', 'NA Bev', 'Absinthe', 'Liquor', 'Wine', 'Beer', 'Not in inventory'];
const MA_PARTS = ['inventory', 'toast', 'menu', 'guidelines'];
const MA_PART_LABELS = { inventory: 'Inventory', toast: 'Toast', menu: 'R365 recipes', guidelines: 'Guidelines' };
const MA_REQUEST_STATUSES = ['Requested', 'Ordered', 'Declined', 'Done'];
/** The two flags, as stored. */
const MA_YES = 'Yes', MA_NO = 'No', MA_OK = 'OK', MA_UPDATE = 'Needs update';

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

/** The name as compared: trimmed, one space between words, lower case. Exact otherwise. */
function maSame_(s) { return String(s == null ? '' : s).replace(/^﻿/, '').trim().replace(/\s+/g, ' ').toLowerCase(); }
function maMoney_(v) {
  if (typeof v === 'number') return v;
  const s = String(v == null ? '' : v).replace(/[$,\s]/g, '');
  if (!s) return 0;
  const neg = /^\(.*\)$/.test(s);
  const n = Number(s.replace(/[()]/g, ''));
  return isFinite(n) ? (neg ? -n : n) : 0;
}
function maRound2_(n) { return Math.round(n * 100) / 100; }
/** 'MEZCAL Del Maguey Vida' → 'Del Maguey Vida' (POS names drop the prefix). */
function maDropPrefix_(name) { return String(name).replace(/^\S+\s*/, ''); }
function maIsBevItem_(it) { return !!MA_KINDS[it.cat1] && MA_SKIP_CAT2.indexOf(it.cat2) === -1; }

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

/** Which upload a CSV is: 'inventory' | 'toast' | 'menu' | null. */
function maDetectPart_(rows) {
  if (maHeaderIndex_(rows, ['item id', 'name', 'base price', 'archived'])) return 'toast';
  if (maHeaderIndex_(rows, ['name', 'is recipe assigned', 'recipe'])) return 'menu';
  const h = maHeaderIndex_(rows, ['item name']);
  if (h && maCol_(h, ['unit of measure', 'uofm', 'u of m', 'uom']) !== -1) return 'inventory';
  return null;
}

/** Beverage inventory items: { items: [{ name, uom, cost, qty, cat1, cat2, cat3 }], skipped, warnings }. */
function maParseInventory_(rows) {
  const h = maHeaderIndex_(rows, ['item name']);
  if (!h) throw new Error('This is not an R365 inventory export: no Item Name column.');
  const c = {
    name: maCol_(h, ['item name']), uom: maCol_(h, ['unit of measure', 'uofm', 'u of m', 'uom']),
    cost: maCol_(h, ['current $ cost', 'current cost', 'unit cost', 'cost']), qty: maCol_(h, ['current qty', 'qty', 'quantity']),
    c1: maCol_(h, ['item category 1', 'category 1']), c2: maCol_(h, ['item category 2', 'category 2']), c3: maCol_(h, ['item category 3', 'category 3'])
  };
  if (c.cost === -1) throw new Error('The inventory export has no cost column (Current $ Cost).');
  const cell = function (r, i) { return i === -1 ? '' : String(r[i] == null ? '' : r[i]).trim(); };
  const items = [], seen = {}, warnings = [];
  let skipped = 0;
  rows.slice(h.row + 1).forEach(function (r) {
    const name = cell(r, c.name);
    if (!name) return;
    const it = { name: name, uom: cell(r, c.uom), cost: maMoney_(cell(r, c.cost)), qty: maMoney_(cell(r, c.qty)),
      cat1: cell(r, c.c1), cat2: cell(r, c.c2), cat3: cell(r, c.c3) };
    if (!maIsBevItem_(it)) { skipped++; return; }
    const k = maSame_(name);
    if (seen[k]) { warnings.push('"' + name + '" appears twice; the first row is used.'); return; }
    seen[k] = true;
    items.push(it);
  });
  if (!items.length) throw new Error('The inventory export has no beverage items (Item Category 1 Liquor, Wine or Beer).');
  return { items: items, skipped: skipped, warnings: warnings };
}

/** Live Toast items only: { items: [{ name, price, created }], archived, modifiers, total, warnings }. */
function maParseToast_(rows) {
  const h = maHeaderIndex_(rows, ['item id', 'name', 'base price', 'archived']);
  if (!h) throw new Error('This is not a Toast menu item export: it needs Item ID, Name, Base Price and Archived.');
  const c = { name: maCol_(h, ['name']), price: maCol_(h, ['base price']), created: maCol_(h, ['created date']),
    archived: maCol_(h, ['archived']), modifier: maCol_(h, ['modifier']) };
  const cell = function (r, i) { return i === -1 ? '' : String(r[i] == null ? '' : r[i]).trim(); };
  const yes = function (v) { return /^(yes|true|y)$/i.test(v); };
  const out = { items: [], archived: 0, modifiers: 0, total: 0, warnings: [] };
  rows.slice(h.row + 1).forEach(function (r) {
    const name = cell(r, c.name);
    if (!name) return;
    out.total++;
    if (yes(cell(r, c.archived))) { out.archived++; return; }
    if (yes(cell(r, c.modifier))) { out.modifiers++; return; }
    out.items.push({ name: name, price: maMoney_(cell(r, c.price)), created: maToastDate_(cell(r, c.created)) });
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

/** R365 menu items with a recipe assigned: { prefix, recipes: [recipe name], warnings }. */
function maParseMenu_(rows, prefixHint) {
  const h = maHeaderIndex_(rows, ['name', 'is recipe assigned', 'recipe']);
  if (!h) throw new Error('This is not an R365 menu items export: it needs Name, Is Recipe Assigned and Recipe.');
  const c = { name: maCol_(h, ['name']), assigned: maCol_(h, ['is recipe assigned']), recipe: maCol_(h, ['recipe']) };
  const cell = function (r, i) { return i === -1 ? '' : String(r[i] == null ? '' : r[i]).trim(); };
  const raw = rows.slice(h.row + 1).filter(function (r) { return cell(r, c.name); });
  const counts = {};
  raw.forEach(function (r) { const m = cell(r, c.name).match(/^(.+?) - /); if (m) counts[m[1]] = (counts[m[1]] || 0) + 1; });
  let prefix = String(prefixHint || '').trim();
  if (!prefix) prefix = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0] || '';
  const recipes = {}, warnings = [];
  let other = 0, mine = 0;
  raw.forEach(function (r) {
    const name = cell(r, c.name);
    if (prefix && name.indexOf(prefix + ' - ') !== 0) { other++; return; }
    mine++;
    if (/^(yes|true|y)$/i.test(cell(r, c.assigned)) && cell(r, c.recipe)) recipes[cell(r, c.recipe)] = true;
  });
  if (other) warnings.push(other + ' rows belong to another location (not "' + prefix + ' - …") and were left out.');
  if (!mine) throw new Error('The R365 menu items export has no items for "' + prefix + '".');
  return { prefix: prefix, recipes: Object.keys(recipes), warnings: warnings };
}
/** The inventory item names a recipe name can stand for: 'MI GL RED X 5oz' → ['gl red x', 'red x']. */
function maRecipeItemNames_(recipe) {
  let s = String(recipe || '').trim().replace(/^MI\s+/i, '').replace(/\s+\d+(?:\.\d+)?\s*oz$/i, '');
  const out = [maSame_(s)];
  const m = s.match(/^(BTL|GL|GLS)\s+(.+)$/i);
  if (m) out.push(maSame_(m[2]));
  return out;
}

/* ================================================================ the list */

/**
 * A new inventory upload applied to the list on file. Items still stocked
 * keep their flags and Toast price; new items start at No / Needs update.
 * @return {{ items: [], added: [names], dropped: [names], kept: number }}
 */
function maApplyInventory_(onFile, parsed) {
  const was = {};
  (onFile || []).forEach(function (i) { was[maSame_(i.name)] = i; });
  const now = {}, added = [];
  let kept = 0;
  const items = parsed.map(function (p) {
    const o = was[maSame_(p.name)];
    now[maSame_(p.name)] = true;
    if (o) kept++; else added.push(p.name);
    return Object.assign({}, p, { recipe: o ? o.recipe : MA_NO, toast: o ? o.toast : MA_UPDATE, price: o ? o.price : '' });
  });
  const dropped = (onFile || []).filter(function (o) { return !now[maSame_(o.name)]; }).map(function (o) { return o.name; });
  return { items: items, added: added, dropped: dropped, kept: kept };
}

/**
 * The Toast export applied to the list: an item is OK when a live button is
 * named exactly as it (case and spacing aside), and its price is recorded;
 * otherwise it needs updating. Where two live buttons share the name, the
 * newest one's price is used.
 * @return {{ items: [], ok: number, update: [names], changed: number }}
 */
function maApplyToast_(onFile, toastItems) {
  const by = {};
  (toastItems || []).forEach(function (t) {
    const k = maSame_(t.name), o = by[k];
    if (!o || String(t.created) > String(o.created)) by[k] = t;
  });
  const update = [];
  let ok = 0, changed = 0;
  const items = (onFile || []).map(function (i) {
    const t = by[maSame_(i.name)];
    const next = t ? { toast: MA_OK, price: t.price } : { toast: MA_UPDATE, price: '' };
    if (t) ok++; else update.push(i.name);
    if (next.toast !== i.toast || String(next.price) !== String(i.price)) changed++;
    return Object.assign({}, i, next);
  });
  return { items: items, ok: ok, update: update, changed: changed };
}

/**
 * The R365 menu items applied to the list: Yes when an assigned recipe is
 * named for the item, otherwise No.
 * @return {{ items: [], linked: number, unlinked: [names], changed: number }}
 */
function maApplyRecipes_(onFile, recipes) {
  const named = {};
  (recipes || []).forEach(function (r) { maRecipeItemNames_(r).forEach(function (n) { named[n] = true; }); });
  const unlinked = [];
  let linked = 0, changed = 0;
  const items = (onFile || []).map(function (i) {
    const yes = !!named[maSame_(i.name)];
    if (yes) linked++; else unlinked.push(i.name);
    const recipe = yes ? MA_YES : MA_NO;
    if (recipe !== i.recipe) changed++;
    return Object.assign({}, i, { recipe: recipe });
  });
  return { items: items, linked: linked, unlinked: unlinked, changed: changed };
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

/* ================================================================ guideline edits */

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

/** The pour a Toast button named exactly as the item sells: the standard pour, the bottle, each, or a draft. */
function maStandardPour_(it, s) {
  const kind = MA_KINDS[it.cat1];
  if (kind === 'liquor') return { kind: kind, fmt: 'POUR', oz: s.pour, label: s.pour + ' oz' };
  if (kind === 'wine') return { kind: kind, fmt: 'BTL', oz: null, label: 'bottle' };
  if (/keg/i.test(it.uom) || it.cat2 === 'Draft') return { kind: kind, fmt: 'DRAFT', oz: s.draftOz, label: s.draftOz + ' oz draft' };
  return { kind: kind, fmt: 'EACH', oz: null, label: 'each' };
}

/**
 * The audit of one property, from its list.
 * @param {Object} d { property, items: [list rows], guidelines, requests: [] }
 * @return {Object} { counts, sections: { key: rows[] }, settings, totals }
 */
function maBuildAudit_(d) {
  const g = d.guidelines || maDefaultGuidelines_();
  const s = g.settings, L = g.lists;
  const lowerSet = function (obj) { const o = {}; Object.keys(obj || {}).forEach(function (k) { o[maSame_(k)] = obj[k]; }); return o; };
  const ignore = lowerSet(L.ignore), d86 = lowerSet(L.d86), dnu = lowerSet(L.dnu);
  const sec = {};
  ['toast', 'recipe', 'price', 'costUnit', 'lists', 'requests'].forEach(function (k) { sec[k] = []; });
  let seq = 0;
  const add = function (key, row) { row.id = key + ':' + (++seq); sec[key].push(row); return row; };
  const prefix = s.r365Prefix || d.property;

  const items = (d.items || []).filter(maIsBevItem_).map(function (i) {
    return Object.assign({}, i, { kind: MA_KINDS[i.cat1], group: i.cat1 === 'Liquor' ? (i.cat2 || 'Liquor') : i.cat1 });
  });
  const byName = {};
  items.forEach(function (it) { byName[maSame_(it.name)] = it; });

  items.forEach(function (it) {
    const n = maSame_(it.name);
    const inToast = it.toast === MA_OK, linked = it.recipe === MA_YES;
    const value = maRound2_(it.qty * it.cost);
    const oz = maOzPerUnit_(it.uom, L.unit);
    // property lists
    if (d86[n] && inToast && !(it.qty > 0)) add('lists', { group: it.group, item: it.name, issue: 'On the 86 list and sold through, but still live in Toast', action: 'archive' });
    if (d86[n] && it.qty > 0) add('lists', { group: it.group, item: it.name, issue: 'On the 86 list: selling down ' + maRound2_(it.qty) + ' on hand' + (L.set[it.name] != null ? ' at its set price' : ''), action: 'info' });
    if (dnu[n] && (inToast || it.qty > 0)) add('lists', { group: it.group, item: it.name, issue: 'Marked do not use, but ' + (inToast ? 'live in Toast' : maRound2_(it.qty) + ' on hand'), action: inToast ? 'archive' : 'info' });
    if (L.set[it.name] != null && !d86[n] && it.kind === 'liquor' && oz && it.cost > 0 && it.cost / oz / L.set[it.name] > s.setPriceMaxPct) {
      add('lists', { group: it.group, item: it.name, issue: 'Set price $' + L.set[it.name] + ' an oz is now ' + Math.round(it.cost / oz / L.set[it.name] * 100) + '% pour cost ($' + (it.cost / oz).toFixed(2) + ' an oz)', action: 'review' });
    }
    // cost and unit
    if (!(it.cost > 0)) add('costUnit', { group: it.group, item: it.name, issue: 'No cost in R365' });
    else if (it.kind !== 'beer' && !oz) add('costUnit', { group: it.group, item: it.name, issue: 'Unit "' + (it.uom || 'blank') + '" has no size: add it to the unit sizes or fix the unit in R365' });
    else if (it.kind !== 'beer' && oz && it.cost / oz < 0.25) add('costUnit', { group: it.group, item: it.name, issue: 'Cost $' + it.cost.toFixed(2) + ' per ' + it.uom + ' looks too low ($' + (it.cost / oz).toFixed(2) + ' an oz)' });
    if (/\b375\b/.test(it.name) && oz && oz > 20) add('costUnit', { group: it.group, item: it.name, issue: 'Name says 375 ml but the unit is ' + it.uom });
    // price of the button on file
    const pour = maStandardPour_(it, s);
    const gp = maGuidePrice_(it, pour, g);
    if (inToast && it.price !== '' && it.price != null && gp) {
      const diff = maRound2_(Number(it.price) - gp.price);
      if (Math.abs(diff) >= s.tolerance) {
        add('price', { group: it.group, item: it.name, kind: it.kind, pour: pour.label, price: Number(it.price), target: gp.price, basis: gp.basis,
          diff: diff, dir: diff < 0 ? 'under' : 'over', unitCost: gp.cpo != null ? gp.cpo : gp.cost, costLabel: gp.cpo != null ? 'oz' : (pour.fmt === 'EACH' ? 'each' : 'bottle'),
          pourCost: gp.cost != null && it.price > 0 ? gp.cost / it.price : null });
      }
    }
    if (ignore[n] || d86[n] || dnu[n]) return;
    // the two flags
    const liquorRows = function () {
      if (it.kind !== 'liquor') return [];
      return [s.pour].concat(L.offer1[it.name] ? [1] : []).concat(L.offer3[it.name] ? [3] : []);
    };
    if (!inToast) {
      const row = add('toast', { group: it.group, item: it.name, qty: it.qty, value: value, onHand: it.qty > 0, target: gp ? gp.price : null, pour: pour.label, toastRows: [] });
      if (it.kind === 'liquor' && it.qty > 0) {
        const per = maLiquorPerOz_(it, g);
        liquorRows().forEach(function (oz2) {
          row.toastRows.push({ size: oz2, cat1: it.cat1, cat2: it.cat2, cat3: it.cat3, name: it.name + (oz2 === s.pour ? '' : ' ' + oz2 + 'oz'),
            price: per ? maRound2_(per.perOz * oz2) : '', pos: maDropPrefix_(it.name) + ' ' + oz2 + 'oz' });
        });
      }
    }
    if (!linked) {
      const row = add('recipe', { group: it.group, item: it.name, qty: it.qty, value: value, inToast: inToast, miRows: [] });
      liquorRows().forEach(function (oz2) {
        const nm = it.name + (oz2 === s.pour ? '' : ' ' + oz2 + 'oz');
        row.miRows.push({ name: prefix + ' - ' + nm, recipe: 'MI ' + it.name + ' ' + oz2 + 'oz', cat1: it.cat1, cat2: it.cat2, cat3: it.cat3 });
      });
    }
  });

  (d.requests || []).forEach(function (r) {
    if (r.status === 'Declined' || r.status === 'Done') return;
    const it = byName[maSame_(r.r365Name || r.item)] || null;
    const stage = !it ? 'not in R365 yet' : it.toast !== MA_OK ? 'in R365, not in Toast' : it.recipe !== MA_YES ? 'in Toast, no recipe' : 'in Toast with a recipe';
    add('requests', { group: it ? it.group : 'Not in inventory', id2: r.id, item: r.item, item365: it ? it.name : '', status: r.status, stage: stage,
      done: !!(it && it.toast === MA_OK && it.recipe === MA_YES), requested: r.requestedAt, vendor: r.vendor });
  });

  const counts = {};
  Object.keys(sec).forEach(function (k) { counts[k] = sec[k].length; });
  return {
    property: d.property, counts: counts, sections: sec, settings: s,
    totals: { items: items.length, value: maRound2_(items.reduce(function (t, i) { return t + i.qty * i.cost; }, 0)),
      toastOk: items.filter(function (i) { return i.toast === MA_OK; }).length,
      linked: items.filter(function (i) { return i.recipe === MA_YES; }).length }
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
/* Layouts are in Store.gs (SHEETS.bevAudit, bevRequests). */

function maItemRow_(property, i) {
  return [property, i.name, i.uom, i.cost, i.qty, i.cat1, i.cat2, i.cat3, i.recipe === MA_YES ? MA_YES : MA_NO,
    i.toast === MA_OK ? MA_OK : MA_UPDATE, i.toast === MA_OK && i.price !== '' && i.price != null ? i.price : ''];
}
function maItemFromRow_(r) {
  return { name: String(r[1]), uom: String(r[2]), cost: Number(r[3]) || 0, qty: Number(r[4]) || 0, cat1: String(r[5]), cat2: String(r[6]), cat3: String(r[7]),
    recipe: String(r[8]) === MA_YES ? MA_YES : MA_NO, toast: String(r[9]) === MA_OK ? MA_OK : MA_UPDATE,
    price: r[10] === '' || r[10] == null ? '' : Number(r[10]) };
}
function maRequestRow_(q) { return [q.id, q.property, q.status, q.item, q.format, q.price === '' || q.price == null ? '' : q.price, q.vendor, q.r365Name, q.requestedAt, q.requestedBy, q.notes]; }
function maRequestFromRow_(r) {
  return { id: String(r[0]), property: String(r[1]), status: String(r[2]), item: String(r[3]), format: String(r[4]), price: r[5] === '' ? '' : Number(r[5]),
    vendor: String(r[6]), r365Name: String(r[7]), requestedAt: String(r[8]), requestedBy: String(r[9]), notes: String(r[10]) };
}
