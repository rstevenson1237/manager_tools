/*******************************************************************************
 * MenuAuditApi.gs — the beverage menu audit's endpoints. The logic is in
 * MenuAudit.gs; this file reads and writes Bev Audit (one row per beverage
 * inventory item per property), Bev Guidelines and Bev Requests.
 *
 * WHO CAN DO WHAT (the audit is run at regional level)
 *   read      admins, viewers, inventory reviewers
 *   change    admins and inventory reviewers: upload, set a flag by hand,
 *             edit the guidelines, keep the requests
 *
 * UPLOADS. The inventory replaces the property's list (items still stocked
 * keep their flags). The Toast and R365 menu item exports only set the flags
 * on that list; neither file is kept. Each upload adds one row to Uploads,
 * which is where the date of each part is read from.
 ******************************************************************************/

/** ------------------------------------------------------------- access */
function menuAccess_(ss) {
  const role = roleOf_(ss);
  if (!role) throw noAccessError_();
  return { role: role, canEdit: canEditInventory_(ss, role) };
}
function requireMenuEditor_(ss) {
  const a = menuAccess_(ss);
  if (!a.canEdit) throw new Error('Only an administrator or an inventory reviewer can change the menu audit data. You are signed in as ' + currentUserEmail_() + '.');
  return a;
}
function menuProperty_(property) {
  const p = String(property || '').trim();
  if (!p) throw new Error('Choose the property.');
  return p;
}

/** ------------------------------------------------------------- reading */
function readMenuItems_(ss, property) {
  return readDataRows_(ss, 'bevAudit').filter(function (r) { return String(r[0]) === property; }).map(maItemFromRow_);
}
function writeMenuItems_(ss, property, items) {
  writeDataRows_(ss, 'bevAudit', readDataRows_(ss, 'bevAudit').filter(function (r) { return String(r[0]) !== property; })
    .concat(items.map(function (i) { return maItemRow_(property, i); })));
}
function readMenuGuidelines_(ss, property) {
  return maGuidelinesFromRows_(readDataRows_(ss, 'bevGuide').filter(function (r) { return String(r[0]) === property; }));
}
const MA_UPLOAD_FORMAT = 'menu audit: ';
/** One row in Uploads for each menu audit upload or guideline save. */
function logMenuUpload_(ss, fileName, part, property, rows, summary) {
  const id = Utilities.getUuid().slice(0, 8);
  appendDataRow_(ss, 'uploads', [id, new Date().toISOString(), currentUserEmail_(), String(fileName || ''), MA_UPLOAD_FORMAT + part, '', '', property, rows, summary || '']);
  return id;
}
/** The latest upload of each part, from Uploads: { 'property|part': { file, at, by, rows, summary } }. */
function readMenuParts_(ss) {
  const out = {};
  readDataRows_(ss, 'uploads').forEach(function (r) {
    const fmt = String(r[4]);
    if (fmt.indexOf(MA_UPLOAD_FORMAT) !== 0) return;
    const part = fmt.slice(MA_UPLOAD_FORMAT.length), k = String(r[7]) + '|' + part;
    const at = String(r[1]);
    if (!out[k] || at > out[k].at) out[k] = { file: String(r[3]), at: at, by: String(r[2]), rows: Number(r[8]) || 0, summary: String(r[9]) };
  });
  return out;
}
function menuPartsOf_(parts, property) {
  const mine = {};
  MA_PARTS.forEach(function (p) { mine[p] = parts[property + '|' + p] || null; });
  return mine;
}
function readMenuRequests_(ss, property) {
  return readDataRows_(ss, 'bevRequests').map(maRequestFromRow_).filter(function (q) { return !property || q.property === property; });
}

/** Properties: configured ones plus any with menu audit items. */
function menuProperties_(ss, config) {
  const list = (config.properties || []).map(function (p) { return { code: p.code, name: p.name, active: p.active !== false }; });
  const known = {};
  list.forEach(function (p) { known[p.code] = true; });
  readDataRows_(ss, 'bevAudit').forEach(function (r) {
    const c = String(r[0]);
    if (!known[c]) { list.push({ code: c, name: c, active: true }); known[c] = true; }
  });
  return list.sort(function (a, b) { return a.name.localeCompare(b.name); });
}

/** ------------------------------------------------------------- home */

