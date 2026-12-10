# Beverage menu audit: R365 ⇄ Toast (proposal)

A new tab in the P&L Tracker. For one property at a time, it checks that
what the bar **stocks** (R365 inventory), what it **sells** (Toast), and the
**recipes** that connect the two (R365) agree. Prices are checked against
what each bottle cost. The result is a report, grouped by category, that can
go to the management team as it is.

This is the plan. Nothing is built yet. An example report built from the
Maximon files is described in section 7.

---

## 1. Workflow

1. In **Menu audit → Run**, choose the property.
2. Choose its three files at once. Each file's type is detected from its
   columns, so the order does not matter.
3. The preview shows what was read: item counts, the property's pour
   settings, and any file problems. Nothing is saved yet.
4. Press **Run audit**. The report opens. It can be printed or saved as a
   PDF, and each section can be copied as text into an email.
5. Optional: **Save** the run. A saved run is compared with the next one, so
   the report can show what was fixed and what is new.

## 2. The three files

| File | From | Columns used | What it gives the audit |
|---|---|---|---|
| Inventory | R365 *Variance Details* (or the count export) | Item Name, Unit of Measure, Current $ Cost, Current Qty, Item Category 1–3; Actual and Theoretical when present | What is stocked, the cost per bottle, the bottle size, and how much is on hand |
| Toast menu items | Toast *Menu Item Export* | Name, Base Price, Archived, Modifier, Created Date | What the bar can ring in, and at what price |
| R365 menu items | R365 *Menu Items* | Name, Is Recipe Assigned, Recipe, Category 1–3 | Which Toast item deducts which recipe |

How the three connect:

```
Toast item  "TEQ Cimarron Blanco 1oz"   $6
   │ same name, prefixed with the property
R365 menu item  "Maximon - TEQ Cimarron Blanco 1oz"   recipe assigned: Yes
   │
Recipe  "MI TEQ Cimarron Blanco 1oz"
   │ recipe name = "MI " + inventory item + pour size
Inventory item  "TEQ Cimarron Blanco"   BTL (1 L), cost, on hand
```

Notes on the files:

- **The Toast export is in Windows encoding** (accents arrive as `�` if read
  as UTF-8). The R365 export is UTF-8 with a byte order mark. Both are
  handled.
- **The R365 menu items file covers everything the property has ever sold**,
  food included: 8,145 rows for Maximon. Only beverage items are audited.
  R365 creates a menu item the first time Toast sells it, so a Toast item
  with no R365 menu item has never been sold.
- **The recipe file has no ingredient lines.** The audit links a recipe to
  an inventory item by its name. For Maximon, 863 of 1,561 recipes match a
  current inventory item. Most of the rest are for bottles no longer
  stocked, or cocktails. An R365 export of recipe ingredients would make the
  link exact (see section 9, question 8).

## 3. Settings per property

| Setting | Example (Maximon) | Notes |
|---|---|---|
| Standard pour | 2 oz | 1.5 oz or 2 oz. A Toast name with no size is the standard pour. |
| Other sizes offered | 1 oz, 3 oz | Optional. Toast names end in the size: `… 1oz`, `… 3oz`. |
| Target pour cost | 17% | Company standard. |
| Floor price | $14 per standard pour | Optional. The lowest price for a standard pour. |
| Categories that are ingredients only | none | Items in these are not expected in Toast (for example bitters or bar consumables). |

Settings are kept in the data workbook with the other settings, and shown on
every report.

## 4. Pricing rule

For each Toast pour linked to an inventory item:

```
cost per oz   = bottle cost ÷ oz in the bottle        (1 L = 33.8 oz, 750 ml = 25.4 oz)
target price  = cost per oz × pour size ÷ 17%, rounded up to the next dollar
floor         = floor price × pour size ÷ standard pour   ($14 per 2 oz → $7 for 1 oz, $21 for 3 oz)
target        = the higher of the two
```

