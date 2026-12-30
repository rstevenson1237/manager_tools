/*******************************************************************************
 * Code.gs — Wine List web app (backend)
 *
 * ARCHITECTURE
 *   A STANDALONE script, the same shape as inventory_audit and payroll_audit:
 *   one workbook per property, a registry of properties in Script Properties,
 *   and every property opened by ID on demand. Each workbook is a pure data
 *   store with these sheets:
 *     Wine List       one row per wine (WINE_COLUMNS in WineRules.gs)
 *     List Sections   the list's outline, in printed order (SECTION_COLUMNS)
 *     Toast Buttons   the live buttons of the last Toast upload (TOAST_COLUMNS)
 *     _Config         hidden: admins, users and last uploads, as plain rows
 *   A wine points to its section by an ID that never changes, so sections can
 *   be renamed and moved without touching the wines.
 *
 *   The page (Index.html) holds the list in memory. Edits are instant there and
 *   saved in batches (saveWines). Wines are found by item name, not by row.
 *
 * ACCESS MODEL (three tiers; the code is copied from inventory_audit)
 *   1. Global admin   — Script Properties list. Admin on every property.
 *   2. Property admin — in that property's `_Config`. Uploads reports, edits
 *      sections and settings, deletes wines, for that property only.
 *   3. Property user  — also in `_Config`. Edits and adds wines, links them to Toast.
 ******************************************************************************/

const CONFIG = { WINES: 'Wine List', SECTIONS: 'List Sections', TOAST: 'Toast Buttons' };

/** --------------------------------------------------------- GLOBAL STORE
 * The global admin list and the property registry live in this standalone
 * project's Script Properties — the only storage available to a script not
 * bound to a single Sheet, and the natural home for data that spans every
 * property rather than belonging to one of them.
 */
const GLOBAL_ADMIN_KEY = 'GLOBAL_ADMIN_EMAILS';
const DEFAULT_GLOBAL_ADMINS = ['robert.stevenson@atlasrestaurantgroup.com'];
const REGISTRY_KEY = 'PROPERTY_REGISTRY_V1';

function scriptProps_() {
  return PropertiesService.getScriptProperties();
}

function loadGlobalAdmins_() {
  let raw = null;
  try { raw = scriptProps_().getProperty(GLOBAL_ADMIN_KEY); } catch (e) { raw = null; }
  if (!raw) return DEFAULT_GLOBAL_ADMINS.slice();
  try {
    const parsed = JSON.parse(raw);
    return (Array.isArray(parsed) && parsed.length) ? parsed.map(String) : DEFAULT_GLOBAL_ADMINS.slice();
  } catch (e) {
    return DEFAULT_GLOBAL_ADMINS.slice();
  }
}

function saveGlobalAdmins_(emails) {
  scriptProps_().setProperty(GLOBAL_ADMIN_KEY, JSON.stringify(emails));
}

function loadRegistry_() {
  let raw = null;
  try { raw = scriptProps_().getProperty(REGISTRY_KEY); } catch (e) { raw = null; }
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function saveRegistry_(list) {
  scriptProps_().setProperty(REGISTRY_KEY, JSON.stringify(list));
}

function propertyById_(id) {
  const p = loadRegistry_().filter(function(x){ return x.id === id; })[0];
  if (!p) throw new Error('Unknown property: "' + id + '".');
  return p;
}

function newPropertyId_(name) {
  const base = String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-+|-+$)/g, '') || 'property';
  const existing = loadRegistry_().map(function(p){ return p.id; });
  let id = base, i = 2;
  while (existing.indexOf(id) !== -1) { id = base + '-' + i; i++; }
  return id;
}

/** --------------------------------------------------------- PROPERTY CONFIG
 * Per-property admins, users and last uploads live in a hidden `_Config` sheet
 * in the property's workbook, as "Setting | Value" rows (lists separated by
 * commas), so the workbook owner can fix a setting by hand. Rows are found by
 * their label; their order does not matter.
 */
const CONFIG_SHEET_NAME = '_Config';
const CONFIG_ROWS = [
  { key: 'propertyAdmins', label: 'Property Admins' },
  { key: 'propertyUsers',  label: 'Property Users'  }
];
/** The last upload of each report, and the last change to the sections: "<file> | <ISO time> | <email>". */
const UPLOAD_ROW_PREFIX = 'Last Upload: ';
const SECTIONS_SAVED_LABEL = 'Sections Saved';

