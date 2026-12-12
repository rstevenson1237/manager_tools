# Beverage menu audit: R365 ⇄ Toast

A new tab in the P&L Tracker. Each restaurant has **one beverage data set**:
what the bar stocks (R365 inventory), what it sells (Toast), the recipes that
connect the two (R365 menu items), and the property's pricing guidelines.
Any part can be updated at any time. Each update says what changed, and the
audit always reflects the latest version of every part.

The audit checks that the parts agree and that prices follow the
guidelines. It also produces the import files that fix what it finds. The
result is grouped by category so it can go to the management team as it is.

It replaces the *Liquor Cost Guidelines* workbook (one per property, built in
Google Sheets). Its pricing rules, property lists and import formats carry
over unchanged (section 4).

Built as the **Menu audit** tab (section 11). The audit is run at regional
level: the region keeps each property's data set current, runs the report,
and sends each operator the list of changes to make. Section 9 describes the
report built from the Maximon files.

> **Revision, December 2026: the audit was pulled back.** The R365
> inventory is the source of truth, and the audit keeps one sheet,
> **Bev Audit**: one row per beverage inventory item, with two flags.
> *Recipe linked* is Yes or No. *Toast* is OK, with the price of the live
> button named for the item, or Needs update. Toast names: liquor exactly as
> the item; wine `BTL` or `GLS` + the item; beer `BTL` or `CAN` + the item
> without `BEER`, or drafts exactly as the item. The Toast and R365
> menu item exports only set those flags and are not kept. Gone with
> them: the change call-outs (section 3), close-name matching (section 8),
> and the checks that needed the full Toast or recipe data (conflicting
> entries, wrong recipe, used but not deducted, naming clean-up). The
> report now has: needs updating in Toast, needs a recipe link, Toast price
> off the guideline, cost or unit problems, property lists, and new
> products. New product requests were removed: instead, each item is
> stamped when an inventory upload first adds it, and the report lists the
> latest upload's new items, for information.
> The pricing rule (section 4) and import files (section 6) are unchanged.
> The guidelines are edited in the app only: importing the workbook was
> removed, since it was a one-off source for the design. The rest of this document is the original design, kept for
> reference; the README describes what is built.

---

## 1. Workflow

**Keeping the data set current.** In **Menu audit → Data**, choose the
property and upload any of the files below, alone or together, whenever one
is newer. The type of each file is detected from its columns. Before
anything is saved, the preview lists what changed since the version on
file (section 3). **Save** replaces that part and records the changes.

**Running the audit.** **Menu audit → Report** always uses the latest
version of every part. The header shows each part's date, and warns when
one is much older than the others (for example, a Toast export from before
the last cost update).

**Fixing.** Each section of the report names who fixes it. It can be
copied as text into an email, and printed or saved as a PDF. Where the fix
is an import, the report produces the import file (section 6).

## 2. The data set per restaurant

| Part | Upload | Columns used | What it gives the audit |
|---|---|---|---|
| **Inventory items** | R365 *Variance Details* (or the count export) | Item Name, Unit of Measure, Current $ Cost, Current Qty, Item Category 1–3; Actual and Theoretical when present | What is stocked, bottle cost and size, on hand, usage |
| **Toast items** | Toast *Menu Item Export* | Name, Base Price, Archived, Modifier, Created Date | What can be rung in, at what price. Toast never deletes an item, so the export is the whole history: **archived items and modifiers are dropped as the file is read**, and only live items are kept. Base Price is what the guest pays for beverages. |
| **R365 menu items** | R365 *Menu Items* | Name, Is Recipe Assigned, Recipe, Category 1–3 | Which Toast item deducts which recipe |
| **Guidelines** | Edited in the app; imported once from the property's *Liquor Cost Guidelines* workbook | Section 4 | Pour size, pricing rules, property lists |
| **New product requests** | Entered in the app | Item, format, price, vendor, status | Products asked for, so their arrival can be followed through |

How the first three connect:

```
Toast item  "TEQ Cimarron Blanco 1oz"   $6
   │ same name, prefixed with the property
R365 menu item  "Maximon - TEQ Cimarron Blanco 1oz"   recipe assigned: Yes
   │
Recipe  "MI TEQ Cimarron Blanco 1oz"
   │ recipe name = "MI " + inventory item + pour size
Inventory item  "TEQ Cimarron Blanco"   BTL (1 L), cost, on hand
```