/** Every property, with the date of each part, its counts and its open requests. */
function getMenuAuditHome() {
  const ss = dataSpreadsheet_();
  const access = menuAccess_(ss);
  const config = readConfig_(ss);
  const parts = readMenuParts_(ss);
  const requests = readMenuRequests_(ss, null);
  const counts = {};
  readDataRows_(ss, 'bevAudit').map(function (r) { return [String(r[0]), maItemFromRow_(r)]; }).forEach(function (x) {
    const c = counts[x[0]] = counts[x[0]] || { items: 0, toastOk: 0, linked: 0 };
    c.items++;
    if (x[1].toast === MA_OK) c.toastOk++;
    if (x[1].recipe === MA_YES) c.linked++;
  });
  const props = menuProperties_(ss, config).map(function (p) {
    return Object.assign({}, p, { parts: menuPartsOf_(parts, p.code), counts: counts[p.code] || { items: 0, toastOk: 0, linked: 0 },
      openRequests: requests.filter(function (q) { return q.property === p.code && q.status !== 'Declined' && q.status !== 'Done'; }).length });
  });
  return safe_({ canEdit: access.canEdit, isAdmin: access.role === 'admin', properties: props, partLabels: MA_PART_LABELS });
}

/** ------------------------------------------------------------- uploads */

/** Read a CSV, work out which upload it is, and what it would do to the list on file. Writes nothing. */
function menuUploadPlan_(ss, csvText, property) {
  const rows = Utilities.parseCsv(String(csvText || '').replace(/^﻿/, ''));
  const part = maDetectPart_(rows);
  if (!part) throw new Error('Not recognised. Upload the R365 inventory export (Variance Details), the Toast Menu Item Export, or the R365 Menu Items export.');
  const guidelines = readMenuGuidelines_(ss, property) || maDefaultGuidelines_();
  const onFile = readMenuItems_(ss, property);
  const plan = { part: part, onFile: onFile.length, warnings: [], guidelines: guidelines };
  if (part === 'inventory') {
    const p = maParseInventory_(rows);
    const r = maApplyInventory_(onFile, p.items);
    return Object.assign(plan, { items: r.items, warnings: p.warnings, rows: r.items.length,
      summary: { added: r.added, dropped: r.dropped, kept: r.kept, skipped: p.skipped } });
  }
  if (!onFile.length) {
    return Object.assign(plan, { items: null, rows: 0, summary: {},
      warnings: ['No inventory on file for this property yet: save the inventory export first (when it is in the same batch, it is saved first). This file is checked against it.'] });
  }
  if (part === 'toast') {
    const p = maParseToast_(rows);
    const r = maApplyToast_(onFile, p.items);
    return Object.assign(plan, { items: r.items, warnings: p.warnings, rows: r.items.length,
      summary: { ok: r.ok, update: r.update, changed: r.changed, live: p.items.length, archived: p.archived, modifiers: p.modifiers } });
  }
  const p = maParseMenu_(rows, guidelines.settings.r365Prefix);
  const r = maApplyRecipes_(onFile, p.recipes);
  return Object.assign(plan, { items: r.items, warnings: p.warnings, rows: r.items.length, prefix: p.prefix,
    summary: { linked: r.linked, unlinked: r.unlinked, changed: r.changed, prefix: p.prefix } });
}
function menuSummaryText_(plan) {
  const s = plan.summary;
  if (plan.part === 'inventory') return s.added.length + ' new, ' + s.dropped.length + ' no longer stocked';
  if (plan.part === 'toast') return s.ok + ' in Toast, ' + s.update.length + ' need updating';
  return s.linked + ' linked, ' + s.unlinked.length + ' need linking';
}
const MA_PREVIEW_NAMES = 200;

/** Editors. What a file is and what it would change. */
function previewMenuUpload(csvText, fileName, property) {
  const ss = dataSpreadsheet_();
  requireMenuEditor_(ss);
  property = menuProperty_(property);
  const plan = menuUploadPlan_(ss, csvText, property);
  const s = Object.assign({}, plan.summary);
  ['added', 'dropped', 'update', 'unlinked'].forEach(function (k) {
    if (!s[k]) return;
    s[k + 'Count'] = s[k].length;
    s[k] = s[k].slice(0, MA_PREVIEW_NAMES);
  });
  const onFile = menuPartsOf_(readMenuParts_(ss), property)[plan.part];
  return safe_({ fileName: String(fileName || ''), part: plan.part, partLabel: MA_PART_LABELS[plan.part], rows: plan.rows, ready: !!plan.items,
    warnings: plan.warnings, summary: s, before: plan.onFile, onFile: onFile ? { at: onFile.at, by: onFile.by, file: onFile.file } : null });
}

/** Editors. Apply the file to the property's list. */
function commitMenuUpload(csvText, fileName, property) {
  const ss = dataSpreadsheet_();
  requireMenuEditor_(ss);
  property = menuProperty_(property);
  const lock = LockService.getScriptLock();
  try { lock.waitLock(30000); }
  catch (e) { throw new Error('Another upload is being saved. Try again in a moment.'); }
  try {
    const plan = menuUploadPlan_(ss, csvText, property);
    if (!plan.items) throw new Error(plan.warnings[0]);
    writeMenuItems_(ss, property, plan.items);
    // The R365 prefix is needed for the menu item import; remember it the first time it is seen.
    if (plan.part === 'menu' && plan.prefix && !plan.guidelines.settings.r365Prefix) {
      const g = readMenuGuidelines_(ss, property) || maDefaultGuidelines_();
      g.settings.r365Prefix = plan.prefix;
      writeMenuGuidelines_(ss, property, g);
    }
    const summary = menuSummaryText_(plan);
    const id = logMenuUpload_(ss, fileName, plan.part, property, plan.rows, summary);
    SpreadsheetApp.flush();
    return safe_({ part: plan.part, rows: plan.rows, summary: summary, uploadId: id });
  } finally {
    lock.releaseLock();
  }
}