/** Get-or-create the `_Config` sheet, hidden. */
function ensureConfigSheet_(ss) {
  let sheet = ss.getSheetByName(CONFIG_SHEET_NAME);
  if (sheet) return sheet;
  sheet = ss.insertSheet(CONFIG_SHEET_NAME);
  const rows = [['Setting', 'Value']].concat(CONFIG_ROWS.map(function(r){ return [r.label, '']; }));
  sheet.getRange(1, 1, rows.length, 2).setValues(rows);
  sheet.getRange(1, 1, 1, 2).setFontWeight('bold');
  sheet.setFrozenRows(1);
  sheet.hideSheet();
  return sheet;
}

/** Every "Setting | Value" row of the `_Config` sheet, by label. */
function readConfigRows_(ss) {
  const sheet = ensureConfigSheet_(ss);
  const lastRow = sheet.getLastRow();
  const vals = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, 2).getValues() : [];
  const byLabel = {};
  vals.forEach(function(r){
    const label = String(r[0] || '').trim();
    if (label) byLabel[label] = r[1];
  });
  return byLabel;
}

/** Set some `_Config` rows, leaving the others as they are. */
function writeConfigRows_(ss, changes) {
  const byLabel = Object.assign(readConfigRows_(ss), changes);
  const rows = Object.keys(byLabel).map(function(label){ return [label, byLabel[label]]; });
  ensureConfigSheet_(ss).getRange(2, 1, rows.length, 2).setValues(rows);
}

/** This property's admins and users. */
function readConfigSheet_(ss) {
  const byLabel = readConfigRows_(ss);
  const settings = {};
  CONFIG_ROWS.forEach(function(r){
    settings[r.key] = String(byLabel[r.label] || '').split(',').map(function(s){ return s.trim(); }).filter(Boolean);
  });
  return settings;
}

/** "<file> | <ISO time> | <email>" → { file, at, by }, or null. */
function parseStamp_(raw) {
  if (!raw) return null;
  const p = String(raw).split(' | ');
  const by = p.pop(), at = p.pop();
  return { file: p.join(' | '), at: at || '', by: by || '' };
}
function stamp_(file) {
  return [String(file || ''), new Date().toISOString(), currentUserEmail_()].join(' | ');
}

/** ----------------------------------------------------------------- TABLES */
/**
 * Replace a table: header and rows in one write, then clear what is left of a
 * longer old one, so a failed write never leaves it empty. Text columns are
 * plain text, so Sheets does not turn a bin of "012" into 12 or a name that
 * starts with "=" into a formula.
 */
function writeTable_(ss, name, columns, list) {
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  const values = [columns.map(function(c){ return c.header; })].concat(wlToValues_(columns, list));
  const before = sheet.getLastRow();
  if (sheet.getMaxRows() < values.length) sheet.insertRowsAfter(sheet.getMaxRows(), values.length - sheet.getMaxRows());
  columns.forEach(function(c, i){
    if (c.type === 'text') sheet.getRange(1, i + 1, values.length, 1).setNumberFormat('@');
  });
  sheet.getRange(1, 1, values.length, columns.length).setValues(values);
  if (before > values.length) sheet.getRange(values.length + 1, 1, before - values.length, columns.length).clearContent();
  sheet.getRange(1, 1, 1, columns.length).setFontWeight('bold');
  sheet.setFrozenRows(1);
}

function readTable_(ss, name, columns, keyField) {
  const sheet = ss.getSheetByName(name);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return wlFromValues_(columns, sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues(), keyField);
}
function readSections_(ss) { return readTable_(ss, CONFIG.SECTIONS, SECTION_COLUMNS, 'id'); }
function writeSections_(ss, list) {
  writeTable_(ss, CONFIG.SECTIONS, SECTION_COLUMNS, list);
  const changes = {};
  changes[SECTIONS_SAVED_LABEL] = stamp_('');
  writeConfigRows_(ss, changes);
}
function readWines_(ss) { return readTable_(ss, CONFIG.WINES, WINE_COLUMNS, 'item'); }
function writeWines_(ss, list) { writeTable_(ss, CONFIG.WINES, WINE_COLUMNS, list); }
function readToast_(ss) { return readTable_(ss, CONFIG.TOAST, TOAST_COLUMNS, 'name'); }
function newSectionId_() { return 's' + Utilities.getUuid().slice(0, 8); }

