/*******************************************************************************
 * Code.gs — P&L Tracker web app (backend)
 *
 * ARCHITECTURE
 *   A STANDALONE Apps Script project, like inventory_audit and payroll_audit,
 *   served through HtmlService so it can be embedded in Google Sites. Unlike
 *   those two apps there is ONE data workbook for the whole portfolio, because
 *   one manager looks at every property side by side and a single R365 export
 *   covers all of them. Its ID is kept in Script Properties (run setup() once).
 *
 *   Files:
 *     Parse.gs     reads R365 P&L CSV exports (monthly side-by-side, trailing 12)
 *     Budget.gs    reads the annual budget workbook (Google Sheet or .xlsx)
 *     Store.gs     sheet layouts; parsed upload ⇄ sheet rows ⇄ in-memory store
 *     Analysis.gs  period report, flags, portfolio, trends
 *     Review.gs    budget review
 *     InventoryRules.gs  reads the inventory count export and picks what to
 *                  question (the same file as inventory_audit's)
 *     InventoryCheck.gs  the regional inventory check: summary, report rows
 *     Import.gs    upload endpoints (preview, then save)
 *     InventoryApi.gs  inventory endpoints (upload, dashboard, report)
 *     Labor.gs     the weekly sales and labor review: reads R365's Labor Actual
 *                  vs Scheduled export, dashboard rows, the week report
 *     LaborApi.gs  labor endpoints (upload, dashboard, week report, job codes)
 *     MenuAudit.gs the beverage menu audit: reads R365 inventory, Toast and
 *                  R365 menu item exports, the liquor cost guidelines, change
 *                  call-outs, the checks, the import files
 *     MenuAuditApi.gs  menu audit endpoints (data set, guidelines, report)
 *     Code.gs      this file: setup, access, settings, read endpoints
 *   Parse/Budget/Store/Analysis/Review/InventoryRules/InventoryCheck/Labor/MenuAudit use no
 *   Apps Script services,
 *   so tests/ runs them in Node against sample exports. Index.html is the
 *   page shell; each tab is a <Tab>View.html template and a <Tab>Script.html
 *   mixin (Pnl, Budget, Upload, Inventory, Labor), plus SettingsView.html and
 *   QuestionsScript.html, all pulled in with include().
 *
 * ACCESS
 *   Global admins (Script Properties, same list mechanism as the sibling
 *   apps) can upload, tag, write notes and change settings. Viewers (listed
 *   in the data workbook's _Config sheet) can see everything read-only.
 *   Inventory reviewers (also in _Config) can upload inventory counts for
 *   the regional check. A reviewer who is not also a viewer gets the
 *   'inventory' role: the Inventory tab only, with no P&L figures.
 ******************************************************************************/

const DATA_SS_KEY = 'PNL_DATA_SPREADSHEET_ID';
const GLOBAL_ADMIN_KEY = 'GLOBAL_ADMIN_EMAILS';
const DEFAULT_GLOBAL_ADMINS = ['robert.stevenson@atlasrestaurantgroup.com'];

/** Columns kept as plain text so Sheets never turns '2026-10' or '7312.1' into a date or number. */
const TEXT_COLUMNS = { actuals: [1, 2, 3, 10], detail: [1, 2, 3, 4], budget: [2, 4], tags: [1, 2, 3], uploads: [1],
  invChecks: [1, 2, 3, 4, 5, 6, 7, 18], invFlags: [1, 2, 3, 4, 5, 6, 16, 17, 18],
  laborWeeks: [1, 2, 3, 4, 5, 16, 17, 18, 19], laborJobs: [1, 2, 3], laborItems: [1, 2, 3, 4, 5, 6, 11],
  bevItems: [1, 2, 3, 6, 7, 8], bevToast: [1, 2, 3, 5], bevMenu: [1, 2, 3, 4, 5, 6], bevGuide: [1, 2, 3],
  bevParts: [1, 2, 3, 4, 5, 7, 8], bevChanges: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], bevRequests: [1, 2, 3, 4, 5, 7, 8, 9, 10, 11],
  bevMatches: [1, 2, 3, 4, 5, 6] };