These conventions are the ones the guidelines workbook uses to build its
imports. A Toast item named exactly as the inventory item is the standard
pour; ` 1oz` and ` 3oz` at the end mark the other sizes.

Notes on the files:

- **The Toast export is in Windows encoding** (accents arrive as `�` if read
  as UTF-8). The R365 export is UTF-8 with a byte order mark. Both are
  handled.
- **The R365 menu items file covers everything the property has ever sold**,
  food included: 8,145 rows for Maximon. Only beverage rows are kept. R365
  creates a menu item the first time Toast sells it, so a Toast item with no
  R365 menu item has never been sold.
- **The recipe file has no ingredient lines.** A recipe is linked to an
  inventory item by its name. For Maximon, 863 of 1,561 recipes match a
  current inventory item. Most of the rest are for bottles no longer
  stocked, or cocktails.

## 3. Change call-outs

Each upload is compared with the version on file. The changes are shown in
the preview, recorded with who uploaded and when, and listed on the report
under **Since the last update** until the next one.

| Part | Called out |
|---|---|
| Inventory items | **New product** (with whether it has a Toast item and a recipe yet). **Product gone** from R365. **Cost change** of 10% or more (setting), with the guideline price before and after. **Unit change** (bottle size). New on hand where there was none, and sold through. |
| Toast items | **New item**, **archived item**, **price change** (old → new, and against the guideline), renamed (same ID, new name). |
| R365 menu items | Recipe **assigned**, **removed** or **changed** for a menu item. |
| Guidelines | Any setting or list change, with who made it. |
| New product requests | A requested product **arrived** in R365 (by name, or matched by hand), then is it in Toast, then does it have a recipe. |

A large cost change also re-prices every pour of that item, so the price
section shows the effect at once.

## 4. Guidelines (from the workbook)

The workbook's *Guidelines* tab becomes the property's settings:

