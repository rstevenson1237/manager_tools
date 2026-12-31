/*******************************************************************************
 * Print.gs — what the Print tab needs from the server: the saved wines in
 * printed order, and the property's design. PrintPage.html lays them out as pages
 * in the browser and works out where each page breaks.
 *
 * A DESIGN is one JSON file per property: paper size, CSS, artwork, the names
 * of its fonts, and what goes on the first and last pages. README §8 describes
 * it. An administrator uploads it. It is kept in the property's workbook, in
 * the hidden `_Print Design` sheet, cut into pieces because a cell holds at
 * most 50,000 characters. A property without one gets the plain design in
 * PrintPage.html. Licensed fonts are never stored: the browser
 * uses the ones installed on the computer that prints.
 ******************************************************************************/

const PRINT_DESIGN_SHEET = '_Print Design';
const PRINT_PIECE = 45000, PRINT_MAX = 6000000;
const PRINT_ORDER_LABEL = 'Print Order';

/** The page that lays out the list, and this property's design (null: the plain one). */
function getPrintSetup(propertyId) {
  requireAccess_(propertyId);
  const ss = getSpreadsheetForProperty_(propertyId);
  return {
    page: HtmlService.createHtmlOutputFromFile('PrintPage').getContent(),
    design: readPrintDesign_(ss)
  };
}

/** The saved list as it prints: { items, left, order }, see wlPrintList_. Without an order, the property's own. */
function getPrintList(propertyId, order) {
  requireAccess_(propertyId);
  const ss = getSpreadsheetForProperty_(propertyId);
  const by = printOrder_(order || readConfigRows_(ss)[PRINT_ORDER_LABEL]);
  return Object.assign(wlPrintList_(readSections_(ss), readWines_(ss), by), { order: by });
}

/** Admin-only (this property). How wines are ordered within a section when the Print tab opens. */
function savePrintOrder(propertyId, order) {
  requireAdmin_(propertyId);
  return withLock_(function(){
    const changes = {};
    changes[PRINT_ORDER_LABEL] = printOrder_(order);
    writeConfigRows_(getSpreadsheetForProperty_(propertyId), changes);
    return changes[PRINT_ORDER_LABEL];
  });
}
function printOrder_(v) { return WL_PRINT_ORDERS.indexOf(v) === -1 ? WL_PRINT_ORDERS[0] : v; }

/** Admin-only (this property). Replace the design with a design file's text; blank text goes back to the plain one. */
function savePrintDesign(propertyId, text) {
  requireAdmin_(propertyId);
  const design = wlText_(text) ? cleanPrintDesign_(String(text)) : null;
  return withLock_(function(){
    const ss = getSpreadsheetForProperty_(propertyId);
    writePrintDesign_(ss, design);
    return design;
  });
}

function readPrintDesign_(ss) {
  const sheet = ss.getSheetByName(PRINT_DESIGN_SHEET);
  if (!sheet || !sheet.getLastRow()) return null;
  const text = sheet.getRange(1, 1, sheet.getLastRow(), 1).getValues().map(function(r){ return String(r[0]).slice(1); }).join('');
  if (!text) return null;
  try { return JSON.parse(text); }
  catch (e) { throw new Error('The print design on file is damaged. An administrator can upload the design file again.'); }
}

function writePrintDesign_(ss, design) {
  const old = ss.getSheetByName(PRINT_DESIGN_SHEET);
  if (!design) { if (old) ss.deleteSheet(old); return; }
  const sheet = old || ss.insertSheet(PRINT_DESIGN_SHEET);
  // Plain ASCII, so that no piece ends in the middle of a character.
  const text = JSON.stringify(design).replace(/[\u007f-\uffff]/g, function(c){ return '\\u' + ('000' + c.charCodeAt(0).toString(16)).slice(-4); });
  const rows = [];
  for (let i = 0; i < text.length; i += PRINT_PIECE) rows.push(['|' + text.slice(i, i + PRINT_PIECE)]); // the mark keeps Sheets from reading a piece as a number or formula
  const before = sheet.getLastRow();
  sheet.getRange(1, 1, rows.length, 1).setNumberFormat('@').setValues(rows);
  if (before > rows.length) sheet.getRange(rows.length + 1, 1, before - rows.length, 1).clearContent();
  sheet.hideSheet();
}

/** Check a design file. Returns the parts the app knows; throws with what is wrong. */
function cleanPrintDesign_(text) {
  if (text.length > PRINT_MAX) throw new Error('This design file is too large (over ' + PRINT_MAX / 1000000 + ' MB). Use smaller pictures.');
  let d;
  try { d = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { d = null; }
  if (!d || d.format !== 1 || !wlText_(d.name) || typeof d.css !== 'string') throw new Error('This file is not a print design.');
  const size = d.paper || {};
  if (!(size.width >= 200 && size.width <= 2000 && size.height >= 200 && size.height <= 2000)) throw new Error('The design has no usable paper size.');
  const art = d.art || {};
  Object.keys(art).forEach(function(k){
    if (!/^data:image\/(svg\+xml|png|jpeg);base64,[A-Za-z0-9+\/=]+$/.test(art[k])) throw new Error('The picture "' + k + '" in the design cannot be used.');
  });
  const out = { format: 1, name: wlText_(d.name), paper: { width: size.width, height: size.height }, css: d.css, art: art };
  ['money', 'fonts', 'headingArt', 'everyPage', 'front', 'back', 'contents'].forEach(function(k){ if (d[k] != null) out[k] = d[k]; });
  return out;
}