Worked example. A 1 L bottle costing $30 is $0.89 an oz. A 2 oz pour at 17%
is $10.46, rounded up to $11. The floor is $14, so the target is $14. The
1 oz pour's target is $7 (floor), and the 3 oz pour's is $21.

A pour is flagged as:

- **Under-priced** when its price is more than $1 below target (it is losing
  margin, or it is under the floor);
- **Over-priced** when it is more than 15% (and at least $2) above a
  cost-based target. This is often right for rare bottles, but it also
  catches prices that were never lowered after a cost drop, and costs that
  are wrong in R365.

Every flag shows cost per oz, price, target, the gap, and the pour cost %.

## 5. What to audit

### Required

| # | Check | How it is found | Who fixes it |
|---|---|---|---|
| 1 | **Conflicting Toast entries** | Two or more live Toast items sell the same inventory item at the same size. Marked *prices differ* or *same price*. | Bar manager, in Toast |
| 2 | **Price against cost** | Section 4. Split into under-priced and over-priced. | GM / beverage director |
| 3 | **In inventory, not in Toast** | No live Toast item is linked to the inventory item. Split into *on hand* (cannot be sold) and *none on hand* (likely discontinued: make it inactive in R365). | Bar manager |
| 4 | **In inventory, no recipe** | No recipe is built on the item, so nothing sold deducts it. Items that Toast does sell come first. | R365 admin |

### Recommended

| # | Check | Why it matters |
|---|---|---|
| 5 | **Live in Toast, no recipe** | The sale deducts nothing from inventory, so the bottle shows as variance. *Never sold* items are usually dead buttons to archive. |
| 6 | **Mapped to the wrong recipe** | The Toast item names one product or size, but its recipe deducts another (for example a reposado mapped to a blanco recipe, or a 1 oz pour deducting 2 oz). Both bottles show variance. |
| 7 | **Used, but nothing deducted it** | From the variance columns: the count went down, theoretical usage is zero, and Toast sells the item. This puts a dollar figure on checks 4 to 6. |
| 8 | **Cost or unit problems in R365** | No cost, a cost that is too low for the bottle (for example $1 for a 750 ml wine), a bottle size that cannot be read, or a name that says 375 ml on a 1 L unit. The price check cannot be trusted until these are fixed. |
| 9 | **Naming and price clean-up** | Live Toast items without the category prefix (the 2023 names), sizes the property does not offer (SINGLE, DOUBLE, 1.5 oz at a 2 oz property), and items with a $0 base price. |
| 10 | **Price ladder** (later) | The 1 oz, standard and 3 oz prices of one item should scale by the oz. |
| 11 | **Fixed since last audit** (later) | With saved runs: what was fixed, what is new, and what is still open. |

## 6. The report

- **Header:** property, files and dates, the settings used.
- **Cards:** one per check, with its count. Click one to jump to it.
- **One section per check**, in the order above. Each names who fixes it,
  says why it matters in one sentence, and lists its items **grouped by
  category**: Tequila, Mezcal, Cordial, Rum … Wine, Beer. Groups open and
  close, and the largest groups show 25 rows until **Show all** is pressed.
- **Copy as text** on every section: the list, grouped, ready to paste into
  an email to the person who fixes it.
- **Print / save as PDF.**

The other way to group the report is by category first (everything about
Tequila together, then Mezcal), which suits handing one category to one
person. Both can be offered; see question 6.

## 7. The Maximon example

Built from the three Maximon files of 10 December 2026 with a prototype of
the matching rules. It is not committed, because it holds R365 costs.

| | Maximon |
|---|---|
| Beverage items in inventory (liquor, wine, beer) | 549 |
| Live Toast beverage items | 1,694 |
| Recipes | 1,561 |
| 1. Conflicting Toast entries | 266 (181 with different prices) |
| 2. Under-priced / over-priced pours | 182 / 67 |
| 3. In inventory, not in Toast | 63 (52 with bottles on hand) |
| 4. In inventory, no recipe | 86 (49 of them sold in Toast) |
| 5. Live in Toast, no recipe | 621 (449 never sold) |
| 6. Mapped to the wrong recipe or size | 22 |
| 7. Used, but nothing deducted it | 106 items |
| 8. Cost or unit problems | 21 |
| 9. Naming and price clean-up | 226 |

