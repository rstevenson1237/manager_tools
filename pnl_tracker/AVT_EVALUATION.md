# Actual vs Theoretical report: evaluation for the inventory check

December 2026. Can the R365 *Actual vs Theoretical Analysis* export make the
inventory check (section 6 of the README) and the menu audit (section 9)
better? Tested on **Bygone (ARG1M), beverage inventory, November 2026**
(begin count Oct 31, end count Nov 30), against the data workbook as it
stands: the October and November inventory checks, the Bev Audit list and
the settled November P&L.

**Short answer: yes, and it can replace the count export as the check's
upload.** It carries everything the check reads today: begin (previous) and
end (current) quantity and value for every item, which give the price and
quantity split, and Category 1, which is the inventory account. It loses
two smaller things (section 2). It also adds the two things the check has
never had: **purchases** and **theoretical usage from sales**. With them,
most of a month's high-impact questions answer themselves, and the ones left
are sharper. It also measures the recipe-link gap in dollars, which gives the
menu audit a way to rank its work.

---

## 1. What the file is

| Part | Content |
|---|---|
| Header | Location and inventory location (`Bygone - BYGONE BEVERAGE`), begin and end count dates, **net sales for the whole property** ($594,357.51) |
| Settings | Count timing (end of day), cost source (unit cost), unit of measure (reporting UofM) |
| One row per item (2,082) | Category 1–3, item, UofM, cost; for quantity and dollars: **Begin, Purchase, Transfer, End, Actual (usage), Theo, Variance, Waste, Donation**, unexplained variance, efficiency %, and % of sales |
| Repeated on every row | Subtotals for each category level and the report's grand totals |

**It adds up.** On every row, Begin + Purchases + Transfers − End = Actual,
to the cent. The item totals equal the report's grand totals.

**It ties to what is on file:**

| Check | AvT | On file | Difference |
|---|---|---|---|
| Begin (Oct 31 count) | $440,251.80 | October check, $440,211.57 | $40 |
| Net sales in the header | $594,357.51 | November P&L NET_SALES, $594,358 | none |
| Soft beverages usage | $4,683 | 5190, $4,705 | $22 |
| Beer usage | $711 | 5400, $705 | $6 |
| End, wine | $356,701 | November check, $344,690 | **$12,011** (section 4) |
| End, liquor (with bar consumables) | $108,056 | November check, $108,315 | $259 |

## 2. Problems to handle when reading it

- **Category 2 and 3 are wrong.** The export repeats the first subgroup on
  every row: every Liquor item says *Absinthe*, every Wine item *France*,
  and the drafts say *Bottle or Can*. Use Category 1 only, and take
  Categories 2 and 3 from Bev Audit.
- **The % of sales columns use the whole property's sales.** The report puts
  beverage cost at 26.05% actual and 8.72% theoretical, against $594k of
  total sales. It has to be worked out again against each category's own
  sales from the P&L (4310 liquor $141,125, 4510 wine $77,264, 4410 beer
  $6,046).
- **Items that are bought but never counted come through as usage.** The
  beverage inventory location also carries Food ($85k), Supplies ($36k,
  uniforms), *Z - Items* ($9k, reservation system and so on) and Employee
  Meal ($2k). The check keeps Liquor, Wine, Beer, Soft Beverages and the
  uncategorised cordials, and drops the rest.
- **Item names are the join key.** All 1,380 Bev Audit items for ARG1M are
  in the AvT. The 159 AvT beverage items that are not in Bev Audit are
  mostly bitters, bar mixes and juices (which Bev Audit leaves out on
  purpose) and wines added since the last Bev Audit upload.
- **The previous count is there: Begin.** BeginQty and BeginAmt are the
  begin-date count, and EndQty and EndAmt are the end-date count, so the
  check's price and quantity split works from the AvT alone. **Take the
  unit cost from Amt ÷ Qty, not from the `Cost` column.** `Cost` is the
  item's cost when the report was run, and it differs from the counted
  cost on 443 items (for example, a draft counted at $159.45 with Cost
  $160.00).
- **Category 1 is the inventory account.** On every item picked in the
  checks on file, the count export's inventory account (Liquor, Wine, Beer,
  Soft Beverages, Food Inventory) matches the AvT's Category 1. That is all
  the P&L lines need: Liquor goes to 5300, which already includes bar
  consumables, Wine to 5500, Beer to 5400, Soft Beverages to 5190 and Food
  to 5002.