/** Run `fn` while no other save is running. */
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  try { lock.waitLock(30000); }
  catch (e) { throw new Error('Another save is in progress. Try again in a moment.'); }
  try {
    const out = fn();
    SpreadsheetApp.flush();
    return out;
  } finally {
    lock.releaseLock();
  }
}

/** ---------------------------------------------------------- WEB APP ENTRY */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Wine List')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** ------------------------------------------------------------ ADMIN / AUTH */
function currentUserEmail_() {
  try { return Session.getActiveUser().getEmail() || ''; } catch (e) { return ''; }
}

function isGlobalAdmin_() {
  const email = currentUserEmail_().toLowerCase();
  if (!email) return false;
  return loadGlobalAdmins_().map(function(e){ return String(e).toLowerCase(); }).indexOf(email) !== -1;
}

function getSpreadsheetForProperty_(id) {
  return SpreadsheetApp.openById(propertyById_(id).spreadsheetId);
}

/** This user's role ('admin' | 'user' | null) on a property, per-property
 * lists only — does NOT consider global admin (callers combine both). */
function roleForProperty_(id) {
  const email = currentUserEmail_().toLowerCase();
  if (!email) return null;
  let ss;
  try { ss = getSpreadsheetForProperty_(id); } catch (e) { return null; }
  const settings = readConfigSheet_(ss);
  const admins = settings.propertyAdmins.map(function(e){ return String(e).toLowerCase(); });
  if (admins.indexOf(email) !== -1) return 'admin';
  const users = settings.propertyUsers.map(function(e){ return String(e).toLowerCase(); });
  if (users.indexOf(email) !== -1) return 'user';
  return null;
}

/** This user's effective role on a property, folding in global admin. */
function effectiveRole_(id) {
  return isGlobalAdmin_() ? 'admin' : roleForProperty_(id);
}

/** Throw unless the accessing user has any access to this property. Returns
 * the resolved role ('admin' | 'user') so callers needn't re-check. */
function requireAccess_(id) {
  const role = effectiveRole_(id);
  if (!role) {
    const who = currentUserEmail_();
    throw new Error(who
      ? ('You do not have access to this property. You are signed in as ' + who + '.')
      : ('Access denied — your account could not be identified.'));
  }
  return role;
}

/** Throw unless the accessing user is an admin (global or for this property).
 * Guards every destructive/config call. */
function requireAdmin_(id) {
  const role = requireAccess_(id);
  if (role !== 'admin') {
    const who = currentUserEmail_();
    throw new Error('Administrator access required for this property. You are signed in as ' +
      who + ', which is not an admin for it.');
  }
}

function requireGlobalAdmin_() {
  if (isGlobalAdmin_()) return;
  const who = currentUserEmail_();
  throw new Error(who
    ? ('Global administrator access required. You are signed in as ' + who + '.')
    : ('Global administrator access required, but your account could not be identified.'));
}

/** Client-callable: the properties this user can access, with their role on
 * each, plus whether they're a global admin. Drives the property picker. */
function getBootstrap() {
  const email = currentUserEmail_();
  const globalAdmin = isGlobalAdmin_();
  const registry = loadRegistry_();
  const properties = registry.map(function(p){
    const role = globalAdmin ? 'admin' : roleForProperty_(p.id);
    return role ? { id: p.id, name: p.name, role: role } : null;
  }).filter(Boolean);
  return { email: email, isGlobalAdmin: globalAdmin, properties: properties };
}

/** Admin-only (global). Current global admin list. */
function getGlobalAdmins() {
  requireGlobalAdmin_();
  return loadGlobalAdmins_();
}

/** Admin-only (global). Replace the global admin list wholesale. */
function saveGlobalAdmins(emails) {
  requireGlobalAdmin_();
  const list = Array.isArray(emails)
    ? emails.map(function(e){ return String(e).trim(); }).filter(Boolean) : [];
  if (!list.length) throw new Error('At least one global admin is required.');
  saveGlobalAdmins_(list);
  return list;
}