What it shows:

- **Most conflicts are two generations of Toast items, both still live.**
  The items created in September 2023 (no prefix, e.g. `Don Julio 1942 1oz`
  at $40) sit next to those created in 2024–2025 (`TEQ Don Julio 1942 1oz`
  at $31). Archiving the 2023 items in Toast clears most of sections 1 and 9.
- **Wrong recipes are real**: `Don Julio Reposado 1oz` deducts Don Fulano
  Reposado, and `TEQ Don Fulano Blanco 1oz` deducts the añejo.
- **Very expensive bottles break the 17% rule.** A pour of a bottle that
  costs thousands comes out at a target above $2,000. These need their own
  rule (question 4).

## 8. Matching names

Names are compared after removing accents, punctuation, letter case, the
category prefix (TEQ, MEZCAL, CORD, BTL, GL …) and the size at the end.
`TEQ Tapatío Añejo 1oz` and `Tapatio Anejo 1oz` become the same name.

A close match (the same words apart from a vintage, a bottle size, or words
like *by* and *de*) is **suggested, not assumed**. The manager confirms it
once, and the confirmation is remembered for that property, as the labor
review remembers locations. Words that tell products apart (blanco,
reposado, añejo, extra, still strength, high proof …) never count as close.

## 9. Questions to settle before the build

1. **Floor for 1 oz and 3 oz pours.** Scale it by the oz ($14 per 2 oz →
   $7 and $21), or set a floor per size?
2. **Rounding.** Round targets up to the next dollar, as above?
3. **How far off before a flag.** $1 under target and 15% over, as above?
4. **Very expensive bottles.** A separate rule above a cost per oz (for
   example 25% pour cost above $10 an oz), or leave them to judgement and
   only list them?
5. **Wine and beer.** Check them too, with their own targets (for example
   bottle wine at 30%, a 5 oz glass at 22%, draft by the pint)? The example
   checks their links and conflicts but not their prices.
6. **Grouping.** By check then category (the example), by category then
   check, or both?
7. **Names.** Is a Toast name with no size always the standard pour? Are
   SINGLE and DOUBLE retired everywhere?
8. **Better exports.** Can R365 export recipe ingredients (recipe, item,
   quantity)? That makes the recipe link exact and gives each recipe's real
   pour size. Can Toast export with the menu each item sits on, and with
   menu-specific prices? If a property prices by menu, *Base Price* is not
   what the guest pays.
9. **Saving runs.** One-off reports, or save each run so the next report
   shows what was fixed?
10. **Who runs it.** Admins only, or inventory reviewers too?

## 10. Build plan

It is built like the inventory check and the labor review:

| File | Holds |
|---|---|
| `MenuAudit.gs` | Reads the three files, matches names, runs the checks, builds the report. No Apps Script services, so it is tested in Node. |
| `MenuAuditApi.gs` | Endpoints: preview, run, save, settings, confirm a match. |
| `MenuAuditView.html`, `MenuAuditScript.html` | The tab: run, report, settings. |
| `tests/menu_audit_tests.js` | Made-up sample files covering each check. Real exports are never committed. |

New tabs in the data workbook, added by running `setup()` once more:

| Tab | Holds |
|---|---|
| `Menu Audit Runs` | One row per saved run: property, date, files, settings, counts per check |
| `Menu Audit Findings` | The findings of saved runs, one row each |
| `Menu Item Map` | Confirmed matches per property |

Property settings go in `_Config` under a new `menuAudit` key.

Order of work:

1. Parsing and matching, with tests.
2. The checks and the report, run against the Maximon files locally.
3. The tab, the settings and the confirmed matches.
4. Saved runs and *fixed since last audit*.
