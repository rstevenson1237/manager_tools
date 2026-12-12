# P&L Tracker: data audit, December 2026

An audit of every P&L Tracker module against the live data workbook
(export of 11 December 2026), with recommendations for storage, loading and
trends. Figures here are row and cell counts only. No dollar amounts are
quoted, because the workbook holds company financials.

Contents: 1 Summary · 2 What is on file · 3 What is used · 4 How data is
loaded · 5 Storage · 6 Trends · 7 Data gaps · 8 Recommendations ·
9 Menu audit on the real data · 10 Method

---

## 1. Summary

- **The workbook is small for Sheets.** It holds about 521,000 cells, 5% of
  the 10 million cell limit. Size is not the problem. **Read volume is.**
  Every P&L view reads three whole sheets: Actuals, Detail and Budget, which
  is about 395,000 cells per request. The page bootstrap and Trends read
  about 249,000. Three other screens also read the whole P&L store, although
  each needs a few dozen rows: the inventory report, the Settings dialog and
  the P&L upload preview. Every month of history adds to every request.
- **Two thirds of the Budget sheet is the daily sales budget.** These are
  6,205 rows, each using 2 of 17 columns. They are needed only for
  month-to-date reports and the labor week, but every P&L view and the labor
  dashboard read them.
- **Detail (sub-accounts) is the largest sheet:** 146,000 cells, 28% of the
  workbook. It is needed for three things: explaining a flag in one
  property's period report, the budget review, and the sales and beverage
  sub-lines. Only that last use needs every property, and it needs about
  2,000 rows, not 21,000.
- **Trends cannot answer the questions that matter most for cost control.**
  Food and beverage cost show as dollars, not as a % of their own sales. The
  sales mix is not available. Month-to-date months are plotted as if they
  were whole months. The portfolio line changes when a property joins.
  Labor, inventory and the menu audit have no monthly series at all.
- **Unused features:**
  - Tags (notes and timing tags) and Bev Requests have no rows. (Bev
    Requests has since been removed: see section 8.)
  - No viewers or inventory reviewers are set up; all 92 uploads came from
    one account.
  - The first menu audit's six Bev sheets (68,000 cells) are no longer read
    by the code.

The top four recommendations (section 8) cut the cells read per P&L view by
about 70%. They also make room for a small **Monthly Facts** table: one row
per property-month joining P&L, labor, inventory and menu audit figures.
Trends would read that table.

## 2. What is on file

| Sheet | Rows | Cells | Share | Read by | Status |
|---|---:|---:|---:|---|---|
| Budget | 9,301 | 158,117 | 30% | All P&L views, labor dashboard, labor upload | Used. 6,205 daily rows; 870 GL rows are all zero |
| Detail | 20,927 | 146,489 | 28% | Period report, portfolio, budget review, inventory report, P&L upload | Used. 83 rows per property-month |
| Actuals | 8,235 | 90,585 | 17% | Every P&L view, bootstrap, trends, inventory report, settings | Used. 34% of rows are subtotals that can be recomputed |
| Bev Menu Items | 8,145 | 48,870 | 9% | Nothing (first menu audit) | Delete |
| Labor Items | 2,532 | 27,852 | 5% | Labor week report | Used. 65% of its text is the per-day JSON in Detail |
| Labor Jobs | 1,112 | 15,568 | 3% | Labor dashboard | Used |
| Bev Toast | 2,504 | 12,520 | 2% | Nothing (first menu audit) | Delete |
| Inventory Flags | 677 | 12,186 | 2% | Inventory report | Used. About 42 per count |
| Bev Items | 612 | 6,120 | 1% | Nothing (first menu audit) | Delete; replaced by Bev Audit |
| Labor Weeks | 79 | 1,501 | <1% | Labor dashboard, week report | Used |
| Uploads | 92 | 920 | <1% | Upload history, menu audit dates | Used |
| Inventory Checks | 16 | 288 | <1% | Inventory dashboard, report | Used |
| Bev Guidelines | 26 | 104 | <1% | Menu audit | Used (Maximon only) |
| Bev Parts, Bev Changes, Bev Matches | 6 | 54 | <1% | Nothing (first menu audit) | Delete |
| Tags, Bev Requests | 0 | 0 | — | Period report; menu audit | Built, never used |
| **Total** | | **521,184** | | | 5% of the Sheets limit |

