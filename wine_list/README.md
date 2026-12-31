# Wine List

One **standalone** Apps Script web app that manages the wine list of every
property. It replaces the spreadsheet and scripts of `print_wine_list`. This
first part is the list management interface; printing is not built yet (§8).

It is built like `inventory_audit` and `payroll_audit`: one deployment, one
Google Sheet workbook per property as a pure data store, and the same access
code. The look matches the P&L Tracker. The page is Vue 3 from a CDN, with no
build step.

## 1. Who can do what

| Role | Where it is set | Can |
|---|---|---|
| Global admin | Settings, or Script Properties | Everything, on every property. Only they can copy an old spreadsheet. |
| Property admin | Settings, stored in that workbook's `_Config` | Upload reports, change sections and settings, delete wines |
| Property user | Same | Edit and add wines, link them to Toast buttons |

Every server function checks the role again. The access code is copied from
`inventory_audit/Code.gs`, and a test fails when the two copies differ.

## 2. The wine list

One row is one wine, known by its **R365 item name**. When R365 keeps several
vintages under one item, open the wine and choose **Add another vintage**. Each
row has its own vintage, bin and price, and they share the item's cost and count. Click a row to edit it.
Enter goes to the same field of the next wine, Tab to the next field. Esc
cancels what is being typed and closes the row. To choose a section, type any
part of its path, such as `pauillac` or `red burg`. Edits are saved every 20 seconds or with **Save now**. One that
fails stays marked, with the reason.

**Status** decides whether a wine is on the printed list:

| Status | Meaning |
|---|---|
| New | Added by an upload or by hand, not set up yet |
| On list | On the printed list |
| Off list | Kept, but not printed. Notes can say why. |

In the old spreadsheet, any text in Notes took a wine off the list. Here Notes
is only a note.

**Show** narrows the list to what needs work: new wines; missing name, section
or price; none in stock; not in the last inventory; price differs from Toast; cost
to check;
no Toast button; in stock but off the list; below par (with how many to order).

Select several wines to set their status or section, or to copy their Toast
prices to the menu price. The page asks first, and **Undo** puts the old values
back until the next bulk change or refresh. The top checkbox selects the wines
loaded on the page; a second click selects the rest of a long list.

**On a phone** the list is one card per wine, for checking prices and updating
bins. Tap a wine to change its price, bin, vintage, storage, status or notes. It
is saved when you close it. Selecting, adding and naming wines are left to the
computer.

## 3. Sections

The outline of the printed list, top to bottom, in four levels: Style, Country,
Region, Appellation. Each section can have a subtext, start a new page, or be
hidden. A section moves with everything inside it.

Wines point to a section by an ID that never changes. Moving or renaming
sections never detaches a wine, so there is no "Sync Section Codes" step.

## 4. The three reports

R365 can no longer be read directly. Download each report as CSV and choose it
on the Upload tab, one or several at a time. Each is recognized by its columns,
and a preview shows what will change before anything is saved.

| Report | Columns it needs | What it sets |
|---|---|---|
| R365 **Variance Details** | Item Name, Unit of Measure, Current $ Cost, Current Qty, Item Category 1 | Count (every one is replaced), unit, cost |
| R365 **Receiving by Purchased Item** | ItemName, TransactionDate, AmountEach (also VendorName, PurchaseUnit) | Vendor, last purchase, cost |
| **Toast menu item export** | Name, Base Price, Archived, Modifier | Toast price (every one is replaced) |

- Only wine is read (category Wine). Inventory and purchases add wines that are
  not in the list yet, as New.
- Uploads never change what is typed in the list, including the menu price.
- Export the purchases with the unit of measure recorded in inventory, not the
  purchased one.
- A purchase changes the cost only when it is for the unit the wine is counted
  in, so a case price does not become a bottle cost.
- A wine's Toast price comes from the button it is linked to, else the button
  named `BTL ` + the R365 item name, else the one named exactly as the item. Case
  and spacing do not matter; any other difference does.
  Archived buttons, modifiers and `GL ` (glass) buttons do not count.
- Charges coded to wine, such as Split Case Fee, are left out.

### Costs to check

The invoice import can mix up case and bottle. As in the inventory audit, a cost
that moves ×2.5 or more, up or down, is called out, and near a pack size it is
named as a likely case and bottle mix-up. A cost is also called out when the
menu price (or the Toast price without one) is under 1.5 times or at least 10
times the cost, which catches one that was wrong from the start, and when wine
is in stock at no cost.

The upload preview lists them, and the wine list keeps the flag until the cost
is corrected in R365 and uploaded again, or someone presses **Cost is right**.
The limits are the `WL_` constants in `WineRules.gs`.

### Toast links

Many Toast buttons word a wine differently than R365. The **Toast links** tab
lists the wines without a Toast price and suggests up to three buttons for each,
of the same bottle size and never of another vintage. Tick the right one, or
search every button. The menu price is shown beside them, and a button with the
same price is marked. A link is kept and followed by later uploads. It can be
removed, and nothing changes in Toast. Renaming the button in Toast to `BTL ` +
the item name also works, and then no link is needed.

Suggestions are never linked on their own. **Tick the clear matches** ticks the
strong ones for you to look over first.

## 5. Copying an old spreadsheet

A global admin can paste the link of a `print_wine_list` spreadsheet on the
Upload tab. The app reads its List and Sections sheets, shows what it found,
and then replaces the property's wines and sections. The old spreadsheet is not
changed. An item listed more than once is copied as separate vintages. It must be open to the account the app runs as. `NewPrice` and `Order`
are not copied: the app compares the menu price with Toast, and works out what
to order from par and count.

## 6. Workbook

| Sheet | Contents |
|---|---|
| `Wine List` | One row per wine. The columns are `WINE_COLUMNS` in `WineRules.gs`. |
| `List Sections` | The outline, in order (`SECTION_COLUMNS`) |
| `Toast Buttons` | The live buttons of the last Toast upload, for the links |
| `_Config` (hidden) | Admins, users, last uploads |

## 7. Install

1. At [script.google.com](https://script.google.com), create a **New project**
   (standalone, not from inside a Sheet).
2. Add `WineRules.gs`, `Code.gs` and `Import.gs` as scripts and `Index.html` as
   HTML named `Index`. In **Project Settings**, show `appsscript.json` and
   replace it with the one here.
3. **Deploy → New deployment → Web app**, execute as *Me*, access *Anyone within
   your domain*. The first global admin is in `DEFAULT_GLOBAL_ADMINS` in
   `Code.gs`.
4. Add a property: put its name in `addProperty(name="…")`, then run
   `addProperty` from the editor. Repeat for each property.
   `addExistingProperty`, `removeProperty` and `listProperties` work as in the
   inventory audit.
5. Open the web app. On **Upload**, copy the old spreadsheet or upload an
   inventory report.

After changing code, use **Manage deployments → Edit → New version** to keep the
same link.

## 8. Not built yet

Printing. It will be designed from the example print-ready PDFs and InDesign
files. The data it needs (outline, new page, hidden, subtext, names, vintages,
prices, bins) is already here.

## 9. Files and tests

| File | Role |
|---|---|
| `WineRules.gs` | Reads the reports and the old spreadsheet, and works out what changes. No Apps Script services. |
| `Code.gs` | Access, `_Config`, tables, saving wines and sections, properties |
| `Import.gs` | Upload previews and saves |
| `Index.html` | The whole page |
| `tests/` | Not deployed. Made-up data only. |

```bash
node wine_list/tests/run_tests.js
node wine_list/tests/preview.js /tmp/wine.html   # the app in one page, to click through
```