- **Two things are lost without the count export:**
  - *Not counted against zero.* The count export tells an item left blank
    from one counted at zero (22 items not counted at Bygone in October).
    In the AvT both read as End 0. The *went to zero* rule still catches
    them, but its question cannot say which it was.
  - *The cost account below the inventory account.* Bar consumables cannot
    be shown apart from liquor cost, nor food by sub-account (Category 2 is
    broken). The P&L lines are unaffected; only the *Inventory by account*
    table loses those lines.

## 3. What it adds to the inventory check

Today each picked item gets a question like *"Down 26.5 bottles. Did this
much really sell?"* The AvT answers it from purchases and sales. Tested on
the **69 items picked in November's check (15 high-impact)**:

| Outcome | Rule | High-impact items |
|---|---|---|
| **Explained by sales** | Usage within 25% of theoretical | 2: Cabernet Faust (used 26.5, sold 28.7), Gin Monkey 47 |
| **Explained by purchases** | The count went up by what was bought, less what was used | 5: Sancerre Boulay, Kongsgaard, two Vieux Telegraphe, Tua Rita (11 → 11 in the month; the flag came from the count export's previous quantity) |
| **No purchase recorded** | End > Begin + Purchases: the count went up with nothing bought | **7**: six Laurent Perrier Champagnes and Hennessy VS |
| **Usage differs from sales** | Usage more than 25% away from theoretical | **1**: Vodka Birdie & Buck (bought 38, used 23, sales deducted 36: 13 bottles more on hand than sales suggest) |
| Used, no theoretical | Usage with no sales deduction: a recipe link gap, which goes to the menu audit and is not asked of the store | 0 high-impact, 25 smaller |

So **7 of the 15 high-impact questions are answered by the data**. Of the 8
left, 7 become one specific question: *"These came in with no invoice or
transfer in R365. Was an invoice missed, or are they counted in the wrong
place?"* Birdie & Buck keeps a sharper version of today's question, with the
figures to go with it.

### What that turns up in November

- **Laurent Perrier Champagne: 12 items went from $6,543 to $31,237 with
  $720 bought**, so usage is −$23,973. Ultra Brut alone went from 9 to 45
  bottles with none bought. Either an invoice (or a transfer, or a
  consignment) is missing, or the bottles are counted here but belong
  somewhere else.
- **Hennessy VS went from 0 to 55.3 bottles ($2,554) with none bought.**
  Monkey Shoulder (2.5 → 17.2) and Casamigos Reposado (5.1 → 13.6) look the
  same.
- In all, **164 beverage items show negative usage (−$39,422)**, and 21 of
  them came from zero with nothing bought ($12,922).

### Why it matters for the P&L

November beverage cost on the P&L (5185) is **$27,960, or 12.5% of beverage
sales**. Sales-based theoretical for liquor, wine and beer is $46,273. Take
out the recipe error below and it is about **$37,300 (16.6%)**. Most of
the gap is the Champagne. If its invoice is posted in December, **December's
cost will jump by about $24,000**. The P&L report can show this as a note on
the beverage cost line: *"Actual usage is $X below theoretical. Inventory went
up $Y with no purchases recorded."*

## 4. Problems it shows in the data itself

- **A recipe that deducts far too much.** RYE Sazerac 6yr: sales deducted
  **363 bottles; 13 were used**. That is $8,960 of theoretical that does not
  exist, almost certainly a unit error in a recipe (a bottle where an ounce
  was meant). It alone accounts for most of liquor showing theoretical
  ($28,974) above actual ($17,949). Rum Zacapa 23yr and Casamigos Blanco also
  show theoretical at more than 5 times actual.
- **The November count changed after it was checked.** The wine end value in
  the AvT is $12,011 more than the November check uploaded today. The two
  files were pulled at different times, so the count was edited in R365 in
  between. The upload should check that AvT Begin equals last month's count
  and AvT End equals this month's count, as the count upload already checks
  the previous total.

## 5. What it adds to the menu audit

Bev Audit's *Recipe linked* says only whether a recipe named for the item
exists. The AvT shows whether sales actually deducted the item, and what the
gap costs.

**How much of usage is covered by theoretical** (items with positive usage):

| Category | Usage | With theoretical | Coverage |
|---|---|---|---|
| Liquor | $24,884 | $20,034 | **81%** |
| Wine | $28,814 | $17,628 | **61%** |
| Beer | $741 | $376 | 51% |

**Recipe linked compared with what sales did** (1,380 items):

| Recipe linked | Theoretical > 0 | Used, no theoretical | Not used |
|---|---|---|---|
| Yes (721) | 239 | **107 ($5,486)** | 375 |
| No (659) | **57 ($5,152)** | **122 ($10,416)** | 480 |

- **No, used, no theoretical (122 items, $10,416):** the real "needs a
  recipe link" list. **Ranked by dollars used, the top 10 are $6,375 and the
  top 25 are $9,797**, out of $17,063 across all 170 unlinked items with usage.
  At the top: Torre Oria Cava ($1,399, 168 bottles, the house sparkling),
  St George Spiced Pear ($889), Seedlip Notas de Agave ($871), Pichler
  Grüner ($600), Boulay Sancerre ($530).
- **Yes, used, no theoretical (107 items, $5,486):** the recipe exists but
  nothing sold deducted it. The Toast button is not on that menu item, the
  menu item is not selling, or the bottle is used some other way (for
  example, Côte Rôtie Saint Cosme, 12 bottles; Veuve Rose, 9; Hendrick's,
  13). These need a different fix from a missing link.
- **No, but theoretical > 0 (57 items, $5,152):** sales do deduct the item,
  so the flag is wrong. The link is there under a recipe name the
  "MI + item" rule does not recognise. The AvT can set these to Yes.

## 6. Recommended changes

**Inventory check (Inventory → Upload)**

1. Accept the AvT as the upload for a property and month, in place of the
   count export. Detect it from its columns (`BeginQty`, `PurchaseQty`,
   `TheoQty`). Read Category 1 and the item columns only. Run the current
   rules on Begin as previous and End as current, with unit costs from
   Amt ÷ Qty. Keep accepting the count export, for a count that needs
   *not counted* told apart from zero, or the bar consumables line.
2. On upload, check that AvT Begin equals last month's check, by
   Category 1, and say which category differs. This replaces today's
   "follows last month's check" test. If a count export for the same month
   is also on file, check that AvT End equals it.
3. Give each picked item an outcome: *explained by sales*, *explained by
   purchases*, *no purchase recorded*, *used with no theoretical*, or *usage
   differs from sales*. Only the last two outcomes with a dollar impact of
   $1,000 or more become questions for the store. *Used with no theoretical*
   goes to the menu audit.
4. Add a *No purchase recorded* section, ranked by dollars, whether or not
   the rules picked the item. It catches the Champagne even if it had not
   been picked.
5. Add *Actual against theoretical* by category, as a share of that
   category's sales from the P&L, and add the note on the beverage cost
   line of the P&L report.
6. Keep only the summary per count (usage, theoretical, purchases, coverage
   by category) and the outcome on each flag. The 2,000 item rows are read
   and dropped, as the count export's are today.

**Menu audit**

1. Accept the same AvT file in **Menu audit → Data** (or reuse it from the
   inventory upload). For each item, keep usage $, theoretical $ and the
   month.
2. Rank *Needs a recipe link* by usage $, largest first, with a running
   total, so the first 10 or 25 links can be sent as a batch.
3. Split out *Linked but not deducting* (Yes, used, no theoretical) as its
   own section: check the Toast button and the menu item.
4. Set *Recipe linked* to Yes when the AvT shows theoretical for the item,
   whatever the recipe is named.
5. Add *Recipe deducts too much*: theoretical more than 3 times actual and
   over $100 (Sazerac, Zacapa, Casamigos Blanco). These go to procurement as
   recipe fixes.
6. Show coverage by category (81% / 61% / 51%) on the report and in Monthly
   Facts, so the trend shows whether the link work is paying off.

**Suggested order:** menu audit 1, 2 and 4 first (small, and they start
closing the link gap at once), then inventory 1 to 4, then the rest.

## 7. Method

The AvT CSV was read with its header on row 7. Amounts were parsed with
brackets as negatives. Items were joined to Bev Audit (ARG1M) and to the
November Inventory Flags (count `InventoryCountItemDetails (40).csv`) on
item name, case and spacing aside. P&L figures are from Actuals and Detail
for ARG1M, 2026-11, settled. "Explained by sales" means usage within 25%
of theoretical, or within 1 unit.