What the history covers:

| Data | Coverage |
|---|---|
| P&L | 24 months (2025-01 to 2026-12) for 10 properties; 12 for ARG32. November is preliminary, December is month to date. |
| Uploads | 31 P&L uploads, all detailed; 23 of them trailing 12 months. 269 property-months were written 356 times (re-uploads of the same month, up to 4 times). |
| Budgets | 2027 for 10 properties. 2026 for only 2 (ARG24, ARG26). None for ARG21. |
| Labor | 6 consecutive weeks from 2 November, one week of 1 June and one scheduled week; 10 properties (none for ARG32). |
| Inventory | 16 counts, September to November 2026; none for ARG18. |
| Menu audit | Maximon only. |

## 3. What is used

| Module | Used on real data | Notes |
|---|---|---|
| P&L: portfolio, period report, trends | Yes: 24 months, 11 properties | The core. Reads the most data. |
| Budget review | Yes: 2027 budgets | Needs Detail for the sub-account checks. |
| Month to date | Yes: December | Needs the daily budget. |
| Notes and timing tags | **No rows** | Tags is empty. Either use it, or drop the tag buttons from the period report. |
| Inventory check | Yes: 16 counts | Light. The report reads the whole P&L store for one month's days on hand. |
| Labor review | Yes: 8 weeks | Labor Items grows about 320 rows a week (32 per property-week). |
| Menu audit | Maximon, 3 uploads | Rebuilt this week: one sheet, Bev Audit (about 550 rows a property). |
| Viewers, inventory reviewers | **None set up** | All uploads came from one account, so the access controls are untested in use. |
| New product requests | **No rows** | Keep it if regional teams will use it; otherwise remove it. |

## 4. How data is loaded

Each server call opens the workbook and reads whole sheets with
`readDataRows_`. There is no cache, so the same sheets are read again on
every call.

| Call | Reads | Cells today | Needs |
|---|---|---:|---|
| `getBootstrap` (every page load) | Actuals, Budget, Tags, config | 248,702 | The list of months and budgets |
| `getPortfolio`, `getPeriodReport`, `getBudgetReview` | Actuals, Detail, Budget, Tags | 395,191 | Portfolio: all properties' lines. Report and review: one property, plus its Detail. |
| `getTrends` | Actuals, Budget, Tags | 248,702 | A series of lines per month |
| `getInventoryReport` | Whole P&L store | 395,191 | One property-month of Actuals (about 33 rows) |
| `getSettings` | Actuals, Budget, Tags | 248,702 | The list of properties |
| P&L upload preview | Whole P&L store | 395,191 | The months being replaced |
| P&L upload save | Actuals twice, Detail; rewrites both sheets | about 330,000 read, 237,000 written | The months being replaced |
| `getLaborDashboard` | Labor Weeks, Labor Jobs, Budget | 175,186 | The weekly budget for each week |
| `getLaborWeek` | All of Labor Items | 27,852 (+16,000 a year) | One property-week (about 32 rows) |
| Menu audit, inventory dashboard | Their own small sheets | under 15,000 | — |

Smaller points:
- `roleOf_` and `canEditInventory_` each read `_Config` again within the
  same call.
- The P&L upload save rewrites all of Actuals and Detail to replace 12 months
  of one property.

**Growth:** each property-month adds about 33 Actuals rows and 83 Detail
rows. Each property-year adds about 460 budget rows: 365 daily, about 250 GL
and 40 line rows. With 11 properties that is about 4,300 Actuals, 11,000
Detail and 5,000 Budget rows a year. That is roughly 200,000 more cells
**read on every P&L request each year**. Labor Items adds about 180,000 cells
a year, read on every labor week report.

