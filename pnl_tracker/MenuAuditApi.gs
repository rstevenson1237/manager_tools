/*******************************************************************************
 * MenuAuditApi.gs — the beverage menu audit's endpoints. The logic is in
 * MenuAudit.gs; this file reads and writes the Bev sheets (Store.gs SHEETS.bev*).
 *
 * WHO CAN DO WHAT (the audit is run at regional level)
 *   read      admins, viewers, inventory reviewers
 *   change    admins and inventory reviewers: upload a part, edit the
 *             guidelines, confirm a match, keep the requests
 *
 * THE DATA SET. Each property has one current version of each part. An
 * upload replaces that property's rows of that part; what changed is added
 * to Bev Changes and shown on the report until the part is uploaded again.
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
const MA_PART_SHEETS = { inventory: 'bevItems', toast: 'bevToast', menu: 'bevMenu' };
const MA_FROM_ROW = { inventory: maItemFromRow_, toast: maToastFromRow_, menu: maMenuFromRow_ };

function readMenuPart_(ss, property, part) {
  return readDataRows_(ss, MA_PART_SHEETS[part]).filter(function (r) { return String(r[0]) === property; }).map(MA_FROM_ROW[part]);
}
function readMenuGuidelines_(ss, property) {
  return maGuidelinesFromRows_(readDataRows_(ss, 'bevGuide').filter(function (r) { return String(r[0]) === property; }));
}
/** The latest upload of each part: { part: { file, at, by, rows, detail, uploadId } }. */
function readMenuParts_(ss, property) {
  const out = {};
  readDataRows_(ss, 'bevParts').map(maPartFromRow_).forEach(function (p) {
    if (property && p.property !== property) return;
    const k = p.property + '|' + p.part;
    if (!out[k] || p.at > out[k].at) out[k] = p;
  });
  if (!property) return out;
  const mine = {};
  Object.keys(out).forEach(function (k) { mine[out[k].part] = out[k]; });
  return mine;
}
function readMenuRequests_(ss, property) {
  return readDataRows_(ss, 'bevRequests').map(maRequestFromRow_).filter(function (q) { return !property || q.property === property; });
}
function readMenuMatches_(ss, property) {
  return readDataRows_(ss, 'bevMatches').filter(function (r) { return String(r[0]) === property; }).map(maMatchFromRow_);
}

/** Properties: configured ones plus any with menu audit data. */
function menuProperties_(ss, config) {
  const list = (config.properties || []).map(function (p) { return { code: p.code, name: p.name, active: p.active !== false }; });
  const known = {};
  list.forEach(function (p) { known[p.code] = true; });
  readDataRows_(ss, 'bevParts').forEach(function (r) {
    const c = String(r[0]);
    if (!known[c]) { list.push({ code: c, name: c, active: true }); known[c] = true; }
  });
  return list.sort(function (a, b) { return a.name.localeCompare(b.name); });
}

/** ------------------------------------------------------------- home */

/** Every property, with the date of each part and its open requests. */
function getMenuAuditHome() {
  const ss = dataSpreadsheet_();
  const access = menuAccess_(ss);
  const config = readConfig_(ss);
  const parts = readMenuParts_(ss, null);
  const requests = readMenuRequests_(ss, null);
  const props = menuProperties_(ss, config).map(function (p) {
    const mine = {};
    MA_PARTS.forEach(function (part) {
      const x = parts[p.code + '|' + part];
      mine[part] = x ? { at: x.at, by: x.by, file: x.file, rows: x.rows } : null;
    });
    return Object.assign({}, p, { parts: mine,
      openRequests: requests.filter(function (q) { return q.property === p.code && q.status !== 'Declined' && q.status !== 'Done'; }).length });
  });
  return safe_({ canEdit: access.canEdit, isAdmin: access.role === 'admin', properties: props, partLabels: MA_PART_LABELS });
}

/** ------------------------------------------------------------- uploads */