/** Editors. Set an item's flags by hand: { recipe: 'Yes'|'No', toast: 'OK'|'Needs update', price }. */
function setMenuItem(property, itemName, change) {
  const ss = dataSpreadsheet_();
  requireMenuEditor_(ss);
  property = menuProperty_(property);
  change = change || {};
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const items = readMenuItems_(ss, property);
    const it = items.filter(function (i) { return maSame_(i.name) === maSame_(itemName); })[0];
    if (!it) throw new Error('"' + itemName + '" is not in the inventory on file.');
    if (change.recipe != null) it.recipe = change.recipe === MA_YES ? MA_YES : MA_NO;
    if (change.toast != null) it.toast = change.toast === MA_OK ? MA_OK : MA_UPDATE;
    if (change.price !== undefined) {
      const p = change.price === '' || change.price == null ? '' : Number(change.price);
      if (p !== '' && !(isFinite(p) && p >= 0)) throw new Error('The price must be a number.');
      it.price = p;
    }
    if (it.toast !== MA_OK) it.price = '';
    writeMenuItems_(ss, property, items);
    return safe_(it);
  } finally {
    lock.releaseLock();
  }
}

/** ------------------------------------------------------------- guidelines */

function writeMenuGuidelines_(ss, property, g) {
  writeDataRows_(ss, 'bevGuide', readDataRows_(ss, 'bevGuide').filter(function (r) { return String(r[0]) !== property; })
    .concat(maGuidelinesToRows_(property, g)));
}

/** The property's guidelines (defaults when none are set), and whether they are on file. */
function getMenuGuidelines(property) {
  const ss = dataSpreadsheet_();
  const access = menuAccess_(ss);
  property = menuProperty_(property);
  const g = readMenuGuidelines_(ss, property);
  return safe_({ property: property, onFile: !!g, guidelines: g || maDefaultGuidelines_(), canEdit: access.canEdit,
    listLabels: MA_LIST_LABELS, lists: MA_LISTS, defaults: MA_DEFAULT_SETTINGS });
}

/** Editors. Save edited guidelines; returns how many settings and list entries changed. */
function saveMenuGuidelines(property, input, source) {
  const ss = dataSpreadsheet_();
  requireMenuEditor_(ss);
  property = menuProperty_(property);
  const g = maCleanGuidelines_(input);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const before = readMenuGuidelines_(ss, property);
    const changes = maDiffGuidelines_(before, g);
    if (before && !changes.length) return safe_({ changes: 0 });
    writeMenuGuidelines_(ss, property, g);
    logMenuUpload_(ss, String(source || 'edited in the app'), 'guidelines', property,
      MA_LISTS.reduce(function (n, l) { return n + Object.keys(g.lists[l]).length; }, 0), changes.length + ' change' + (changes.length === 1 ? '' : 's'));
    return safe_({ changes: changes.length });
  } finally {
    lock.releaseLock();
  }
}

/**
 * Editors. Read a Liquor Cost Guidelines workbook (an .xlsx as base64, or a
 * Google Sheet ID) and show what it would change. Saving is
 * saveMenuGuidelines with the guidelines returned here.
 */