/** ------------------------------------------------------------------ READ */
/** Everything the page needs for one property, in one round trip. */
function getWineListData(propertyId) {
  const role = requireAccess_(propertyId);
  const ss = getSpreadsheetForProperty_(propertyId);
  const rows = readConfigRows_(ss);
  const sections = readSections_(ss);
  const known = {};
  sections.forEach(function(s){ known[s.id] = true; });
  const wines = readWines_(ss);
  wines.forEach(function(w){
    if (!known[w.section]) w.section = ''; // its section was deleted
    w.costIssue = wineCostIssue_(w);
  });
  return JSON.parse(JSON.stringify({
    wines: wines,
    sections: sections,
    sectionsSaved: String(rows[SECTIONS_SAVED_LABEL] || ''),
    uploads: WL_REPORTS.map(function(r){
      return { key: r.key, label: r.label, last: parseStamp_(rows[UPLOAD_ROW_PREFIX + r.label]) };
    }),
    session: { email: currentUserEmail_(), isAdmin: role === 'admin' },
    settings: role === 'admin' ? readConfigSheet_(ss) : { propertyAdmins: [], propertyUsers: [] }
  }));
}

/** ----------------------------------------------------------------- WRITE */
/**
 * Save edits to list fields. entries: [{ item, fields: { price: 95, ... } }].
 * Only the fields given change. Returns one result per entry, in order; one
 * that fails does not stop the others.
 */
function saveWines(propertyId, entries) {
  requireAccess_(propertyId);
  if (!Array.isArray(entries)) throw new Error('saveWines expects an array.');
  return withLock_(function(){
    const ss = getSpreadsheetForProperty_(propertyId);
    const ids = readSections_(ss).map(function(s){ return s.id; });
    const wines = readWines_(ss), by = {};
    wines.forEach(function(w){ by[wlKey_(w.item)] = w; });
    const who = currentUserEmail_(), at = new Date().toISOString();
    const results = entries.map(function(e){
      try {
        const w = by[wlKey_(e.item)];
        if (!w) throw new Error('This wine was deleted. Refresh the page.');
        Object.assign(w, cleanWineEdit_(e.fields, ids), { editedBy: who, editedAt: at });
        return { item: e.item, ok: true, by: who, at: at, costIssue: wineCostIssue_(w) };
      } catch (err) {
        return { item: e.item, ok: false, error: String(err.message || err) };
      }
    });
    if (results.some(function(r){ return r.ok; })) writeWines_(ss, wines);
    return { results: results };
  });
}

/** Add a wine by hand, for one that is not in R365 yet. Later uploads find it by this item name. */
function addWine(propertyId, item) {
  requireAccess_(propertyId);
  item = wlText_(item);
  if (!item) throw new Error('Enter the item name, as it is (or will be) in R365.');
  return withLock_(function(){
    const ss = getSpreadsheetForProperty_(propertyId);
    const wines = readWines_(ss);
    if (wines.some(function(w){ return wlKey_(w.item) === wlKey_(item); })) throw new Error('"' + item + '" is already in the list.');
    const w = newWine_(item);
    w.editedBy = currentUserEmail_(); w.editedAt = new Date().toISOString();
    wines.push(w);
    writeWines_(ss, wines);
    return w;
  });
}

/** Add a row for another vintage of the same R365 item. Both rows get its cost, count and purchases. */
function addVintage(propertyId, item) {
  requireAccess_(propertyId);
  return withLock_(function(){
    const ss = getSpreadsheetForProperty_(propertyId);
    const wines = readWines_(ss), first = wineNamed_(wines, item);
    const w = anotherVintage_(first, wines);
    w.editedBy = currentUserEmail_(); w.editedAt = new Date().toISOString();
    applyToast_({ wines: [w], updated: 0, unmatched: [], missing: [], warnings: [] }, readToast_(ss));
    wines.splice(wines.indexOf(first) + 1, 0, w);
    writeWines_(ss, wines);
    return Object.assign({ costIssue: wineCostIssue_(w) }, w);
  });
}

/** Someone checked a cost that was called out, and it is right. `cost` is the one they saw. */
function confirmCost(propertyId, item, cost) {
  requireAccess_(propertyId);
  return withLock_(function(){
    const ss = getSpreadsheetForProperty_(propertyId);
    const wines = readWines_(ss), w = wineNamed_(wines, item);
    if (w.cost !== cost) throw new Error('The cost changed since you opened the page. Refresh it and look again.');
    const rows = wines.filter(function(x){ return wlItemKey_(x) === wlItemKey_(w); });
    rows.forEach(function(x){ x.costOk = x.cost; x.costWas = null; });
    writeWines_(ss, wines);
    return rows.map(function(x){ return { item: x.item, costOk: x.costOk, costWas: null, costIssue: wineCostIssue_(x) }; });
  });
}