| Setting | Maximon |
|---|---|
| Standard pour | 2 oz (1.5 oz at other properties) |
| Cost percentage | 17% |
| Rail / lower range | $12 per standard pour ($6 an oz) |
| High value | Cost over $25 an oz: 25% |
| Allocated | 15%, for the items on the allocated list (Van Winkle) |
| Set prices | 80 items with a price per oz set by hand |
| Ignore list | 24 items not expected on the menu (cocktail ingredients) |
| 86 list | 25 items being sold down and removed |
| Do not use | 37 items not to be bought again |
| 1 oz / 3 oz offered | Per item (the workbook's tick boxes), plus whatever Toast already sells |
| Unit sizes | Oz per bottle for each R365 unit (1 L = 33.8, 750 ml = 25.4 …) |

**Wine and beer** are priced too, each at its own cost %, rounded up to the
dollar: wine by the bottle (30%) and by the glass (25%, 5 oz), beer by the
bottle or can (25%) and on draft (22%, 16 oz). These starting percentages are
placeholders: set each property's own in **Guidelines**.

The upcharges and classic cocktail prices on the same tab are kept with the
guidelines but not audited yet.

### Pricing rule

The workbook's rule, unchanged. A **price per oz** is chosen, the first that
applies:

1. **Set price** for the item;
2. **Allocated** item: cost per oz ÷ 15%, rounded up to the dollar;
3. **High value** (cost over $25 an oz): cost per oz ÷ 25%, rounded up to
   the next **$100**;
4. Cost per oz ÷ 17%, rounded up to the dollar, but **never under the rail**
   ($12 ÷ 2 oz = $6 an oz).

Each pour's price is the price per oz × its size: the 1 oz is the price per
oz, the standard pour twice it, the 3 oz three times it. Prices therefore
always scale with the pour.

Worked example. A 1 L bottle at $30 is $0.89 an oz. $0.89 ÷ 17% is $5.23,
rounded up to $6, which is also the rail. The 1 oz is $6, the 2 oz $12, the
3 oz $18.

Every pour more than $1 (the setting *Flag prices this far off*) away from its guideline price is flagged, with the
cost per oz, the rule used, the price, the guideline, the gap and the pour
cost %.

## 5. What to audit

### Required

| # | Check | How it is found | Who fixes it |
|---|---|---|---|
| 1 | **Conflicting Toast entries** | Two or more live Toast items sell the same inventory item at the same size. Marked *prices differ* or *same price*. | Bar manager, in Toast |
| 2 | **Price against the guideline** | Section 4. Split into under and over. | GM / beverage director |
| 3 | **In inventory, not in Toast** | No live Toast item is linked. Split into *on hand* and *none on hand*. The ignore, 86 and do-not-use lists are left out. | Bar manager |
| 4 | **In inventory, no recipe** | No recipe is built on the item, so nothing sold deducts it. Items that Toast sells come first. | R365 admin |

### Recommended

| # | Check | Why it matters |
|---|---|---|
| 5 | **Live in Toast, no recipe** | The sale deducts nothing from inventory. *Never sold* items are usually dead buttons to archive. |
| 6 | **Mapped to the wrong recipe** | The Toast item names one product or size, its recipe deducts another (a reposado mapped to a blanco, a 1 oz pour deducting 2 oz). |
| 7 | **Used, but nothing deducted it** | From the variance columns: the count went down, theoretical usage is zero, and Toast sells it. A dollar figure on checks 4 to 6. |
| 8 | **Cost or unit problems in R365** | No cost, a cost too low for the bottle, a unit with no size in the guidelines, a 375 ml name on a 1 L unit. |
| 9 | **Property lists out of date** | An 86 item sold through but still live in Toast; a do-not-use item still on hand or live in Toast; a set price now above 20% pour cost. |
| 10 | **Naming and price clean-up** | Live Toast items without the category prefix (the 2023 names), SINGLE / DOUBLE, sizes not offered, a $0 base price. |
| 11 | **Requests not finished** | A requested product that arrived but is not yet in Toast or has no recipe. |

## 6. Import files

The workbook builds two kinds of import from its audit. The app produces
the same files, for the items the report selects:

- **Toast batch file for new items** (one file per size): Category 1–3, Name,
  Price, POS Name, Kitchen Name, Description, Calories, SKU, PLU. Name is the
  inventory item (plus ` 1oz` / ` 3oz`); POS and kitchen names drop the
  category prefix and add the size (`Aperol 2oz`). Price is the guideline
  price. For: missing pours (check 3) only. The batch file does not change
  the price of an item Toast already has.
- **Toast change list for the operator** (text): price changes (current →
  guideline), duplicates and 86'd items to archive, names to fix, and the
  items in the batch file, grouped by category. Prices of existing items
  are changed by hand in Toast, so this is the list the region sends to the
  operator.
- **R365 menu item update**: Name (`Maximon - AMARO Aperol`), Recipe
  (`MI AMARO Aperol 2oz`), Category 1–3. For: Toast items with no recipe or
  the wrong one (checks 5 and 6). Downloaded as .csv and sent to the
  procurement office, which imports it into the central database.

Corrections are chosen, not automatic: the report has a tick per row, and
only the ticked rows go into the files and the operator's change list.

## 7. The report

- **Header:** property, the date of each part, the guidelines used.
- **Since the last update:** the change call-outs (section 3).
- **Cards:** one per check, with its count; click to jump to it.
- **One section per check.** Each names who fixes it, says why it matters,
  and lists its items **grouped by category** (Tequila, Mezcal, Cordial …
  Wine, Beer, in the order of R365's categories). Groups open and close.
- **Copy as text** on every section, **Print / save as PDF**, and the
  import files.

## 8. Matching names

Names are compared after removing accents, punctuation, letter case, the
category prefix (TEQ, MEZCAL, CORD, BTL, GL …) and the size at the end.
`TEQ Tapatío Añejo 1oz` and `Tapatio Anejo 1oz` become the same name.

A close match (the same words apart from a vintage, a bottle size, or words
like *by* and *de*) is **suggested, not assumed**. It is confirmed once and
remembered for the property. Words that tell products apart (blanco,
reposado, añejo, extra, still strength, high proof …) never count as close.

## 9. The Maximon example

Built from the three Maximon files of 10 December 2026 and the Maximon
guidelines workbook, with a prototype of the matching rules. It is not
committed, because it holds R365 costs.

| | Maximon |
|---|---|
| Beverage items in inventory (liquor, wine, beer) | 549 |
| Live Toast beverage items | 1,694 |
| Recipes | 1,561 |
| 1. Conflicting Toast entries | 266 (181 with different prices) |
| 2. Pours under / over the guideline | 170 / 153 (200 of them within $2) |
| 3. In inventory, not in Toast | 59 (48 with bottles on hand) |
| 4. In inventory, no recipe | 84 (49 of them sold in Toast) |
| 5. Live in Toast, no recipe | 621 (449 never sold) |
| 6. Mapped to the wrong recipe or size | 22 |
| 7. Used, but nothing deducted it | 105 items |
| 8. Cost or unit problems | 21 |
| 9. Property lists out of date | 24 |
| 10. Naming and price clean-up | 226 |

What it shows:

- **Most conflicts are two generations of Toast items, both still live.**
  Items created in September 2023 (no prefix, e.g. `Don Julio 1942 1oz` at
  $40) sit next to those created since (`TEQ Don Julio 1942 1oz` at $31, the
  set price). Archiving the 2023 items clears most of sections 1 and 10. The
  workbook does not see these: it looks up one Toast price per name.
- **Wrong recipes are real**: `Don Julio Reposado 1oz` deducts Don Fulano
  Reposado, and `TEQ Don Fulano Blanco 1oz` deducts the añejo.
- **The lists drift**: several do-not-use items are still on hand or live
  in Toast, and some set prices are now well above 17% pour cost.

## 10. Questions

Answered by the workbook:

- Floor for 1 oz and 3 oz: the rail per oz × the size.
- Rounding: the price per oz is rounded up, then multiplied by the size.
- Expensive bottles: 25% above $25 an oz; allocated bottles 15%; set prices
  override everything.
- Names: a Toast item with no size is the standard pour.
- Ingredient-only items: the ignore list.
- Saving: one data set per restaurant, kept current, with change call-outs.

Answered by the region:

1. **High value rounding** to the next $100 an oz is intended.
2. **Flag** prices $1 or more off the guideline (a setting; it can change).
3. **Cost change call-out:** 10% and $0.50 a bottle (settings).
4. **Wine and beer** prices are checked, at their own percentages (section 4).
   The starting percentages are placeholders to confirm per property.
5. **Grouping:** by check, then category.
6. **Toast batch file** creates new items only; it does not change the
   price of an existing item. Price changes go on the operator's change
   list and are made by hand.
7. **R365 menu item file** is downloaded as .csv and sent to the
   procurement office for import into the central database.
8. **Base Price** is used for all beverages.
9. **Who:** the audit is run at regional level. Admins and inventory
   reviewers keep the data set and guidelines current; viewers read the
   report. Operators receive the change list.
10. **Toast history:** archived items and modifiers are dropped as the
    export is read.

Still open:

- Can R365 export recipe ingredients (recipe, item, quantity)? That would
  make the recipe link exact instead of read from the recipe name.

## 11. Build plan

Built like the inventory check and the labor review:

| File | Holds |
|---|---|
| `MenuAudit.gs` | Reads each part, compares a new upload with the one on file, matches names, runs the checks, builds the report and the import files. No Apps Script services, so it is tested in Node. |
| `MenuAuditApi.gs` | Endpoints: preview and save a part, edit the guidelines and requests, confirm a match, the report, the import files. |
| `MenuAuditView.html`, `MenuAuditScript.html` | The tab: Report, Items, Data, Guidelines. |
| `tests/menu_audit_tests.js` | Made-up sample files covering each check and each call-out. Real exports are never committed. |

New tabs in the data workbook, added by running `setup()` once more
(revised December 2026, see the note at the top):

| Tab | Holds |
|---|---|
| `Bev Audit` | One row per beverage inventory item per property: item, unit, cost, on hand, categories, Recipe Linked, Toast, Toast Price |
| `Bev Guidelines` | Settings and lists per property |
| `Bev Requests` | New product requests and their status |

An inventory upload replaces that property's rows and keeps the flags of
items still stocked; a Toast or R365 menu item upload rewrites the flags.
The date of each upload is read from the existing `Uploads` tab.

All four steps are built: reading and comparing each part, matching and
the checks, the tab, and the import files. Run against the Maximon files
locally, the audit takes well under a second.