## 5. Storage

1. **Daily budget, 105,485 cells.** It is stored as one row per day with 17
   columns, of which 2 are used (gross and banquet). Twelve rows per
   property-year (one per month, a value for each day) would hold the same
   data in about 6,700 cells. In its own sheet, only month-to-date and labor
   would read it.
2. **All-zero budget GL rows, 14,790 cells.** These are 870 of 2,488 GL rows.
   Skip them when the budget is saved.
3. **Subtotals in Actuals, 30,492 cells.** The 1,512 computed rows (net
   sales, gross profit … net profit) and 1,260 section totals are worked out
   from the group and line rows. Two other columns repeat the same value on
   every row of a property-month: Pct (a % of net sales) and the month's
   stage, data-through date and upload ID. These can be rebuilt as the store
   loads. Lower priority: the saving is real but small, and the stored
   subtotals let the sheet be read by eye.
4. **The sub-lines live only in Detail.** The sales and beverage cost
   sub-lines (food, NA beverage, liquor, beer, wine, sake sales; liquor,
   beer, wine, sake cost) are recomputed from Detail on every load. Storing
   them in Actuals at upload takes 2,045 rows. Then nothing outside the
   period report and the budget review needs Detail.
5. **Labor Items' Detail column.** The per-day JSON is 65% of the sheet's
   text and is only shown in the week report. Keep it, but read it per
   property-week (section 8, item 6) and consider a retention window: for
   example, a year of Labor Items. Labor Weeks and Labor Jobs are the
   long-term record and stay compact.
6. **The first menu audit's six sheets, 68,000 cells**, are no longer read.
   Delete them.

## 6. Trends

### Today

- **Series:** 24 months. Ratios are always a % of net sales: operating
  income %, prime cost %, cost of sales %, labor %, expenses %. The other
  lines are dollar amounts.
- **Food cost (5002) and beer, wine & liquor (5185) show as dollars.** A
  cost trend in dollars mostly follows sales. What managers act on is food
  cost % of food sales, and beverage cost % of beverage sales. The period
  report already works these out (`COS_BASIS`), but Trends cannot: it loads
  without Detail, so the sub-lines that give the right denominator are
  missing.
- **Month to date is plotted as a full month.** December shows as a hollow
  point, but a dollar series drops sharply in the current month. The month's
  `Data Through` date is stored, but it is not used to scale the month or to
  leave it out.
- **The portfolio line is not same-store.** "All properties" adds whatever
  reported that month, so the series jumps when ARG32 starts (November
  2025). Each point already counts the properties that reported, but the
  page does not offer a same-store view.
- **Budget lines are mostly empty for 2026.** Only 2 of 11 properties have a
  2026 budget. The portfolio budget line is shown only when every reporting
  property has one, so it is blank for all of 2026.
- **Discounts and comps** (4560 against gross sales 4100) are already in
  Actuals but are not offered as a trend.

### A more advanced data set for review

A **Monthly Facts** sheet: one row per property-month, rebuilt whenever an
upload touches that month. It would have about 40 columns, adding about 132
rows a year for 11 properties, so Trends would read under 10,000 cells for
the whole history.

| Group | Columns | From |
|---|---|---|
| Sales | Net sales; food, NA beverage, liquor, beer, wine, sake sales; discounts and comps; gross sales; days in month; days with data (from Data Through) | P&L upload |
| Costs | Food cost, NA beverage cost, liquor, beer, wine cost; labor by group (management, FOH, BOH, payroll related); controllable expenses; occupancy; operating income | P&L upload |
| Budget | Budget for each of the above for the month | Budget upload |
| Labor | Actual and scheduled hours, overtime hours, overtime premium, hours added over the schedule, FOH / BOH / management hours. Weeks are split across months by day. | Labor upload |
| Inventory | Ending inventory by P&L line (food, liquor, beer, wine, NA beverage), price effect, quantity effect, items that went to zero | Inventory check (its summary JSON already holds these) |
| Menu audit | Items, % recipe linked, % in Toast, prices off the guideline | Menu audit upload (a snapshot of the counts) |
| Status | Stage (settled, preliminary, mtd), data through | P&L upload |