const CONFIG_SHEET_NAME = '_Config';
const CONFIG_ROWS = [
  { key: 'viewers', label: 'Viewers', type: 'list' },
  { key: 'properties', label: 'Properties', type: 'json' },
  { key: 'rules', label: 'Flag Rules', type: 'json' },
  { key: 'inventory', label: 'Inventory', type: 'json' },
  { key: 'labor', label: 'Labor', type: 'json' }
];

/** ------------------------------------------------------------ WEB APP ENTRY */
function doGet() {
  return HtmlService.createTemplateFromFile('Index').evaluate()
    .setTitle('P&L Tracker')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Index.html pulls in each tab's view and script with <?!= include('…') ?>. */
function include(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

/** ------------------------------------------------------------------ SETUP
 * Run once from the Apps Script editor (Run → setup). Creates the data
 * workbook next to this script and remembers its ID. Safe to re-run: if a
 * workbook is already configured it is only checked for missing sheets.
 */
function setup() {
  const existing = scriptProps_().getProperty(DATA_SS_KEY);
  if (existing) {
    const ss = SpreadsheetApp.openById(existing);
    buildDataWorkbook_(ss);
    Logger.log('Already set up: ' + ss.getUrl());
    return { spreadsheetId: existing, url: ss.getUrl() };
  }
  const ss = SpreadsheetApp.create('P&L Tracker Data');
  try {
    const parents = DriveApp.getFileById(ScriptApp.getScriptId()).getParents();
    if (parents.hasNext()) DriveApp.getFileById(ss.getId()).moveTo(parents.next());
  } catch (e) { /* the script may not live in a folder; leave the workbook in My Drive */ }
  buildDataWorkbook_(ss);
  scriptProps_().setProperty(DATA_SS_KEY, ss.getId());
  Logger.log('Created data workbook: ' + ss.getUrl());
  return { spreadsheetId: ss.getId(), url: ss.getUrl() };
}

/** Use an existing workbook as the data store (Run → useExistingWorkbook after editing the ID). */
function useExistingWorkbook(spreadsheetId) {
  spreadsheetId = String(spreadsheetId || '').trim();
  if (!spreadsheetId) throw new Error('useExistingWorkbook: spreadsheetId is required.');
  const ss = SpreadsheetApp.openById(spreadsheetId);
  buildDataWorkbook_(ss);
  scriptProps_().setProperty(DATA_SS_KEY, spreadsheetId);
  Logger.log('Using data workbook: ' + ss.getUrl());
  return { spreadsheetId: spreadsheetId, url: ss.getUrl() };
}

function buildDataWorkbook_(ss) {
  Object.keys(SHEETS).forEach(function (k) { ensureDataSheet_(ss, k); });
  ensureConfigSheet_(ss);
  const stray = ss.getSheetByName('Sheet1');
  if (stray && ss.getSheets().length > 1) ss.deleteSheet(stray);
}

/** ---------------------------------------------------------- GLOBAL STORE */
function scriptProps_() { return PropertiesService.getScriptProperties(); }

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

function dataSpreadsheet_() {
  const id = scriptProps_().getProperty(DATA_SS_KEY);
  if (!id) throw new Error('The P&L Tracker has not been set up yet. In the Apps Script editor, run setup() once.');
  return SpreadsheetApp.openById(id);
}

/** ------------------------------------------------------------ DATA SHEETS */
function ensureDataSheet_(ss, key) {
  const def = SHEETS[key];
  let sheet = ss.getSheetByName(def.name);
  if (!sheet) {
    sheet = ss.insertSheet(def.name);
    sheet.getRange(1, 1, 1, def.headers.length).setValues([def.headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  (TEXT_COLUMNS[key] || []).forEach(function (c) {
    sheet.getRange(1, c, sheet.getMaxRows(), 1).setNumberFormat('@');
  });
  return sheet;
}

function readDataRows_(ss, key) {
  const def = SHEETS[key];
  const sheet = ss.getSheetByName(def.name);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, def.headers.length).getValues()
    .filter(function (r) { return r.some(function (v) { return v !== '' && v != null; }); });
}

/** Replace every data row of a sheet (header kept). */
function writeDataRows_(ss, key, rows) {
  const def = SHEETS[key];
  const sheet = ensureDataSheet_(ss, key);
  const last = sheet.getLastRow();
  if (last > 1) sheet.getRange(2, 1, last - 1, def.headers.length).clearContent();
  if (!rows.length) return;
  if (sheet.getMaxRows() < rows.length + 1) sheet.insertRowsAfter(sheet.getMaxRows(), rows.length + 1 - sheet.getMaxRows());
  (TEXT_COLUMNS[key] || []).forEach(function (c) {
    sheet.getRange(1, c, sheet.getMaxRows(), 1).setNumberFormat('@');
  });
  sheet.getRange(2, 1, rows.length, def.headers.length).setValues(rows.map(function (r) {
    return r.map(function (v) { return v == null ? '' : v; });
  }));
}

function appendDataRow_(ss, key, row) {
  const sheet = ensureDataSheet_(ss, key);
  sheet.appendRow(row);
}

/** Add rows below the last data row, without rewriting the rest of the sheet. */
function appendDataRows_(ss, key, rows) {
  if (!rows.length) return;
  const def = SHEETS[key];
  const sheet = ensureDataSheet_(ss, key);
  const start = Math.max(sheet.getLastRow(), 1) + 1;
  if (sheet.getMaxRows() < start + rows.length - 1) sheet.insertRowsAfter(sheet.getMaxRows(), start + rows.length - 1 - sheet.getMaxRows());
  sheet.getRange(start, 1, rows.length, def.headers.length).setValues(rows.map(function (r) {
    return r.map(function (v) { return v == null ? '' : v; });
  }));
}

/** --------------------------------------------------------------- _CONFIG */
function defaultConfig_() {
  return { viewers: [], properties: [], rules: JSON.parse(JSON.stringify(DEFAULT_RULES)), inventory: defaultInventoryConfig_(),
    labor: defaultLaborConfig_() };
}
/** locations: export location name → property code; jobs: job code (lower case) → FOH | BOH | MGMT | NONE. */
function defaultLaborConfig_() {
  return { locations: {}, jobs: {} };
}
function defaultInventoryConfig_() {
  return { reviewers: [] };
}

function ensureConfigSheet_(ss) {
  let sheet = ss.getSheetByName(CONFIG_SHEET_NAME);
  if (sheet) return sheet;
  sheet = ss.insertSheet(CONFIG_SHEET_NAME);
  sheet.getRange(1, 1, 1, 2).setValues([['Setting', 'Value']]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  const d = defaultConfig_();
  sheet.getRange(2, 1, CONFIG_ROWS.length, 2).setValues(CONFIG_ROWS.map(function (r) {
    return [r.label, serializeConfig_(r, d[r.key])];
  }));
  sheet.hideSheet();
  return sheet;
}

function serializeConfig_(rowDef, value) {
  if (rowDef.type === 'list') return (value || []).join(', ');
  return JSON.stringify(value == null ? null : value);
}

function readConfig_(ss) {
  const sheet = ensureConfigSheet_(ss);
  const vals = sheet.getRange(2, 1, Math.max(sheet.getLastRow() - 1, 1), 2).getValues();
  const byLabel = {};
  vals.forEach(function (r) { if (String(r[0]).trim()) byLabel[String(r[0]).trim()] = r[1]; });
  const d = defaultConfig_();
  const out = {};
  CONFIG_ROWS.forEach(function (r) {
    const raw = byLabel[r.label];
    if (r.type === 'list') {
      out[r.key] = raw == null || String(raw).trim() === '' ? d[r.key]
        : String(raw).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    } else {
      try { out[r.key] = raw == null || raw === '' ? d[r.key] : (JSON.parse(raw) || d[r.key]); }
      catch (e) { out[r.key] = d[r.key]; }
    }
  });
  out.rules = Object.assign({}, DEFAULT_RULES, out.rules || {});
  const inv = out.inventory && typeof out.inventory === 'object' ? out.inventory : {};
  out.inventory = {
    reviewers: Array.isArray(inv.reviewers) ? inv.reviewers.map(String).filter(Boolean) : []
  };
  const lab = out.labor && typeof out.labor === 'object' ? out.labor : {};
  const obj = function (v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
  out.labor = { locations: obj(lab.locations), jobs: obj(lab.jobs) };
  return out;
}

function writeConfig_(ss, config) {
  const sheet = ensureConfigSheet_(ss);
  sheet.getRange(2, 1, CONFIG_ROWS.length, 2).setValues(CONFIG_ROWS.map(function (r) {
    return [r.label, serializeConfig_(r, config[r.key])];
  }));
}

/** ------------------------------------------------------------ ACCESS */
function currentUserEmail_() {
  try { return Session.getActiveUser().getEmail() || ''; } catch (e) { return ''; }
}
function isGlobalAdmin_() {
  const email = currentUserEmail_().toLowerCase();
  if (!email) return false;
  return loadGlobalAdmins_().map(function (e) { return String(e).toLowerCase(); }).indexOf(email) !== -1;
}
/** 'admin' | 'viewer' | 'inventory' (inventory reviewer only) | null */
function roleOf_(ss) {
  if (isGlobalAdmin_()) return 'admin';
  const email = currentUserEmail_().toLowerCase();
  if (!email) return null;
  const config = readConfig_(ss);
  const lower = function (list) { return list.map(function (e) { return String(e).toLowerCase(); }); };
  if (lower(config.viewers).indexOf(email) !== -1) return 'viewer';
  return lower(config.inventory.reviewers).indexOf(email) !== -1 ? 'inventory' : null;
}
/** May this account upload inventory counts for the regional check? */
function canEditInventory_(ss, role) {
  if (role === 'admin' || role === 'inventory') return true;
  if (role !== 'viewer') return false;
  const email = currentUserEmail_().toLowerCase();
  return readConfig_(ss).inventory.reviewers.some(function (e) { return String(e).toLowerCase() === email; });
}
function noAccessError_() {
  const who = currentUserEmail_();
  return new Error(who ? 'You do not have access to the P&L Tracker. You are signed in as ' + who + '.'
    : 'Access denied — your account could not be identified.');
}
/** Admins and viewers: everything except the inventory-only role. */
function requireViewer_(ss) {
  const role = roleOf_(ss);
  if (!role) throw noAccessError_();
  if (role === 'inventory') throw new Error('Your account can use the Inventory tab only. You are signed in as ' + currentUserEmail_() + '.');
  return role;
}
function requireAdmin_(ss) {
  if (requireViewer_(ss) !== 'admin') {
    throw new Error('Only an administrator can do this. You are signed in as ' + currentUserEmail_() + '.');
  }
}

/** ---------------------------------------------------------- STORE LOADING */
function loadStore_(ss, options) {
  options = options || {};
  const config = readConfig_(ss);
  return rowsToStore_({
    actuals: readDataRows_(ss, 'actuals'),
    detail: options.skipDetail ? [] : readDataRows_(ss, 'detail'),
    budget: readDataRows_(ss, 'budget'),
    tags: readDataRows_(ss, 'tags')
  }, JSON.parse(JSON.stringify(config.properties || [])), config.rules);
}

/** google.script.run cannot carry Dates, NaN or Infinity; send plain JSON. */
function safe_(obj) {
  return JSON.parse(JSON.stringify(obj, function (k, v) {
    if (typeof v === 'number' && !isFinite(v)) return null;
    return v;
  }));
}

/** ------------------------------------------------------- READ ENDPOINTS */

/** Who is signed in, what is on file, and the newest month to open on. */
function getBootstrap() {
  const email = currentUserEmail_();
  let ss;
  try { ss = dataSpreadsheet_(); }
  catch (e) { return safe_({ email: email, configured: false, role: isGlobalAdmin_() ? 'admin' : null, error: e.message }); }
  const role = roleOf_(ss);
  if (!role) return safe_({ email: email, configured: true, role: null });
  const config = readConfig_(ss);
  if (role === 'inventory') {
    return safe_({ email: email, configured: true, role: role, isAdmin: false, canEditInventory: true, inventoryOnly: true,
      properties: inventoryProperties_(ss, config), months: {}, latestPeriod: null, budgets: [], rules: config.rules,
      spreadsheetUrl: null, today: today_() });
  }
  const store = loadStore_(ss, { skipDetail: true });

  const months = {};
  let latest = null;
  Object.keys(store.actuals).forEach(function (code) {
    months[code] = Object.keys(store.actuals[code]).sort().map(function (p) {
      if (!latest || p > latest) latest = p;
      return { period: p, stage: store.actuals[code][p].stage, asOf: store.actuals[code][p].asOf };
    });
  });
  const budgets = [];
  Object.keys(store.budgets).forEach(function (code) {
    Object.keys(store.budgets[code]).forEach(function (y) {
      const meta = store.budgets[code][y].meta || {};
      budgets.push({ property: code, year: Number(y), status: budgetStatus_(Number(y), today_()),
        uploadedAt: meta.at || null, uploadedBy: meta.by || null });
    });
  });
  return safe_({
    email: email, configured: true, role: role, isAdmin: role === 'admin',
    properties: store.properties, months: months, latestPeriod: latest, budgets: budgets,
    rules: config.rules, spreadsheetUrl: role === 'admin' ? ss.getUrl() : null, today: today_(),
    canEditInventory: canEditInventory_(ss, role), inventoryOnly: false
  });
}

/** Today in the script's time zone, 'YYYY-MM-DD'. Budgets turn approved on 1 January of their year. */
function today_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

/** A property's budget for a year against last year's actuals and last year's budget. */
function getBudgetReview(property, year) {
  const ss = dataSpreadsheet_();
  requireViewer_(ss);
  return safe_(buildBudgetReview_(loadStore_(ss), String(property), Number(year), today_()));
}

/** All properties for one month, or the quarter / year to date that month falls in. */
function getPortfolio(period, grouping) {
  const ss = dataSpreadsheet_();
  requireViewer_(ss);
  return safe_(buildPortfolio_(loadStore_(ss), String(period), String(grouping || 'month')));
}

/** The period report for one property: a month, or the quarter / year to date that month falls in. */
function getPeriodReport(property, period, grouping) {
  const ss = dataSpreadsheet_();
  requireViewer_(ss);
  return safe_(buildGroupedReport_(loadStore_(ss), String(property), String(period), String(grouping || 'month')));
}

/** Monthly series for a property (or 'ALL') and several lines or ratios. */
function getTrends(property, keys, endPeriod, months) {
  const ss = dataSpreadsheet_();
  requireViewer_(ss);
  const store = loadStore_(ss, { skipDetail: true });
  const list = Array.isArray(keys) ? keys : [keys];
  return safe_(list.map(function (k) { return buildTrend_(store, String(property), String(k), String(endPeriod), Number(months) || 24); }));
}

/** ------------------------------------------------------ ADMIN WRITES */

/** Save the manager's note for a property-month (empty text removes it). */
function saveNote(property, period, text) {
  const ss = dataSpreadsheet_();
  requireAdmin_(ss);
  return upsertTag_(ss, String(period), String(property), NOTE_KEY, '', String(text || ''));
}

/** Tag (or untag) a line in a month as timing / accrual, with an optional note. */
function saveTag(property, period, key, isTiming, note) {
  const ss = dataSpreadsheet_();
  requireAdmin_(ss);
  return upsertTag_(ss, String(period), String(property), String(key), isTiming ? 'timing' : '', String(note || ''));
}

function upsertTag_(ss, period, property, key, tag, note) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const rows = readDataRows_(ss, 'tags').filter(function (r) {
      return !(periodText_(r[0]) === period && String(r[1]) === property && String(r[2]) === key);
    });
    if (tag || note) rows.push([period, property, key, tag, note, currentUserEmail_(), new Date().toISOString()]);
    writeDataRows_(ss, 'tags', rows);
    return { saved: true };
  } finally {
    lock.releaseLock();
  }
}

/** Delete one property-month from Actuals and Detail. */
function removeMonth(property, period) {
  const ss = dataSpreadsheet_();
  requireAdmin_(ss);
  const months = [{ property: String(property), period: String(period) }];
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    writeDataRows_(ss, 'actuals', withoutMonths_(readDataRows_(ss, 'actuals'), months));
    writeDataRows_(ss, 'detail', withoutMonths_(readDataRows_(ss, 'detail'), months));
    return { removed: true };
  } finally {
    lock.releaseLock();
  }
}

/** Delete one property's budget for a year. */
function removeBudget(property, year) {
  const ss = dataSpreadsheet_();
  requireAdmin_(ss);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    writeDataRows_(ss, 'budget', readDataRows_(ss, 'budget').filter(function (r) {
      return !(Number(r[0]) === Number(year) && String(r[1]) === String(property));
    }));
    return { removed: true };
  } finally {
    lock.releaseLock();
  }
}

/** ------------------------------------------------------------- SETTINGS */
function getSettings() {
  const ss = dataSpreadsheet_();
  requireAdmin_(ss);
  const config = readConfig_(ss);
  const store = loadStore_(ss, { skipDetail: true });
  config.properties = store.properties; // includes properties seen only in data
  return safe_(config);
}

/** Replace viewers, property names/active flags, and the flag rule numbers. */
function saveSettings(payload) {
  const ss = dataSpreadsheet_();
  requireAdmin_(ss);
  if (!payload || typeof payload !== 'object') throw new Error('saveSettings: invalid payload.');
  const config = readConfig_(ss);
  if (Array.isArray(payload.viewers)) {
    config.viewers = payload.viewers.map(function (e) { return String(e).trim(); }).filter(Boolean);
  }
  if (Array.isArray(payload.properties)) {
    config.properties = payload.properties.map(function (p) {
      return { code: String(p.code).trim(), name: String(p.name || p.code).trim(), active: p.active !== false };
    }).filter(function (p) { return p.code; });
  }
  if (payload.rules && typeof payload.rules === 'object') {
    const r = payload.rules;
    const num = function (v, min, max, dflt) { const n = Number(v); return isFinite(n) && n >= min && n <= max ? n : dflt; };
    config.rules = Object.assign({}, config.rules, {
      minDollar: num(r.minDollar, 0, 1e7, config.rules.minDollar),
      minPct: num(r.minPct, 0, 10, config.rules.minPct),
      driverMin: num(r.driverMin, 0, 1e7, config.rules.driverMin),
      mtdPctPoints: num(r.mtdPctPoints, 0, 100, config.rules.mtdPctPoints),
      settleDays: Math.round(num(r.settleDays, 0, 60, config.rules.settleDays))
    });
  }
  if (payload.inventory && typeof payload.inventory === 'object') {
    const inv = payload.inventory;
    const reviewers = Array.isArray(inv.reviewers) ? inv.reviewers.map(function (e) { return String(e).trim(); }).filter(Boolean) : config.inventory.reviewers;
    config.inventory = { reviewers: reviewers };
  }
  writeConfig_(ss, config);
  return getSettings();
}

/** Registers properties found in an upload that are not configured yet. */
function registerProperties_(ss, found) {
  const config = readConfig_(ss);
  const known = {};
  config.properties.forEach(function (p) { known[p.code] = p; });
  let changed = false;
  found.forEach(function (f) {
    if (!known[f.code]) { config.properties.push({ code: f.code, name: f.name, active: true }); known[f.code] = true; changed = true; }
  });
  if (changed) {
    config.properties.sort(function (a, b) { return a.name.localeCompare(b.name); });
    writeConfig_(ss, config);
  }
}

function getGlobalAdmins() {
  if (!isGlobalAdmin_()) throw new Error('Only a global administrator can see this list.');
  return loadGlobalAdmins_();
}

function saveGlobalAdmins(emails) {
  if (!isGlobalAdmin_()) throw new Error('Only a global administrator can change this list.');
  const list = Array.isArray(emails) ? emails.map(function (e) { return String(e).trim(); }).filter(Boolean) : [];
  if (!list.length) throw new Error('At least one global admin is required.');
  scriptProps_().setProperty(GLOBAL_ADMIN_KEY, JSON.stringify(list));
  return list;
}