/** Read a CSV, work out which part it is, and compare it with the version on file. Writes nothing. */
function menuUploadPlan_(ss, csvText, fileName, property) {
  const rows = Utilities.parseCsv(String(csvText || '').replace(/^﻿/, ''));
  const part = maDetectPart_(rows);
  if (!part) throw new Error('Not recognised. Upload the R365 inventory export (Variance Details), the Toast Menu Item Export, or the R365 Menu Items export.');
  const guidelines = readMenuGuidelines_(ss, property) || maDefaultGuidelines_();
  let parsed, extra = {};
  if (part === 'inventory') parsed = maParseInventory_(rows);
  else if (part === 'toast') { parsed = maParseToast_(rows); extra = { archived: parsed.archived, modifiers: parsed.modifiers, total: parsed.total }; }
  else {
    parsed = maParseMenu_(rows, guidelines.settings.r365Prefix);
    extra = { prefix: parsed.prefix };
  }
  const before = readMenuPart_(ss, property, part);
  const changes = maDiffPart_(part, before, parsed.items, guidelines);
  return { part: part, items: parsed.items, warnings: parsed.warnings || [], extra: extra, before: before.length, changes: changes, guidelines: guidelines };
}

/** Editors. What a file is and what it would change. */
function previewMenuUpload(csvText, fileName, property) {
  const ss = dataSpreadsheet_();
  requireMenuEditor_(ss);
  property = menuProperty_(property);
  const plan = menuUploadPlan_(ss, csvText, fileName, property);
  const counts = {};
  plan.changes.forEach(function (c) { counts[c.kind] = (counts[c.kind] || 0) + 1; });
  const onFile = readMenuParts_(ss, property)[plan.part] || null;
  return safe_({ fileName: String(fileName || ''), part: plan.part, partLabel: MA_PART_LABELS[plan.part], rows: plan.items.length,
    warnings: plan.warnings, extra: plan.extra, before: plan.before, onFile: onFile ? { at: onFile.at, by: onFile.by, file: onFile.file } : null,
    changeCounts: counts, changes: plan.changes.slice(0, 400), moreChanges: Math.max(0, plan.changes.length - 400) });
}