Trends this makes possible, beyond today's:

- **Cost % of its own sales:** food cost % of food sales; liquor, beer and
  wine cost % of their sales; NA beverage. Each with budget and last year.
- **Sales mix:** beverage share of net sales; wine share of beverage.
- **Discounts and comps % of gross sales.**
- **Labor productivity:** net sales per labor hour, overtime hours % of
  hours, overtime premium per week, schedule accuracy (actual against
  scheduled hours) by group.
- **Inventory:** days on hand and turns by line, month by month;
  inventory-adjusted cost of goods against the P&L cost line.
- **Beverage program:** beverage cost % against menu compliance (% linked,
  % priced on the guideline). This shows whether the menu audit moves cost.
- **Comparable views:**
  - same-store portfolio;
  - per-day figures, so months of different length and month-to-date
    compare fairly;
  - trailing 3 and 12-month averages;
  - year-over-year % change;
  - rank of each property against the portfolio median.

## 7. Data gaps

| Gap | Effect | Fix |
|---|---|---|
| 2026 budgets for 9 of 11 properties | No budget line in 2026 trends; budget review of 2027 cannot check how 2026's budget tracked | Upload the 2026 budget workbooks |
| No budget for ARG21 | No budget comparison at all | Upload it, or mark the property as having no budget |
| Labor history starts November 2026 (plus 1 June) | No labor trend or year-over-year | Upload weekly exports back to January 2025. Labor Weeks and Labor Jobs are compact: about 15 rows a property-week. |
| Inventory counts start September 2026; none for ARG18 | No inventory trend, days on hand only recently | Upload the monthly counts for 2025–2026 |
| ARG32 has 12 months of P&L and no labor location | Joins the portfolio mid-series; not in labor | Add its labor location mapping |
| Beverage guidelines: wine and beer percentages are the placeholders | All 48 priced wines at Maximon are flagged as off the guideline | Set each property's wine and beer cost % in **Menu audit → Guidelines** |
| `KEG Deposit (30)` is a Beer inventory item | Shows as needing a Toast button | Put it on the property's ignore list |

## 8. Recommendations

In order of value for the effort. Items 1–4 are the efficiency work; 5–8
build the trend data set.

| # | Change | Effect | Effort |
|---|---|---|---|
| 1 | **Move the daily budget to its own sheet**, one row per property-year-month with the days' values. Skip all-zero GL rows when saving. | Budget read on every P&L view and the labor dashboard drops from 158,117 to about 37,800 cells. Only month-to-date and labor weeks read the daily sheet. | Small: `budgetToRows_`, `rowsToStore_`, a one-time migration |
| 2 | **Store the sales and beverage sub-lines in Actuals at upload.** Read Detail only for the period report and budget review, and only that property's rows. Keep Detail sorted by property and month so one property's rows are a single range. | Portfolio, bootstrap, trends, settings and the inventory report no longer read Detail (146,000 cells). The period report reads about 13,000 Detail cells instead of 146,000. | Medium: `parsedToRows_`, `loadStore_` options, a sorted write in Import |
| 3 | **Load only what each call needs.** The inventory report reads one property-month. Settings reads the property list from config plus distinct Actuals property codes. Read `_Config` once per call. | The inventory report and settings read Actuals only (about 90,000 cells, or a few thousand once Actuals is read by property range) instead of 395,000 and 249,000. | Small |
| 4 | **Cache the store between calls.** Keep a data version in Script Properties, bumped by every write. Keep the parsed store compressed in CacheService (gzip, in 90 KB chunks), keyed by version. | Repeat views (switching month, property or grouping) skip the sheet reads entirely; one upload makes the next read fresh. | Medium |
| 5 | **Build the Monthly Facts sheet** (section 6), filled by the P&L, budget, labor, inventory and menu audit uploads. Point Trends at it. | Trends read under 10,000 cells, and the new series become possible. | Medium–large, in steps: P&L and budget first, then labor, then inventory and menu audit |
| 6 | **Read Labor Items per property-week**, kept sorted, with an optional retention window (a year). | The labor week report stops growing with history. | Small |
| 7 | **Trend fixes that need no new data:** add discounts and comps %; leave the month-to-date month out of dollar series, or scale it by days (Data Through is stored); add a same-store option to the portfolio line. | More honest trends now. | Small |
| 8 | **Clean up:** delete the six old Bev sheets; decide on Tags and Bev Requests (use or remove); set up viewers and reviewers, or simplify the access code if it stays single-user. | 68,000 cells less, less code to keep. | Small |