function previewGuidelinesWorkbook(request, property) {
  const ss = dataSpreadsheet_();
  requireMenuEditor_(ss);
  property = menuProperty_(property);
  request = request || {};
  let sheets, source;
  if (request.sheetId) {
    const id = String(request.sheetId).replace(/^.*\/d\//, '').replace(/\/.*$/, '').trim();
    sheets = readGuidelinesSpreadsheet_(SpreadsheetApp.openById(id));
    source = 'Google Sheet ' + id;
  } else if (request.base64) {
    sheets = readGuidelinesXlsx_(String(request.base64), String(request.fileName || 'guidelines.xlsx'));
    source = String(request.fileName || 'guidelines.xlsx');
  } else throw new Error('Choose the guidelines workbook (.xlsx) or paste its Google Sheet ID.');
  const read = maParseGuidelinesWorkbook_(sheets);
  const before = readMenuGuidelines_(ss, property);
  if (before && before.settings.r365Prefix && !read.property) read.guidelines.settings.r365Prefix = before.settings.r365Prefix;
  const changes = maDiffGuidelines_(before, read.guidelines);
  const sizes = {};
  MA_LISTS.forEach(function (l) { sizes[l] = Object.keys(read.guidelines.lists[l]).length; });
  return safe_({ source: source, property: read.property, guidelines: read.guidelines, warnings: read.warnings, sizes: sizes,
    changes: changes.slice(0, 300), moreChanges: Math.max(0, changes.length - 300), onFile: !!before });
}

function readGuidelinesSpreadsheet_(book) {
  const out = {};
  [['Guidelines', 400, 2], ['Deletes', 400, 5], ['Audit', 3000, 6]].forEach(function (t) {
    const sh = book.getSheetByName(t[0]);
    if (!sh) return;
    const rows = Math.min(sh.getLastRow(), t[1]);
    if (rows < 1) return;
    out[t[0]] = sh.getRange(1, 1, rows, Math.min(Math.max(sh.getLastColumn(), 1), t[2])).getValues();
  });
  if (!out.Guidelines) throw new Error('No Guidelines tab: is this a Liquor Cost Guidelines workbook?');
  return out;
}
/** Convert an uploaded .xlsx to a temporary Google Sheet, read it, delete the copy (Drive advanced service). */
function readGuidelinesXlsx_(base64, fileName) {
  const blob = Utilities.newBlob(Utilities.base64Decode(base64), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fileName);
  const file = Drive.Files.create({ name: '[P&L Tracker temp] ' + fileName, mimeType: 'application/vnd.google-apps.spreadsheet' }, blob);
  try { return readGuidelinesSpreadsheet_(SpreadsheetApp.openById(file.id)); }
  finally { try { DriveApp.getFileById(file.id).setTrashed(true); } catch (e) { /* best effort */ } }
}

/** Editors. Add or update a new product request. */
function saveMenuRequest(q) {
  const ss = dataSpreadsheet_();
  requireMenuEditor_(ss);
  q = q || {};
  const property = menuProperty_(q.property);
  const item = String(q.item || '').trim();
  if (!item) throw new Error('Name the product.');
  const status = MA_REQUEST_STATUSES.indexOf(q.status) !== -1 ? q.status : 'Requested';
  const price = q.price === '' || q.price == null ? '' : Number(q.price);
  if (price !== '' && !isFinite(price)) throw new Error('The price must be a number.');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const all = readMenuRequests_(ss, null);
    const old = q.id ? all.filter(function (x) { return x.id === q.id; })[0] : null;
    const row = { id: old ? old.id : Utilities.getUuid().slice(0, 8), property: property, status: status, item: item, format: String(q.format || '').trim(),
      price: price, vendor: String(q.vendor || '').trim(), r365Name: String(q.r365Name || '').trim(),
      requestedAt: old ? old.requestedAt : new Date().toISOString(), requestedBy: old ? old.requestedBy : currentUserEmail_(), notes: String(q.notes || '').trim() };
    const rows = all.filter(function (x) { return !old || x.id !== old.id; }).concat([row]);
    writeDataRows_(ss, 'bevRequests', rows.map(maRequestRow_));
    return safe_(row);
  } finally {
    lock.releaseLock();
  }
}

/** Editors. Delete a request. */
function removeMenuRequest(id) {
  const ss = dataSpreadsheet_();
  requireMenuEditor_(ss);
  const rows = readDataRows_(ss, 'bevRequests');
  const kept = rows.filter(function (r) { return String(r[0]) !== String(id); });
  if (kept.length === rows.length) return { removed: false };
  writeDataRows_(ss, 'bevRequests', kept);
  return { removed: true };
}

/** ------------------------------------------------------------- report */

/** The property's list, its audit and the date of each part. */
function getMenuAuditReport(property) {
  const ss = dataSpreadsheet_();
  const access = menuAccess_(ss);
  property = menuProperty_(property);
  const parts = menuPartsOf_(readMenuParts_(ss), property);
  const guidelines = readMenuGuidelines_(ss, property);
  const items = readMenuItems_(ss, property);
  const requests = readMenuRequests_(ss, property);
  const missing = ['inventory', 'toast', 'menu'].filter(function (p) { return !parts[p]; });
  // A Toast or recipe file older than the inventory leaves the newer items at Needs update / No.
  const stale = ['toast', 'menu'].filter(function (p) { return parts[p] && parts.inventory && parts[p].at < parts.inventory.at; });
  const audit = items.length ? maBuildAudit_({ property: property, items: items, guidelines: guidelines || maDefaultGuidelines_(), requests: requests }) : null;
  return safe_({ property: property, canEdit: access.canEdit, parts: parts, missing: missing, stale: stale, guidelinesOnFile: !!guidelines,
    audit: audit, items: items, partLabels: MA_PART_LABELS, requests: requests, statuses: MA_REQUEST_STATUSES });
}
