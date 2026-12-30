/*******************************************************************************
 * Import.gs — report uploads, and the one-time copy of an old workbook, all
 * called by the page. A preview writes nothing; a save works the file out
 * again against what is on file at that moment.
 ******************************************************************************/

/** What a report changes in `wines`. Writes nothing. */
function reportPlan_(wines, report) {
  const plan = applyWineReport_(wines, report);
  plan.kind = report.kind;
  plan.label = WL_REPORTS.filter(function(r){ return r.key === report.kind; })[0].label;
  return plan;
}

/**
 * Admin-only (this property). What the chosen files hold and what saving them
 * changes. They are worked out in the order they will be saved, each on top of
 * the one before, so a Toast price finds a wine the inventory file adds.
 * Returns, per file and in the order given, a preview or { error }.
 */
function previewUploads(propertyId, csvContents) {
  requireAdmin_(propertyId);
  let wines = readWines_(getSpreadsheetForProperty_(propertyId));
  const files = csvContents.map(function(csv){
    try { return { report: parseWineReport_(Utilities.parseCsv(String(csv || ''))) }; }
    catch (e) { return { error: String(e.message || e) }; }
  });
  const out = files.map(function(f){ return { error: f.error }; });
  WL_REPORTS.forEach(function(r){
    let first = true;
    files.forEach(function(f, i){
      if (!f.report || f.report.kind !== r.key) return;
      if (!first) { out[i] = { error: 'Another ' + r.label.toLowerCase() + ' file is already chosen. Remove one of them.' }; return; }
      first = false;
      const plan = reportPlan_(wines, f.report);
      wines = plan.wines;
      out[i] = {
        kind: plan.kind, label: plan.label, rows: f.report.rows.length, wines: wines.length, warnings: plan.warnings, updated: plan.updated,
        added: plan.added, unmatched: plan.unmatched, missing: plan.missing, otherUnit: plan.otherUnit, older: plan.older, costs: plan.costs
      };
    });
  });
  return out;
}

/** Admin-only (this property). Save a report. */
function commitUpload(propertyId, csvContent, fileName) {
  requireAdmin_(propertyId);
  return withLock_(function(){
    const ss = getSpreadsheetForProperty_(propertyId);
    const report = parseWineReport_(Utilities.parseCsv(String(csvContent || '')));
    const plan = reportPlan_(readWines_(ss), report);
    if (plan.kind === 'toast') writeTable_(ss, CONFIG.TOAST, TOAST_COLUMNS, report.rows);
    writeWines_(ss, plan.wines);
    const changes = {};
    changes[UPLOAD_ROW_PREFIX + plan.label] = stamp_(fileName);
    writeConfigRows_(ss, changes);
    return { kind: plan.kind, label: plan.label, updated: plan.updated, added: plan.added.length };
  });
}

/** --------------------------------------------------------- OLD WORKBOOK */
/** The old workbook's wines and sections. `link` is its URL or ID. */
function oldWorkbookPlan_(link) {
  const m = String(link || '').match(/\/d\/([A-Za-z0-9_-]+)/) || String(link || '').trim().match(/^([A-Za-z0-9_-]+)$/);
  if (!m) throw new Error('Paste the link of the old wine list spreadsheet.');
  let old;
  try { old = SpreadsheetApp.openById(m[1]); }
  catch (e) { throw new Error('That spreadsheet could not be opened. Share it with the account this app runs as.'); }
  const values = ['List', 'Sections'].map(function(name){
    const sheet = old.getSheetByName(name);
    if (!sheet) throw new Error('That spreadsheet has no "' + name + '" sheet.');
    return sheet.getLastRow() ? sheet.getRange(1, 1, sheet.getLastRow(), Math.max(6, sheet.getLastColumn())).getValues() : [];
  });
  const plan = readOldWorkbook_(values[0], values[1], newSectionId_);
  plan.name = old.getName();
  return plan;
}

/**
 * Global admins only: the app opens spreadsheets as its owner, so anyone who
 * could name one here could read it.
 */
function previewOldWorkbook(propertyId, link) {
  requireGlobalAdmin_();
  const ss = getSpreadsheetForProperty_(propertyId);
  const plan = oldWorkbookPlan_(link);
  const count = function(status){ return plan.wines.filter(function(w){ return w.status === status; }).length; };
  return {
    name: plan.name, wines: plan.wines.length, sections: plan.sections.length, warnings: plan.warnings,
    onList: count(WL_STATUS_ON), offList: count(WL_STATUS_OFF), isNew: count(WL_STATUS_NEW),
    replacesWines: readWines_(ss).length, replacesSections: readSections_(ss).length
  };
}

/** Global admins only. Replace this property's wines and sections with the old workbook's, which is only read. */
function commitOldWorkbook(propertyId, link) {
  requireGlobalAdmin_();
  return withLock_(function(){
    const ss = getSpreadsheetForProperty_(propertyId);
    const plan = oldWorkbookPlan_(link);
    writeSections_(ss, plan.sections);
    writeWines_(ss, plan.wines);
    return { wines: plan.wines.length, sections: plan.sections.length };
  });
}