/** Editors. Replace that part for the property and record what changed. */
function commitMenuUpload(csvText, fileName, property) {
  const ss = dataSpreadsheet_();
  requireMenuEditor_(ss);
  property = menuProperty_(property);
  const lock = LockService.getScriptLock();
  try { lock.waitLock(30000); }
  catch (e) { throw new Error('Another upload is being saved. Try again in a moment.'); }
  try {
    const plan = menuUploadPlan_(ss, csvText, fileName, property);
    const at = new Date().toISOString(), by = currentUserEmail_(), id = Utilities.getUuid().slice(0, 8);
    const sheet = MA_PART_SHEETS[plan.part];
    const toRow = { inventory: maItemRow_, toast: maToastRow_, menu: maMenuRow_ }[plan.part];
    writeDataRows_(ss, sheet, readDataRows_(ss, sheet).filter(function (r) { return String(r[0]) !== property; })
      .concat(plan.items.map(function (i) { return toRow(property, i); })));
    const detail = plan.part === 'toast' ? plan.extra.archived + ' archived and ' + plan.extra.modifiers + ' modifiers left out'
      : plan.part === 'menu' ? 'R365 names start "' + plan.extra.prefix + ' - "' : '';
    appendDataRows_(ss, 'bevParts', [maPartRow_(property, plan.part, { file: String(fileName || ''), at: at, by: by, rows: plan.items.length, detail: detail, uploadId: id })]);
    appendDataRows_(ss, 'bevChanges', plan.changes.map(function (c) { return maChangeRow_(property, at, plan.part, c, by, id); }));
    // The R365 prefix is needed for the menu item import; remember it the first time it is seen.
    if (plan.part === 'menu' && plan.extra.prefix && !plan.guidelines.settings.r365Prefix) {
      const g = readMenuGuidelines_(ss, property) || maDefaultGuidelines_();
      g.settings.r365Prefix = plan.extra.prefix;
      writeMenuGuidelines_(ss, property, g);
    }
    appendDataRow_(ss, 'uploads', [id, at, by, String(fileName || ''), 'menu audit: ' + plan.part, '', '', property, plan.items.length,
      plan.changes.length + ' change' + (plan.changes.length === 1 ? '' : 's')]);
    SpreadsheetApp.flush();
    return safe_({ part: plan.part, rows: plan.items.length, changes: plan.changes.length, uploadId: id });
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

/** Editors. Save edited guidelines; every difference becomes a change call-out. */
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
    const at = new Date().toISOString(), by = currentUserEmail_(), id = Utilities.getUuid().slice(0, 8);
    writeMenuGuidelines_(ss, property, g);
    appendDataRows_(ss, 'bevParts', [maPartRow_(property, 'guidelines', { file: String(source || 'edited in the app'), at: at, by: by,
      rows: MA_LISTS.reduce(function (n, l) { return n + Object.keys(g.lists[l]).length; }, 0), detail: '', uploadId: id })]);
    appendDataRows_(ss, 'bevChanges', changes.map(function (c) { return maChangeRow_(property, at, 'guidelines', c, by, id); }));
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

/** ------------------------------------------------------------- matches and requests */

/** Editors. Confirm that a Toast item or recipe name is an inventory item (kind 'toast' or 'recipe'). */
function confirmMenuMatch(property, kind, name, item) {
  const ss = dataSpreadsheet_();
  requireMenuEditor_(ss);
  property = menuProperty_(property);
  kind = kind === 'recipe' ? 'recipe' : 'toast';
  const rows = readDataRows_(ss, 'bevMatches').filter(function (r) {
    return !(String(r[0]) === property && String(r[1]) === kind && String(r[2]) === String(name));
  });
  if (item) rows.push(maMatchRow_(property, { kind: kind, name: String(name), item: String(item), by: currentUserEmail_(), at: new Date().toISOString() }));
  writeDataRows_(ss, 'bevMatches', rows);
  return { saved: true };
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
    if (!old || old.status !== row.status) {
      appendDataRows_(ss, 'bevChanges', [maChangeRow_(property, new Date().toISOString(), 'requests',
        { kind: old ? 'request ' + row.status.toLowerCase() : 'new request', item: item, before: old ? old.status : '', after: row.status, detail: row.vendor },
        currentUserEmail_(), row.id)]);
    }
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

/** The audit of one property, with the date of each part and the latest change call-outs. */
function getMenuAuditReport(property) {
  const ss = dataSpreadsheet_();
  const access = menuAccess_(ss);
  property = menuProperty_(property);
  const parts = readMenuParts_(ss, property);
  const guidelines = readMenuGuidelines_(ss, property);
  const data = { property: property, inventory: readMenuPart_(ss, property, 'inventory'), toast: readMenuPart_(ss, property, 'toast'),
    menu: readMenuPart_(ss, property, 'menu'), guidelines: guidelines || maDefaultGuidelines_(), matches: readMenuMatches_(ss, property),
    requests: readMenuRequests_(ss, property) };
  const missing = ['inventory', 'toast', 'menu'].filter(function (p) { return !parts[p]; });
  const latestIds = {};
  Object.keys(parts).forEach(function (p) { latestIds[parts[p].uploadId] = true; });
  const allChanges = readDataRows_(ss, 'bevChanges').map(maChangeFromRow_).filter(function (c) { return c.property === property; });
  const recent = allChanges.filter(function (c) { return latestIds[c.uploadId] && c.kind !== 'first'; });
  const reqChanges = allChanges.filter(function (c) { return c.part === 'requests'; }).slice(-20);
  const dates = ['inventory', 'toast', 'menu'].filter(function (p) { return parts[p]; }).map(function (p) { return parts[p].at; }).sort();
  const spreadDays = dates.length > 1 ? Math.round((Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / 86400000) : 0;
  const audit = missing.length === 3 ? null : maBuildAudit_(data);
  return safe_({ property: property, canEdit: access.canEdit, parts: parts, missing: missing, guidelinesOnFile: !!guidelines,
    spreadDays: spreadDays, audit: audit, changes: recent.concat(reqChanges), partLabels: MA_PART_LABELS, requests: data.requests,
    statuses: MA_REQUEST_STATUSES });
}

/** The change log of a property, newest first. */
function getMenuChanges(property, limit) {
  const ss = dataSpreadsheet_();
  menuAccess_(ss);
  property = menuProperty_(property);
  const rows = readDataRows_(ss, 'bevChanges').map(maChangeFromRow_).filter(function (c) { return c.property === property && c.kind !== 'first'; });
  rows.sort(function (a, b) { return b.at.localeCompare(a.at); });
  return safe_(rows.slice(0, Number(limit) || 500));
}