function wineNamed_(wines, item) {
  const w = wines.filter(function(x){ return wlKey_(x.item) === wlKey_(item); })[0];
  if (!w) throw new Error('This wine was deleted. Refresh the page.');
  return w;
}

/** Every live Toast button, and the likely ones for each wine without a price. */
function getToastSuggestions(propertyId) {
  requireAccess_(propertyId);
  const ss = getSpreadsheetForProperty_(propertyId);
  const buttons = readToast_(ss);
  return {
    suggestions: suggestToastButtons_(readWines_(ss), buttons),
    buttons: buttons.map(function(b){ return { name: b.name, price: b.price }; })
  };
}

/**
 * Link wines to Toast buttons. links: [{ item, button }]; a blank button takes
 * the link away, so the wine is matched by name again. Prices are set at once
 * from the last Toast upload, and later uploads follow the link.
 */
function saveToastLinks(propertyId, links) {
  requireAccess_(propertyId);
  if (!Array.isArray(links)) throw new Error('saveToastLinks expects an array.');
  return withLock_(function(){
    const ss = getSpreadsheetForProperty_(propertyId);
    const buttons = readToast_(ss), known = toastByName_(buttons);
    const wines = readWines_(ss), by = {};
    wines.forEach(function(w){ by[wlKey_(w.item)] = w; });
    const changed = links.map(function(l){
      const w = by[wlKey_(l.item)], name = wlText_(l.button);
      if (!w) throw new Error('"' + l.item + '" was deleted. Refresh the page.');
      if (name && !known[wlKey_(name)]) throw new Error('Toast has no live button named "' + name + '".');
      w.toastName = name ? known[wlKey_(name)][0].name : '';
      w.editedBy = currentUserEmail_(); w.editedAt = new Date().toISOString();
      return w;
    });
    applyToast_({ wines: changed, updated: 0, unmatched: [], missing: [], warnings: [] }, buttons);
    writeWines_(ss, wines);
    return changed.map(function(w){ return { item: w.item, toastName: w.toastName, toastPrice: w.toastPrice, costIssue: wineCostIssue_(w) }; });
  });
}

/** Admin-only (this property). Delete wines for good. One still in R365 comes back as New with the next upload. */
function deleteWines(propertyId, items) {
  requireAdmin_(propertyId);
  const gone = {};
  (Array.isArray(items) ? items : []).forEach(function(i){ gone[wlKey_(i)] = true; });
  return withLock_(function(){
    const ss = getSpreadsheetForProperty_(propertyId);
    const wines = readWines_(ss);
    const keep = wines.filter(function(w){ return !gone[wlKey_(w.item)]; });
    if (keep.length < wines.length) writeWines_(ss, keep);
    return { deleted: wines.length - keep.length };
  });
}

/**
 * Admin-only (this property). Replace the outline, in the order given.
 * `loadedVersion` is the sectionsSaved the page loaded: if someone else saved
 * since, nothing is written, since saving would undo their changes.
 */
function saveSections(propertyId, list, loadedVersion) {
  requireAdmin_(propertyId);
  return withLock_(function(){
    const ss = getSpreadsheetForProperty_(propertyId);
    if (String(readConfigRows_(ss)[SECTIONS_SAVED_LABEL] || '') !== String(loadedVersion || '')) {
      throw new Error('Someone else changed the sections after you opened them. Refresh the page, then make your changes again.');
    }
    const clean = cleanSections_(list, readSections_(ss), newSectionId_);
    writeSections_(ss, clean);
    return { sections: clean, sectionsSaved: String(readConfigRows_(ss)[SECTIONS_SAVED_LABEL]) };
  });
}

/** --------------------------------------------------------------- SETTINGS */
/** Admin-only (this property). Its admins and users. */
function getSettings(propertyId) {
  requireAdmin_(propertyId);
  return readConfigSheet_(getSpreadsheetForProperty_(propertyId));
}