Items 1–4 together take the cells read per P&L view from about 395,000 to
about 120,000 (the period report adds about 13,000 for its property's
Detail), and close to zero on a cached repeat view. They also stop the cost
of each view growing with every month of history.

### Done so far

All eight items are in the code. The first call after the update moves the data over
(`migrateData_`, in Code.gs). Some details changed from the table above:

| # | As built | Why it differs |
|---|---|---|
| 1 | The daily budget stays in Budget, as one `days` row per property-month (JSON in the Name column), not a sheet of its own. GL rows budgeted at zero all year are folded into one `glzero` row per property-year, not dropped. | One row per month is small enough to read with the rest, and Budget's save and delete code stays as it was. The budget review needs to know a GL row exists at zero: it tells "budgeted at zero" from "no budget line", and decides which categories the budget breaks down. |
| 2 | As planned. Months saved before get their sub-lines from Detail during the move. | |
| 3 | `_Config` is read once per call. The inventory report, settings, bootstrap, trends, portfolio and upload previews read no Detail. | Settings and the inventory report still read all of Actuals. With the cache this costs little, so per-property reads of Actuals were left out. |
| 4 | The sheet rows are cached rather than the parsed store: Actuals, Budget and Tags whole, and Detail per property. Each tab has its own version in Script Properties, and the row count is part of the cache key. `clearDataCache()` resets it after an edit by hand. | Caching rows per tab means one write clears only that tab. A separate version per tab means two writes at the same moment cannot undo each other. |
| 5 | *Monthly Facts*: one row per property-month, 100 columns (the stage and days; actual and budget for 33 P&L keys; 12 labor, 10 inventory and 5 menu audit fields). It is rebuilt in full after every change that touches it, rather than one month at a time. A menu audit change updates only the current month's snapshot, and past snapshots are carried through each rebuild. Trends read nothing else. | A full rebuild takes milliseconds and cannot leave a month stale. The menu audit keeps only today's state, so its past months can only come from the snapshots. |
| 6 | Labor Items are read by week: the week report reads that week's block, then picks the property. Replacing a week re-sorts the tab by week, then property. **Retention:** Labor Items are kept only for the current week, every week ahead, and each property's latest past week. Labor Weeks and Labor Jobs (sales, hours and pay by job code, so FOH and BOH) are kept for every week. An older week's report shows the totals, groups, job codes and overtime from the job codes, without the people. | New weeks are added at the end, so a week is already one block. The people-level analysis is only acted on for the week just finished and the weeks ahead; the long-term record is Labor Weeks and Labor Jobs, and Monthly Facts. |
| 7 | Discounts and comps % of gross sales, and about 40 other lines (section 6). In a month to date, dollar lines are projected to a full month from the daily sales budget (or the days of data) and marked as projected; percentages are not projected. *Same store* for All properties. Last year for All properties is shown only where every property in the point had last year. | Projecting keeps the month on the chart and comparable; the tooltip and table still give the figure so far. |
| 8 | **Clean-up, data layout 4.** The first call after the update deletes the tabs nothing reads: Tags, the six Bev tabs of the first menu audit, Bev Requests, and the first inventory review's four tabs (12 in all; on the export, about 68,000 cells). **Tags are removed:** no manager notes on a month, no "timing / accrual" tags on flags; every flag is a major question, and the normal range uses every month on file except the highest and lowest. **Single-user:** only the global admins can open the app, and they can do everything. The Viewers and Inventory (reviewers) settings, the inventory-only role and every per-role check in the pages are removed; `_Config` keeps properties, the flag rule and labor. | The tabs had no rows (Tags, Bev Requests) or were no longer read. Every upload came from one account, so the roles were untested in use. Sharing the app later means putting the roles back. |

