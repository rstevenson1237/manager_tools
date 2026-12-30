/*******************************************************************************
 * Import.gs — report uploads, and the one-time copy of an old workbook, all
 * called by the page. A preview writes nothing; a save works the file out
 * again against what is on file at that moment.
 ******************************************************************************/

/** Read a file and work out what it changes. Writes nothing. */
function reportPlan_(ss, csvContent) {
  const report = parseWineReport_(Utilities.parseCsv(String(csvContent || '')));
  const plan = applyWineReport_(readWines_(ss), report);
  plan.report = report;
  plan.label = WL_REPORTS.filter(function(r){ return r.key === report.kind; })[0].label;
  return plan;
}

/** Admin-only (this property). What a report holds and what saving it changes. */
function previewUpload(propertyId, csvContent) {
  requireAdmin_(propertyId);
  const plan = reportPlan_(getSpreadsheetForProperty_(propertyId), csvContent);
  return {
    kind: plan.report.kind, label: plan.label, rows: plan.report.rows.length, warnings: plan.report.warnings,
    updated: plan.updated, added: plan.added, unmatched: plan.unmatched, missing: plan.missing, otherUnit: plan.otherUnit, older: plan.older
  };
}

/** Admin-only (this property). Save a report. */
function commitUpload(propertyId, csvContent, fileName) {
  requireAdmin_(propertyId);
  return withLock_(function(){
    const ss = getSpreadsheetForProperty_(propertyId);
    const plan = reportPlan_(ss, csvContent);
    writeWines_(ss, plan.wines);
    const changes = {};
    changes[UPLOAD_ROW_PREFIX + plan.label] = stamp_(fileName);
    writeConfigRows_(ss, changes);
    return { kind: plan.report.kind, label: plan.label, updated: plan.updated, added: plan.added.length };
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