/** Admin-only (this property). Either list may be empty: global admins always have access. */
function saveSettings(propertyId, payload) {
  requireAdmin_(propertyId);
  if (!payload || typeof payload !== 'object') throw new Error('saveSettings: invalid payload.');
  return withLock_(function(){
    const changes = {};
    CONFIG_ROWS.forEach(function(r){
      changes[r.label] = (Array.isArray(payload[r.key]) ? payload[r.key] : [])
        .map(function(e){ return String(e).trim(); }).filter(Boolean).join(', ');
    });
    writeConfigRows_(getSpreadsheetForProperty_(propertyId), changes);
    return getSettings(propertyId);
  });
}

/** ---------------------------------------------------- PROPERTY MANAGEMENT
 * Ordinary top-level functions with no UI: run them from the Apps Script
 * editor's Run menu to add, adopt, or remove a property.
 */

/** Add any of the app's sheets a workbook does not have. Leaves everything else alone. */
function buildPropertyWorkbook_(ss) {
  if (!ss.getSheetByName(CONFIG.WINES)) writeWines_(ss, []);
  if (!ss.getSheetByName(CONFIG.SECTIONS)) writeTable_(ss, CONFIG.SECTIONS, SECTION_COLUMNS, []);
  ensureConfigSheet_(ss);
  const stray = ss.getSheetByName('Sheet1');
  if (stray && !stray.getLastRow()) ss.deleteSheet(stray);
}

/** Create a brand-new workbook for a property, fully initialized, and
 * register it. Run from Editor → Run → addProperty (edit the name first). */
function addProperty(name="Maximon") {
  name = String(name || '').trim();
  if (!name) throw new Error('addProperty: name is required.');
  
  // 1. Create the spreadsheet (this defaults to the root directory)
  const ss = SpreadsheetApp.create(name);
  
  // 2. Move the new spreadsheet to the same folder as this script
  const scriptId = ScriptApp.getScriptId();
  const scriptFile = DriveApp.getFileById(scriptId);
  const parents = scriptFile.getParents();
  
  if (parents.hasNext()) {
    const scriptFolder = parents.next();
    const ssFile = DriveApp.getFileById(ss.getId());
    ssFile.moveTo(scriptFolder);
  }
  
  // 3. Continue with the rest of your original logic
  buildPropertyWorkbook_(ss);
  
  const id = newPropertyId_(name);
  const registry = loadRegistry_();
  registry.push({ id: id, name: name, spreadsheetId: ss.getId() });
  saveRegistry_(registry);
  
  const result = { id: id, name: name, spreadsheetId: ss.getId(), url: ss.getUrl() };
  Logger.log('Property added: ' + JSON.stringify(result));
  return result;
}

/** Adopt an existing spreadsheet as a property (initializing any missing
 * sheets) and register it. Run from Editor → Run → addExistingProperty. */
function addExistingProperty(name, spreadsheetId) {
  name = String(name || '').trim();
  spreadsheetId = String(spreadsheetId || '').trim();
  if (!name) throw new Error('addExistingProperty: name is required.');
  if (!spreadsheetId) throw new Error('addExistingProperty: spreadsheetId is required.');
  const ss = SpreadsheetApp.openById(spreadsheetId);
  buildPropertyWorkbook_(ss);
  const id = newPropertyId_(name);
  const registry = loadRegistry_();
  registry.push({ id: id, name: name, spreadsheetId: spreadsheetId });
  saveRegistry_(registry);
  const result = { id: id, name: name, spreadsheetId: spreadsheetId, url: ss.getUrl() };
  Logger.log('Property registered: ' + JSON.stringify(result));
  return result;
}

/** Unregister a property. Does NOT delete or trash the workbook — it's left
 * fully intact and can be re-adopted later with addExistingProperty. Run
 * from Editor → Run → removeProperty (edit the id first; see listProperties). */
function removeProperty(id) {
  const registry = loadRegistry_();
  const next = registry.filter(function(p){ return p.id !== id; });
  if (next.length === registry.length) throw new Error('Unknown property: "' + id + '".');
  saveRegistry_(next);
  const msg = 'Removed "' + id + '" from the registry. The workbook itself was not ' +
    'deleted or trashed — only unregistered. Re-add it later with addExistingProperty if needed.';
  Logger.log(msg);
  return { removed: id, note: msg };
}

/** List every registered property. Run from Editor → Run → listProperties
 * (view results via View → Logs, or the Executions panel). */
function listProperties() {
  const list = loadRegistry_();
  Logger.log(JSON.stringify(list, null, 2));
  return list;
}