Measured on the export (run locally; no figures leave the machine):

| | Before | After |
|---|---:|---|
| Budget rows | 9,301 | 2,447 |
| Budget cells | 158,117 | 41,599 |
| Actuals rows | 8,235 | 10,280 (2,045 sub-line rows added) |
| Cells read by a P&L view, first read | 395,191 | 154,679, plus at most 2,277 Detail rows for one property's period report |
| Cells read by a repeat view | 395,191 | none from the data tabs (cached); `_Config` only |

Every view was compared with the old reads on the real data: the
portfolio for the last six months (month, quarter and year), 64 period
reports, trends, and every budget review. All came out the same.

Monthly Facts on the export: 372 rows (252 with actuals, 120 budget only)
for 11 properties, 37,200 cells, built in about 25 ms. Seven trend lines for
every property over 24 months (1,848 points) were compared with the old
trend code: actual, budget and last year all match. December 2026 is month
to date in all ten properties with 7 days of data; projected, portfolio net
sales comes to 95% of December 2025. The export has no Labor Weeks, Labor
Jobs or Inventory Checks rows yet, so those fields fill in as weeks and
counts are uploaded.

The menu audit now stamps each item with the time an inventory upload
first added it (the Added column of Bev Audit). The report has a **New
products** section, for information, that lists the latest upload's new
items and how far each has got. This replaces the request sheet.

## 9. Menu audit on the real data

The menu audit was rebuilt this week to keep a single sheet. Run against
Maximon's exports of 10 December 2026 (549 beverage items):

| | Liquor | Wine | Beer |
|---|---:|---:|---:|
| Items | 451 | 80 | 18 |
| Recipe linked | 378 | 71 | 15 |
| In Toast under the right name | 378 | 48 | 9 |

- **Toast names:** liquor exactly as the item; wine `BTL` or `GLS` + the
  item; beer `BTL` or `CAN` + the item without `BEER`, or drafts exactly as
  the item.
- **Wine bottles follow the convention** (`BTL <item>`); the old exact-name
  rule found none of them.
- **Glass buttons do not follow it yet** (`GL BOYA ROSE`,
  `GLS Boya Sauvignon Blanc`), so no wine is marked in Toast by its glass
  button.
- **Report counts:**

  | Section | Count |
  |---|---:|
  | Needs updating in Toast | 114 |
  | Needs a recipe link | 85 |
  | Toast price off the guideline | 135 (79 liquor, 48 wine, 8 beer) |
  | Cost or unit problems | 20 |

  The wine count reflects the placeholder wine percentages (section 7).
- **Storage:** the Bev Audit sheet for Maximon is 549 rows. The first
  version stored about 11,300 rows for the same property.

## 10. Method

- **Workbook profile:** the export was profiled sheet by sheet: rows,
  columns, cells, text length, distinct periods and properties, and values
  by kind.
- **Code map:** every `readDataRows_`, `writeDataRows_` and
  `appendDataRows_` call was mapped to its endpoint.
- **Cells per call:** the sheets each endpoint reads, at today's sizes. They
  are counts, not timings: reading time in Apps Script grows with the cells
  read, but it also varies with load.
- **Menu audit:** the new rules ran in Node against the first version's
  stored Maximon data (inventory, live Toast items, R365 recipes). That data
  is equivalent to the three exports.
- **Not checked:** the real exports themselves, and the per-property
  guideline settings other than Maximon's.
