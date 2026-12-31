# Wine List

One **standalone** Apps Script web app that manages the wine list of every
property. It replaces the spreadsheet and scripts of `print_wine_list`.
It keeps the list, reads the reports, and prints the list from the browser.

It is built like `inventory_audit` and `payroll_audit`: one deployment, one
Google Sheet workbook per property as a pure data store, and the same access
code. The look matches the P&L Tracker. The page is Vue 3 from a CDN, with no
build step.

## 1. Who can do what

| Role | Where it is set | Can |
|---|---|---|
| Global admin | Settings, or Script Properties | Everything, on every property. Only they can copy an old spreadsheet. |
| Property admin | Settings, stored in that workbook's `_Config` | Upload reports, change sections, settings and the print design, delete wines |
| Property user | Same | Edit and add wines, link them to Toast buttons, print |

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
no Toast button; no bin number; in stock but off the list; below par (with how many to order).

Select several wines to set their status or section, or to copy their Toast
prices to the menu price. The page asks first, and **Undo** puts the old values
back until the next bulk change or refresh. The top checkbox selects the wines
loaded on the page; a second click selects the rest of a long list.

**On a phone** the list is one card per wine, for checking prices and updating
bins. Tap a wine to change its price, bin, vintage, storage, status or notes. It
is saved when you close it. Selecting, adding and naming wines are left to the
computer.

## 3. Sections

The outline of the printed list, top to bottom, in five levels: Style, Country,
Region, Appellation, Sub-appellation. A level can be skipped. Each section can have a subtext, start a new page, or be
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
| `_Config` (hidden) | Admins, users, last uploads, print order |
| `_Print Design` (hidden) | The property's design file, in pieces |

## 7. Install

1. At [script.google.com](https://script.google.com), create a **New project**
   (standalone, not from inside a Sheet).
2. Add `WineRules.gs`, `Code.gs`, `Import.gs` and `Print.gs` as scripts, and
   `Index.html` and `PrintPage.html` as HTML named `Index` and `PrintPage`. In **Project Settings**, show `appsscript.json` and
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
6. On **Print**, upload the property's design file, if it has one.

After changing code, use **Manage deployments → Edit → New version** to keep the
same link.

## 8. Printing

The **Print** tab shows the pages as they print, from the saved list. **Print or
save as PDF** opens the browser's print window. Choose the list's paper size and
100% scale, and turn headers and footers off. Use Chrome or Edge: Safari and
Firefox have not been tried.

- A wine prints when it is On list and has a name and a section that is not
  hidden: bin number, name, vintage, price. Sections without wines do not print.
- Before you print, the tab names the wines that are left out and links to those
  without a price or a bin, with a price that differs from Toast, or none in stock.
- Wines are ordered by name, price or bin number within a section. The order an
  administrator picks is kept for the property.
- Page breaks, page numbers and the contents are worked out in the browser. A
  heading stays with its first two wines. The gaps above headings shrink a little
  when that saves a page.

### The design file

Each property can have its own design: one JSON file that an administrator
uploads on the Print tab. Without one, the list prints in a plain 8 × 13 inch
design. Design files hold a property's artwork, so keep them **out of this
repository**.

Fonts come from the computer that prints. The design names them (CSS `local()`),
and the tab says which ones that computer does not have. Never put a licensed
font file in a design.

| Key | Holds |
|---|---|
| `format`, `name` | `1`, and the name shown on the tab |
| `paper` | `width` and `height` in points (72 to the inch) |
| `css` | The styles. Pages are `.page.odd` and `.page.even`; the text area is `.body`; headings are `.h1` to `.h5` (`.parent` when there are sections inside) with `.sub`; a wine is `.wine` with `.b`, `.n` and `.p`. Multiply the gaps above headings by `var(--gap)`. |
| `fonts` | `[{ name, local: [names] }]`, for the check. A missing one sets the class `missing-<name>` on the page. |
| `art` | Pictures by name, as base64 `data:` URIs (SVG, PNG or JPEG) |
| `money` | `1025` for prices without a comma; otherwise with one |
| `front`, `back` | The pages before the contents and after the list, each a list of pieces |
| `everyPage` | Pieces on every page. `when: 'opening'` is only the pages that begin with a style, `'other'` the rest. |
| `headingArt` | The picture behind a style heading |
| `contents` | `title`, `head` (pieces), `columns`, `levels` (how deep, 3 or 4), `numbers` (levels with a page number), `dots` (the level with a dotted line), `ranges` (4-7), `maxPages`, `everyPage` |

A piece is `{ cls, art }` or `{ cls, text }`; `{page}` and `{style}` in a text are
filled in. The plain design at the top of `PrintPage.html` is an example.

## 9. Files and tests

| File | Role |
|---|---|
| `WineRules.gs` | Reads the reports and the old spreadsheet, and works out what changes. No Apps Script services. |
| `Code.gs` | Access, `_Config`, tables, saving wines and sections, properties |
| `Import.gs` | Upload previews and saves |
| `Print.gs` | The list in printed order, and the design file |
| `Index.html` | The app's page |
| `PrintPage.html` | Lays out the printed pages, in a frame on the Print tab |
| `tests/` | Not deployed. Made-up data only. |

```bash
node wine_list/tests/run_tests.js
node wine_list/tests/preview.js /tmp/wine.html   # the app in one page, to click through
```
