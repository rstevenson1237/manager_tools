# P&L Tracker

One web app for a manager who looks after several properties. Upload the
Restaurant 365 P&L each week and again once the month settles. The app keeps
every month in one Google Sheet. For each property and month it builds a
report against budget and last year, flags what moved and why, and shows the
whole portfolio side by side. **Operating income is the headline number.**
The **Inventory** tab is the regional check of each property's month-end
inventory count (section 6). The **Labor** tab is the weekly sales and labor
review (section 7). The **Menu audit** tab checks each property's beverage
items and prices across R365 and Toast (section 9). The **Payroll** tab
checks each property's pay period between Toast and PDP before payroll is
submitted (section 10).

It is built the same way as `inventory_audit` and `payroll_audit`: a
standalone Apps Script project, Vue 3 from a CDN, no build step, and
embeddable in Google Sites.

---

## 1. Set up (once)

1. Create a standalone Apps Script project and add these files from this
   folder: `Code.gs`, `Import.gs`, `Parse.gs`, `Budget.gs`, `Store.gs`,
   `Analysis.gs`, `Review.gs`, `InventoryRules.gs`, `InventoryCheck.gs`,
   `InventoryApi.gs`, `Labor.gs`, `LaborApi.gs`, and the HTML
   files `Index`, `PnlView`, `PnlScript`, `BudgetView`, `BudgetScript`,
   `UploadView`, `UploadScript`, `SettingsView`, `QuestionsScript`,
   `InventoryView`, `InventoryScript`, `LaborView` and `LaborScript` (named
   exactly so, without `.html`). Replace `appsscript.json` with the one here
   (Project Settings → "Show appsscript.json"). It turns on the **Drive**
   advanced service (v3), which converts uploaded budget .xlsx files.
2. In the editor, run **`setup()`**. It creates a workbook called
   *P&L Tracker Data* in the script's folder and remembers its ID. To use a
   workbook you already have, run `useExistingWorkbook('<spreadsheet id>')`
   instead.
3. Deploy → New deployment → Web app (execute as you, access: your domain).
   Embed the `/exec` URL in Google Sites like the other apps.
4. Only the global admins (Script Properties, the same list as the other
   apps) can open the app, and they can do everything. Change the list in
   **Upload & settings → Settings → Global admins**. There are no viewer or
   reviewer roles: anyone else is told they have no access.
5. Updating an existing install: add the new files, remove `Inventory.gs`,
   then run **`setup()`** once more. It adds the *Inventory Checks* and
   *Inventory Flags* tabs and changes nothing else. The four tabs of the
   earlier inventory review (*Inventory Counts*, *Inventory Items*,
   *Inventory Notes*, *Inventory Reports*) are no longer read; step 12
   deletes them.
6. Adding the labor review to an existing install: add `Labor.gs`,
   `LaborApi.gs`, `LaborView` and `LaborScript`, replace `Code.gs`,
   `Store.gs`, `Index`, then run **`setup()`** once more. It adds the
   *Labor Weeks*, *Labor Jobs* and *Labor Items* tabs and
   changes nothing else.
7. Adding the questions for the property: add the HTML file
   `QuestionsScript`, and replace `Index`, `InventoryView`,
   `InventoryScript`, `LaborView` and `LaborScript`. Nothing to run: the
   questions are built in the page and nothing new is stored.
8. Splitting the main page into one file per tab: add the HTML files
   `PnlView`, `PnlScript`, `BudgetView`, `BudgetScript`, `UploadView`,
   `UploadScript` and `SettingsView`, and replace `Index`. Nothing to run:
   the page looks and works as before.
9. Adding the menu audit: add `MenuAudit.gs`, `MenuAuditApi.gs` and the
   HTML files `MenuAuditView` and `MenuAuditScript`, replace `Code.gs`,
   `Store.gs` and `Index`, then run **`setup()`** once more. It adds the
   *Bev Audit* and *Bev Guidelines* tabs and changes nothing else. A
   workbook set up with the first version of the menu audit also has *Bev
   Items*, *Bev Toast*, *Bev Menu Items*, *Bev Parts*, *Bev Changes* and
   *Bev Matches*: nothing reads them any more, so delete them and upload
   each property's three exports again. *Bev Guidelines* is kept as it is.
   *Bev Requests* (new product requests) is no longer used either: delete
   it. New products are now called out when the inventory is uploaded.
10. Updating to the compact data layout (see *Reading and the cache*
   below): replace every `.gs` file and the HTML files. Nothing to run: the
   first time anyone opens the app, it moves the data over (a few seconds,
   once). Running **`setup()`** does the same. It does not delete anything
   except budget rows it has folded into fewer rows.
11. Adding Monthly Facts (see *Monthly Facts and Trends* below): replace
   every `.gs` file (adding `Facts.gs`) and the HTML files. Nothing to run:
   the first time anyone opens the app it builds the *Monthly Facts* tab,
   takes this month's menu audit snapshot, and trims Labor Items to the
   weeks that are kept (section 7). Running **`setup()`** does the same.
12. The clean-up (data layout 4): replace every `.gs` file and the HTML
   files. Nothing to run: the first time anyone opens the app it **deletes
   the tabs nothing reads any more**: *Tags* (notes and timing tags, now
   removed), the first menu audit's *Bev Items*, *Bev Toast*, *Bev Menu
   Items*, *Bev Parts*, *Bev Changes* and *Bev Matches*, *Bev Requests*, and
   the first inventory review's four tabs. It also removes the *Viewers*
   and *Inventory* (reviewers) rows from `_Config`. Copy any of these tabs
   elsewhere first if you want to keep what is in them.

13. Adding the payroll review: add `Payroll.gs`, `PayrollApi.gs` and the HTML
   files `PayrollView` and `PayrollScript`, replace `Code.gs`, `Store.gs` and
   `Index`. Nothing to run: the four *Payroll* tabs are made by the first
   upload (or by running **`setup()`** once more).

Properties register themselves the first time an upload contains them
(code and name come from R365, e.g. `ARG1M - Bygone`). Rename or hide them
in Settings.

## 2. What to upload

| File | From R365 | When | What it does |
|---|---|---|---|
| Monthly P&L | *Profit & Loss – Location Side by Side – Period*, all locations, **detailed** preferred (simplified also works) | Weekly during the month, then **15+ days after month end** | Replaces that month for every property in the file |
| Trailing 12 | *Profit & Loss – Trailing 12 Periods*, **one location**, detailed | To fill history (last year, earlier months) | Replaces each month it covers, for that property |
| Budget | The annual budget template, as **.xlsx** or by **Google Sheet ID** | Once a year, or when the budget changes | Replaces that property's budget for the year |

Every upload shows a preview first and writes nothing until you press
**Save**. The preview covers:

- the format it detected, and whether every total adds up (a file that does
  not add up cannot be saved);
- which months and properties are in the file, and the stage each will be
  saved as;
- months already on file that would be replaced, with the lines that changed;
- recurring lines with nothing posted (for example 9100 Management Fee before
  corporate entries are booked).

### Month stages

You confirm the **"data runs through"** date when uploading. That date sets
each month's stage:

| Stage | When | How the report treats it |
|---|---|---|
| Month to date | Data runs through a day inside the month | Budget and last year are cut to the same share of the month (daily sales budget; banquets spread evenly). Only food, beverage and hourly labor are judged, on % of sales. |
| Preliminary | Month ended under 15 days ago | Full report. Missing recurring lines show as "not posted yet". |
| Settled | 15+ days after month end | The official month. Missing recurring lines become warnings. |

The number of days is a setting.

## 3. What is stored

All of it lives in the data workbook. Never edit these tabs by hand; the
app rewrites them.

| Tab | Holds |
|---|---|
| `Actuals` | Category lines (4100, 5002, 7005, 9100 …), subtotals (NET_SALES, OPERATING_INCOME …) and the sales and beverage cost sub-lines (kind `sub`, section 4): one row per month × property × line. The portfolio uses only this. New R365 categories are picked up automatically. |
| `Detail` | Sub-accounts from detailed uploads (7165 Linen, 9060 Legal …), sorted by property, then month. Read one property at a time, for the period report's flag drivers and the budget review. |
| `Budget` | Per property and year: the rolled-up lines, the GL rows from the 12 MONTH tab that have a budget, one `glzero` row naming the GL rows budgeted at zero all year, and one `days` row per month with the daily sales budget. |
| `Uploads` | Who uploaded what and when. |
| `Inventory Checks`, `Inventory Flags` | The inventory check: one row per count, plus the items the rules picked (section 6). |
| `Labor Weeks`, `Labor Jobs`, `Labor Items` | The labor review: per property and week, the totals, one row per job code, and the people the week report names (section 7). Labor Items is kept only for recent and future weeks. |
| `Monthly Facts` | One row per property and month, built by the app from the other tabs: the P&L lines trends need (actual and budget), labor from the weekly exports, inventory check totals and the menu audit snapshot. Trends read only this. |
| `Bev Audit` | The menu audit: one row per beverage item in each property's latest R365 inventory, with Recipe Linked, Toast, Toast Button, Toast Price and Added, when the item first appeared (section 9). |
| `Bev Guidelines` | The menu audit's pricing guidelines. |
| `Payroll Periods`, `Payroll Toast`, `Payroll Payments`, `Payroll PDP` | The payroll review: **one pay period per property**. One row per property (dates, files, Sales Summary totals, settings, PDP daily totals typed in, the dashboard's summary), plus that period's rows of the three exports (section 10). |
| `_Config` (hidden) | Properties, flag rule, labor locations and job code groups. |

### Reading and the cache

Each view reads only what it shows:

- The dashboard, portfolio and settings read Actuals and Budget.
  None of them reads Detail: the sub-lines are in Actuals.
- Trends read only Monthly Facts (about 37,000 cells on the real data).
- The period report and the budget review also read the one property's
  block of Detail.
- The labor week report reads only that week's block of Labor Items.
- The settings in `_Config` are read once per call.

Actuals, Budget, Monthly Facts and each property's Detail are kept in the script
cache for up to 6 hours, compressed, so the next call reads no sheet. Every
write through the app gives that tab a new version, so the next read comes
from the sheet. If a tab is edited by hand, run **`clearDataCache()`** in
the editor. Without it, the old rows can show for up to 6 hours unless the
number of rows changed.

On the real data this cut what a P&L view reads from about 395,000 cells
to about 155,000 before the cache, and Budget from 9,301 rows to 2,447. The
reports came out the same. [DATA_AUDIT.md](DATA_AUDIT.md) has the figures.

### Monthly Facts and Trends

*Monthly Facts* has one row per property and month. Every upload or removal
that changes what it holds rebuilds it: P&L months, budgets, labor weeks,
job code groups and inventory checks. A menu audit change updates only the
current month's snapshot. Rebuilding is quick (a few hundredths of a second
on the real data), and an error in it is logged and never stops the upload.
If the tab looks wrong, run **`rebuildFacts()`** in the editor.

| Fields | From |
|---|---|
| Stage, as of, days in the month, days of data, month-to-date share | Actuals and the daily sales budget |
| `a.` and `b.` for 33 P&L keys (net and gross sales, comps, the sales and cost lines by type, labor, the expense lines, the totals, operating income) | Actuals and Budget |
| Labor: days, sales, hours (scheduled, actual, overtime, added; FOH, BOH, management), FOH and BOH pay, overtime premium | Labor Weeks and Labor Jobs, actual weeks only. A week that spans two months is split by day. |
| Inventory: counts and value on hand by type, price and quantity effects, items that went to zero | Inventory Checks |
| Menu audit: items, recipe linked, in Toast correctly, price off guideline | A snapshot of the Bev Audit counts for each month a menu audit is saved. Past months keep theirs. |

The Trends page picks from about 45 lines in six groups: P&L, cost of sales
and mix (food, beverage, liquor, beer, wine and NA cost %, beverage and wine
mix, comps %), P&L lines, labor (sales per labor hour, FOH and BOH %,
overtime, hours over schedule), inventory (days on hand) and menu audit.

- **Month to date.** In a month still in progress, dollar lines are
  projected to the full month using the daily sales budget (or the days of
  data where there is none). The point is hollow, the table marks it with
  `*`, and the tooltip gives the figure so far. Percentages are not
  projected.
- **Same store.** With *All properties*, tick *Same store* to count a
  property in a month only if it also has that month last year. Without it,
  last year is shown only for months where every property in the point had
  last year on file, so the two lines always compare the same properties.
- **Budget** is shown on P&L lines when every property in the point has one.

### Budget mapping

The budget's 12 MONTH tab is rolled up to the P&L category lines in
`BUDGET_LINE_MAP` (`Budget.gs`). This was checked against Bygone's detailed
P&L for Sep–Oct 2026. Notable choices:

- 4100 Gross Sales includes the Facilities Fee (R365 posts it to 4540 Other
  Sales).
- 6110 Management includes the template's CORPORATE ALLOCATIONS row (GL
  6100, a placeholder for corporate salaries), above the line, as R365 posts
  it. Budgets saved before this rule had it as 9010; they are read as 6110.
- 9100 Management Fee sits inside Expenses (7000), as in R365.

### Cost of sales by type

Sales and beverage cost are also shown by type, under their category:
Food, NA Beverage, Liquor, Beer, Wine and Sake Sales under 4100; Liquor
(including 5320 Bar Consumables), Beer, Wine and Sake Cost under 5185.
Actuals come from R365's sub-account detail (a simplified upload has none)
and are saved with the month in Actuals; budgets come from the template's GL rows (4110, 4210, 4310, 4410, 4510, 4520,
5300, 5320, 5400, 5500, 5520).

Each cost of sales line is a % of its own sales, as R365 and company
reporting show it: 5002 of food sales, 5190 of NA beverage sales, 5300 of
liquor sales (likewise beer, wine, sake), and 5185 of beer, wine, liquor and
sake sales together. Total cost of sales and every other line stay a % of
net sales. Flags, normal ranges, budget pushes and their dollar impacts use
the same basis.

On every budget read, the app checks that net sales match the template's
TOTAL NET row and that operating income matches its NET OPERATING INCOME
in all 12 months.

## 4. How flags work

Only cost categories in sections 5000–8000 are flagged. Lines below
operating income are shown but never flagged.

- **Flagged** when worse than budget by **$2,500 and 10%**, or when the
  line's % of net sales is above its **normal range**. The normal range is
  the last 12 months on file, dropping the highest month and the lowest
  month.
- **Trend:** the two months before were also over. This is a real problem.
- **Spike:** the months before were fine. Often timing or an accrual.
- **New:** the line was near zero for a year and is now recurring.
- **Missing:** a line that posted every recent month (averaging $1,000+)
  has nothing this month.
- **Sub-accounts:** up to 3 explain each flag, $1,000+ worse than their own
  budget GL line. Where the budget has no GL detail (food cost, hourly labor),
  they are compared with the same month last year instead, plus the largest
  offset.

All thresholds are settings. Properties without a budget still get flags from
the normal range once 6 months of history are on file.

### Month, quarter or year to date

The Portfolio and Period report have a **Show** choice: Month, Quarter or
Year to date. A quarter or YTD adds up the months on file in that window.
Budget covers the same months. Last year covers the same months a year
earlier, and is shown only when all of them are on file. If the latest month
is month to date, its budget and last year are cut to the same share of the
month. Flags and missing lines belong to single months, so they appear
only in the Month view. In the portfolio, "Prior" means the previous month,
the previous quarter, or last year's YTD.

In the P&L table, the header row and the Line column stay in view while you
scroll. Drag the handle on the Line header to make the column narrower or
wider (arrow keys work too; double-click resets it). The width is remembered
in that browser.

## 5. Budget review

The **Budget review** tab checks a property's budget for a year before (and
after) it is approved. Pick the property and budget year.

**Status.** A budget uploaded before its year starts is a **draft**. From
1 January of its year it counts as **approved**, with nothing to click. A new
version can be uploaded at any time (Upload & settings); it replaces the one
on file. Who uploaded it, when, and the file name are shown on the review.

**What it is compared with.**
- *Last year*: R365 actuals for the 12 calendar months. Each month comes from
  the year before the budget, or two years before when that month is not on
  file yet. A 2027 budget reviewed in November 2026 uses Nov–Dec 2025 and
  Jan–Oct 2026. Month-to-date uploads are never used.
- *Last budget's track record*: the previous year's budget against that
  year's actuals, for the months on file. For sales, the growth that budget
  assumed against the growth that came in.

**Where the budget pushes.** Sales growth, and every cost category budgeted at
least 0.5 pts of sales better than last year and worth $5,000 or more. Each
one shows what last year's budget asked of the same line and whether it got
there. "Missed last year" marks lines where last year's budget was missed.
Costs budgeted worse than last year are listed as **room in the budget**. The
management fee is never counted as a push, because it is set by contract.

**Looks budgeted incorrectly.** *Likely errors*: a recurring line or
sub-account budgeted at zero, a negative cost, and a management fee off its
usual % of sales. *Checks*: lines budgeted with nothing posted last year, fixed
costs (occupancy, insurance) below last year, payroll taxes off their usual %
of wages, sub-accounts several times last year, months left blank, one
month's cost or labor % out of pattern, sales spread across the year unlike
last year, the workbook's own checks failing, and the workbook's forecast
column not matching R365. Sub-account checks need detailed uploads. They only
cover categories the budget breaks into sub-accounts; food cost, for one, is a
single row. The thresholds are at the top of `Review.gs`.

### Budget template changes (2027)

- **Forecast column.** The 12 MONTH tab now has a "2026 Forecast" column
  (actuals to date plus the rest of the year). It is read and checked against
  R365, but last year always comes from R365.
- **DEC tab.** It has an extra column after the 31st, headed "1" (New Year's
  Day). It is ignored, so it no longer overwrites December 1.
- **Negative sales.** Sales rows below zero, including the meal-period split,
  fail a workbook check. The Bygone's 2027 draft has BAR Beverage Sales
  negative in every month.

## 6. Inventory check

The month-end inventory review happens in two places:

1. **The store team** reviews its count in **Inventory Audit**
   (`inventory_audit`), notes each item, and fixes what is wrong in R365.
2. **The regional manager** exports the same **Inventory Count Item
   Details** from R365 and uploads it here, without the store's notes. This
   is a blind recheck: the same rules pick the items again, and anything
   still worth **$1,000 or more** becomes a question for the store manager.
   On a properly audited count, fewer than 10 should be left.

Both apps use one rules file, `InventoryRules.gs`, copied byte for byte into
each project. The tests fail when the two copies differ. The rules, what is
deliberately not flagged, and why are in `inventory_audit/README.md`
section 4. In short:

- every change splits into a price effect and a quantity effect;
- items are picked and ranked by dollar impact;
- R365's "More than Twice" / "Less than Half" flags are ignored as noise;
- fractional counts and food-coded cocktail ingredients are expected.

### Upload

In **Inventory → Upload**, choose the month the counts close, then choose
several CSV files at once, one per property and count. For each file:

- the **property** is guessed from the file name (a property name or code
  in it); check it;
- the **count name** is suggested from the accounts: Food, Beverage or Full
  count.

Each file is checked as soon as it is chosen, and nothing is saved until you
press **Save**. The check shows:

- how many high-impact items there are, their dollar impact, and the largest;
- whether previous value plus adjustment equals current value on every row;
- **whether it follows last month's check** for the same property and count:
  the file's previous total should be last month's total. A small difference
  means last month's count was edited in R365 after it was checked. A large
  one usually means the months are out of order or the property is wrong;
- whether it replaces a check already on file (same property, count name and
  month). A recount after the store's fixes replaces it;
- a file identical to one already on file for another property or count
  name is refused.

### What is kept

Per count, one row in *Inventory Checks* and the items the rules picked
(about 50) in *Inventory Flags*:

- the row holds totals, the price and quantity split, the checks, and value
  by account and by P&L line;
- each picked item keeps its figures and its questions.

The other items of the export, about 1,450 of a 1,500-item beverage count,
are read, checked and dropped. Uploads add rows at the end; only a
replacement rewrites the tabs.

### Dashboard

One row per property and month: value, change, how many items were picked,
the high-impact items and their dollar impact, and a status (*Clean*,
*N questions*, or *Export does not add up*). The cards show the latest
month across properties.

### Report

One report per property and month covers every count for that month:

- **Questions for the store:** the high-impact items, largest first, each
  with its question(s) and figures. **Last month's flags** add context:
  - *Reverses September's move (+$1,200). Was one of the two counts wrong?*
  - *A cost problem in September too.*
  - *Also picked in September: …*
- **Copy the questions:** the list as plain text, ready to paste into an
  email to the store manager (see [Questions for the property](#questions-for-the-property)).
  Also **Print / save as PDF**.
- **Problems with the file:** totals that do not add up, or a count that
  does not follow last month's.
- Inventory value against the last count, split into price and quantity,
  and the KPIs: high-impact items, items picked, not counted, gone to zero,
  counted with no cost, and days on hand.
- The **smaller items** the rules picked (the store reviewed them), shown
  on request.
- **Inventory by account**, with items picked and high impact per line.
- **Against the P&L**, when the month is on file. This covers days on hand
  (inventory ÷ daily cost of sales) and the inventory change as a share of
  the month's cost:
  - food uses 5002 and NA beverage uses 5190;
  - liquor, wine and beer use 5300 / 5500 / 5400 from a detailed upload,
    or 5185 together otherwise.

## 7. Weekly sales and labor review

The **Labor** tab compares each week's sales with the forecast, and labor
with the schedule and the budget. It has four parts: Dashboard, Week, Job
codes and (for admins) Upload.

### Upload

From R365, run **Labor Actual vs Scheduled - Detail** for one week, Monday
to Sunday, for as many locations as you like, and export it as CSV. Upload:

- **the coming week** once its schedule is written. With no hours worked and
  no sales yet, it is saved as a *Schedule*;
- **the past week** once it is over. It is saved as *Actual* (or *In
  progress* if the week has not ended).

The preview shows each location with the property it belongs to. Names are
matched to the P&L properties (a match is remembered). Choose another
property, keep a location as its own (not on the P&L), or skip it. The file
is refused when the employee rows do not add up to their job code, or the
job codes to their location. R365 rounds each row to the cent, so half a
cent a row is allowed.

Uploading a property's week again replaces it, schedule or actuals. Actuals
are compared with the schedule R365 holds when you export: schedules rarely
change once finalised a week or two ahead, so earlier versions are not kept.
The labor goal % columns in the export are not used.

### What is kept

An export holds every employee, job code and day: about 300 rows per
property. The week is analysed when it is uploaded, and only this is saved:

| Tab | Holds | Size |
|---|---|---|
| `Labor Weeks` | Sales, forecast, last year, the week's hour and pay totals | 1 row per property-week |
| `Labor Jobs` | Per job code: hours and pay (scheduled and actual), overtime hours and premium $, hours and pay added on top of the schedule. **The long-term record**: the dashboard reads only this and Labor Weeks | about 16 rows per property-week |
| `Labor Items` | Only the people the week report names (off the schedule, covers, shifts nobody worked, overtime, scheduled over 40 hours, the managers' schedule) and one summary row (totals, the by-day table, names read as one person). **Kept only for** the current week, every week ahead, and each property's latest past week | about 40 rows per property-week |

No employee-by-day rows are kept. For 10 properties, a 2,700-row export
keeps about 550 rows, a fifth of its size. Employees who worked their
schedule are not kept by name.

Weekly sales and labor (Labor Weeks, and Labor Jobs with FOH and BOH by
job code) are kept for every week. Each upload drops the Labor Items of
older weeks. Their week report still shows the totals, the groups, the job
codes and overtime (from the job codes), with a note that the people are no
longer kept.

Changing a job code's group re-totals every week on file. The people already
named in a past week stay as they were until that week is uploaded again.

### Groups

Every job code belongs to one group. New codes are grouped by name when first
uploaded; change them in **Job codes** (the change applies to every week on
file).

| Group | Which codes | How they count |
|---|---|---|
| FOH | Servers, bartenders, hosts, bussers, runners, barbacks … (the default) | Hourly labor |
| BOH | Cooks, prep, dish, sushi, pastry, porters, cleaners, facilities, raw bar | Hourly labor |
| Management | Manager, management, MGMT, AGM, GM, chef, restaurant supervisor | Salaried: no pay is listed and nobody clocks in. Only the scheduled hours are shown |
| Not counted | Ghost codes (bar terminals clocking in to pool tips), "Default Generic User" | Left out of every figure |

**Labor %** is hourly pay (FOH + BOH) ÷ net sales. Scheduled % is scheduled
pay ÷ the sales forecast.

### Expectations

- **Sales:** R365's forecast, last year, and the budget (each day's share of
  its month's net sales budget, from the daily sales budget).
- **Labor:** the budget's 6201 FOH and 6209 BOH hourly labor as % of net
  sales, for the days of the week. Without a budget: the property's average
  over its weeks on file in the 8 weeks before (up to 4).
- **Job codes:** scheduled hours against the average actual hours of the
  same recent weeks, allowing for the change in forecast sales.

### Dashboard

Choose a date range and one or more properties (none chosen = all), and
FOH, BOH or both. The cards add up the weeks with actuals: sales against
forecast and last year, and how far off forecasts were on average; labor %
against scheduled % and target; pay against the schedule and hours added on
top of it; overtime $ and hours. A **job code** table covers the same weeks
and properties: hours against the schedule, pay, % of sales (of the
property-weeks the code was used in), overtime hours and $, and added hours. Two charts show each week: labor % (actual,
scheduled, target) and net sales (actual, forecast, last year). Hover a week
for its figures. The table has one row per property and week; select a row
for its week.

### Week

One property and week:

- **What stands out**, most money first:
  - sales 10%+ off forecast; a missing forecast; a forecast far from last year;
  - FOH or BOH scheduled 1 pt+ over target on the forecast, or run 1 pt+ over
    target on actual sales (hourly as a whole only when neither is out alone);
  - shifts worked that were not on the schedule, and hours worked beyond
    scheduled shifts;
  - overtime, and employees scheduled over 40 hours;
  - job codes worked with nothing scheduled, or scheduled well above recent
    weeks;
  - employees scheduled under a different name than they clock in with.
- **Labor by group**: hours and pay, scheduled and actual, labor % against
  target, and pay above or below target.
- **Job codes**: scheduled, actual and recent hours, overtime, and notes
  (worked unscheduled; 8+ hours and 15%+ over the schedule; scheduled 15%+
  above recent weeks beyond the change in sales).
- **People off the schedule**, front and back of house:
  - a day worked with nothing scheduled. When someone scheduled in the same
    job code that day did not work, it is a **cover**, and only the hours
    beyond the missed shift count as added;
  - a day worked 1.5+ hours longer than scheduled;
  - also listed: covers, and scheduled shifts nobody worked.
- **Overtime**: hours over 40 in the week at this property, the estimated
  premium (half the straight-time rate per overtime hour), and whether the
  schedule wrote it in.
- **By day**, and the **management schedule**: each manager's scheduled
  hours by day.

**Names.** The schedule and the time clock do not always spell a name the
same way ("Swilling, Kenya Megan" scheduled, "Swilling, Kenya" clocking in;
"Bernadino" and "Bernardino"). Two names in the same week are read as one
person when the last names match, the first names match, start the same, or
differ by a typo, and one name has only scheduled hours and the other only
worked hours. They are listed so the employee record can be fixed.

All thresholds are in `LABOR_RULES` at the top of `Labor.gs`.

## 8. Questions for the property

The period report, budget review, inventory report and labor week each
have **Copy the questions** at the top. The copied text starts with one
sentence on how the property did on what that page covers (shown under the
page title), then lists the issues chosen, ready to paste into an email.

A circle sits next to each issue where the page already shows it (flag
cards, P&L table rows, budget lists, inventory items, labor findings).
Filled = in the questions, empty = left out; click to change. **Major**
issues start filled, **minor** ones empty. On the P&L table, flagged and
missing lines are marked with the words *flagged* and *missing*.

| Page | Overview sentence | Major (filled) | Minor (empty) |
|---|---|---|---|
| Period report, month | Operating income against budget and last year, and net sales against budget | Flags; lines that posted nothing once the month is settled | Lines not posted yet; other cost lines worse than budget by `driverMin` ($1,000) |
| Period report, quarter / YTD | The same, for the span | Cost lines worse than budget by the flag rule (`minDollar` and `minPct`) | Other cost lines worse than budget by `driverMin` |
| Budget review | Budgeted operating income and sales growth against last year, and how last year's budget is tracking | Likely errors; where the budget pushes | Checks; room in the budget |
| Inventory report | Value and change on the last count, days on hand, and how many items need an answer | Questions for the store | Smaller items the rules picked  |
| Labor week | Sales against forecast, hourly labor against target, and overtime (for a schedule: scheduled labor against the forecast) | Findings marked bad or warn | Other findings |

The choices are kept only in the open page, per report, until it is
reloaded. Nothing is saved, so the data workbook does not grow.

## 9. Beverage menu audit

The **Menu audit** tab checks that each property's beverage items and
prices agree across R365 (what is stocked and what it costs) and Toast
(what is sold and at what price). It is run at regional level: the region
keeps each property's data, runs the report and sends each operator the
list of changes to make. The full design, with the pricing rule and every
check, is in [`MENU_AUDIT_PLAN.md`](MENU_AUDIT_PLAN.md).

An audit of every module against the live data, with storage, loading and
trend recommendations, is in [`DATA_AUDIT.md`](DATA_AUDIT.md).

An evaluation of the R365 *Actual vs Theoretical Analysis* export as a
second source for the inventory check and the menu audit is in
[`AVT_EVALUATION.md`](AVT_EVALUATION.md).

### The list

Each property has one list: the beverage items (Item Category 1 Liquor,
Wine or Beer) in its latest R365 inventory export. The inventory is the
source of truth, and each item carries two flags:

| Column | Values |
|---|---|
| Recipe linked | **Yes**: an R365 menu item deducts it through its recipe. **No**: it needs to be linked. |
| Toast | **OK**: a live Toast button carries the item's Toast name (below), and its name and price are recorded. **Needs update**: there is no such button: it is missing, or named some other way. |

Upload in **Menu audit → Data**, one file or several at once:

| Upload | What it does |
|---|---|
| R365 *Variance Details* (.csv) | Replaces the list. Items still stocked keep their flags; new items start at No and Needs update, and are stamped with the upload's time (Added), so the report and the Items view call them out as new products. The items of a property's first upload are not new. Saved first when several files are chosen. |
| Toast *Menu Item Export* (.csv) | Sets Toast and Toast Price on every item. Archived items and modifiers do not count. The file is not kept. |
| R365 *Menu Items* (.csv) | Sets Recipe linked on every item: Yes when an assigned recipe is named "MI " + the item (then the size; wine recipes may put BTL or GL after "MI "). Other locations' rows do not count. The file is not kept. |

An item's Toast name, case and spacing aside:

| Item | Toast name | Priced as |
|---|---|---|
| Liquor | The item name exactly (`TEQ Cimarron Blanco`) | The standard pour |
| Wine | `BTL ` + the item, or else `GLS ` + the item (`BTL RED Bouchon Pais Viejo`) | The bottle, or a glass |
| Beer | The item name exactly (drafts: `DRAFT Union Duckpin`), or `BTL ` / `CAN ` + the item without `BEER` (`BEER Pacifico` → `BTL Pacifico`) | A draft pour, or each |

The guidelines (pour, percentages, lists) are set per property in
**Guidelines**.

The preview says how many items each file would set either way, and names
them. A flag can also be changed by hand in **Items**, for something fixed
before the next upload; the next upload of that file sets it again.

### Report

Uses the list and warns when an export is missing, or when the Toast or
recipe export is older than the inventory (items new since then still show
as needing it). Each check is a section with who fixes it, grouped by
category:

1. Needs updating in Toast
2. Needs a recipe link
3. Toast price off the guideline (by $1 or more; the standard pour for
   liquor, the bottle for wine, each or draft for beer)
4. Cost or unit problems in R365
5. Property lists out of date (86 list, do not use, set prices)
6. New products: the items the latest inventory upload added, and how far
   each has got (in Toast, with a recipe). For information only: what is
   missing is already in sections 1 and 2.

Items on the ignore, 86 and do-not-use lists are left out of sections 1
and 2. Rows in sections 1 to 3 have a tick box: untick a row to leave it
out of the files. The files are:

- **Toast changes**: the operator's list, grouped by category (price
  changes, items to archive, buttons to add or rename). Toast prices are
  changed by hand, so this is what goes to the operator.
- **Toast new items**: Toast's batch import format, one file per pour size,
  for liquor on hand that needs a Toast button. It does not change existing
  prices.
- **R365 menu items**: the menu item import (Name, Recipe, Category 1–3)
  for liquor that needs a recipe link, sent to the procurement office for
  the central database.

Every section can be copied as text, and the page printed or saved as a PDF.

### Guidelines

Pour size, cost %, rail, high value and allocated rules, and wine and beer
percentages, plus the property lists (set prices, allocated, ignore, 86, do
not use, 1 oz / 3 oz offered, unit sizes). The wine and beer percentages
start as placeholders (bottle 30%, glass 25%, beer 25%, draft 22%): set each
property's own.

## 10. Payroll review

The **Payroll** tab checks a property's pay period between the two platforms
before payroll is submitted: **Toast** (the POS: hours, tips, gratuity) and
**PDP** (Payday Portal: tip sharing and the payroll connector). It replaces
the operator's totals sheet and the internal *Master Payroll Audit* template:
every formula of the template is in it, and it goes further, naming the
employee, week or day behind each difference. It runs at regional level: the
region uploads each property's files, reads the report and copies the
questions to the operator.

### What to upload

Choose them all at once, or one at a time to replace one. Three are needed;
the Sales Summary is optional. Each file is
recognised by its columns.

| File | From | Used for |
|---|---|---|
| Toast **Payroll Export** (`PayrollExport_<from>-<to>.csv`) | Toast → Labor → Payroll Export | Hours, rate, tips and gratuity per employee and job. The older Labor Summary (hours only) also works. |
| Toast **Payment Details** (`PaymentDetails_<from>-<to>.csv`) | Toast → Sales → Payments, with Order Date, Server, Tip, Gratuity, Status, Type | The tip pool, day by day |
| Toast **Sales Summary** (`.zip` as exported, or its CSVs). **Optional** | Toast → Sales summary | Proves the payment details are complete (no filter left on in the export). The .zip is opened in the browser. |
| PDP **grid export** (`export_from_grid_export_….csv`) | Payday Portal, current payroll | Hours (regular R, overtime O) and tip share (T) per employee, rate and FLSA week |

The pay period comes from the dates in the Toast file names (or the payment
details' own days). **Only one pay period per property is kept.** Uploading a
file for a new period starts that period: the preview says which files of
the old one will be removed. The property's settings are kept. Remove a
period by hand in **Upload**.

Payments with no tip and no gratuity are not kept (about 20% of rows).

### The checks

Each finding is **To fix** (wrong: put it right before payroll is submitted),
**To check** (likely wrong, or needs a look) or **For information**.

| Area | Check | Level |
|---|---|---|
| Files | A required file missing; files for different dates; the Sales Summary with days outside the period | Fix |
| Files | No Sales Summary uploaded | Info |
| Files | Payment details tips and gratuity against the Sales Summary (must agree to the cent, or every tip check below is off) | Fix |
| Tip pool | **PDP's tip share against Toast, by FLSA week**: Toast's tips and gratuity for the week's business days (5am to 5am; captured or authorized; every payment type) less 2% withholding. Off by more than $1 → the week, and with PDP's daily totals typed in, the day to re-sync | Fix |
| Tip pool | Tips on declined or voided payments; payments outside the period | Info |
| Tip pool | Tips Toast's payroll export gives to nobody (online ordering; a tip paid while nobody was clocked in, matched to the one payment of that amount) | Info |
| Hours | In Toast but not PDP; in PDP but not Toast; total hours or overtime that differ | Fix |
| Hours | Paid under another company code | Fix |
| Hours | Names spelled differently (read as one person: a middle name added, or a typo); pay rate differs | Check |
| Pay rules | **Company minimum wage** ($16): in an FLSA week, hours paid below it plus PDP's tip share must reach it. Lists each employee and the top-up payroll pays (the top-up itself is made on the payroll side) | Info, with its own table |
| Pay rules | Overtime in Toast not paid at 1.5 × the job's own rate (tipped rates included; in a week with several rates, the rate of the job the overtime falls in) | Fix |
| Pay rules | PDP's *default position* applied (the Toast job is not mapped in PDP, so the tip share points may be wrong) | Check for tipped employees, info for others |
| 2% withholding | The 2% withheld from tips and gratuity, by payment type, to explain why PDP's tip share is below Toast's tips. Kept on every type to cover card fees (Other was likely paid by card at some point); nothing is paid back | Info |

Ghost jobs (bar and event terminals that clock in to pool tips: a job named
*Ghost*, or a name like "AM BAR, AM BAR") are listed apart and never flagged.

On a real pay period (one property, two weeks) the tip pool tied to the cent
in week 1 and within 3 cents in week 2, and hours tied for all 41 employees.
The review still found staff paid under two other company codes, $402.79 of
top-ups to the $16 company minimum (9 employees, mostly bussers and runners),
and $221.50 of tips Toast's payroll export gave to nobody.

### The report

- **What needs attention**: the findings, fixes first, each with a circle
  for the copied questions (fixes start ticked, checks unticked; see
  section 8). **Copy the questions** gives the text for the operator.
- **Tip pool by week**, and **by day** with an input for PDP's daily total
  (PDP dashboard → Calculated Data → Totals daily). These are saved with the
  period.
- **Against the Sales Summary**: tips, gratuity, tips withheld.
- **Hours by employee**: Toast and PDP hours and overtime, company code, PDP
  tip share, status. Shows only employees with something to look at, unless
  unticked.
- **Below the company minimum**: employee, FLSA week, hours, pay, tip share,
  rate an hour and top-up. **Copy as text** for payroll.
- **2% withholding**: by payment type.

The **Dashboard** has one row per property: the period, which files are on
file, how many to fix and check, PDP's tip share against Toast, the minimum
wage top-up, and how many employees matched.

### Settings (per property)

PDP company code (blank: the code most PDP rows carry), **company minimum
wage** (default $16.00), withholding (2%), hours
and tip pool tolerances (0.1 h, $1 a week) and days in the pay period (14).

## 11. Code layout

| File | Role | Uses Apps Script services? |
|---|---|---|
| `Parse.gs` | Reads the three R365 CSV formats; checks every total ties out | No |
| `Budget.gs` | Reads the budget template; .xlsx conversion at the bottom | Only the last two functions |
| `Store.gs` | Sheet layouts; upload ⇄ sheet rows ⇄ in-memory store | No |
| `Analysis.gs` | Period report, flags, portfolio | No |
| `Facts.gs` | Monthly Facts: building the rows, and every trend line worked out from them | No |
| `Review.gs` | Budget review | No |
| `InventoryRules.gs` | Reads the inventory count export and picks what to question. **The same file as inventory_audit's** | No |
| `InventoryCheck.gs` | The regional check: summary per count, comparison with last month, report, sheet rows | No |
| `InventoryApi.gs` | Inventory endpoints: upload, dashboard, report | Yes |
| `Labor.gs` | Reads the labor export; groups, expectations, dashboard rows, the week report | No |
| `LaborApi.gs` | Labor endpoints: upload, dashboard, week report, job codes | Yes |
| `Import.gs` | Upload endpoints (preview / commit) | Yes |
| `Code.gs` | Setup, access, settings, read endpoints | Yes |
| `Index.html` | The page shell: styles, top tabs, shared formatting, navigation; pulls in every file below with `include()` | — |
| `PnlView.html`, `PnlScript.html` | Portfolio, Period report and Trends | — |
| `BudgetView.html`, `BudgetScript.html` | Budget review | — |
| `UploadView.html`, `UploadScript.html`, `SettingsView.html` | Upload & settings, and the Settings dialog | — |
| `InventoryView.html`, `InventoryScript.html` | The Inventory tab | — |
| `LaborView.html`, `LaborScript.html` | The Labor tab | — |
| `MenuAudit.gs` | Menu audit: reads each export, sets the item flags, prices, runs the checks, builds the files | No |
| `MenuAuditApi.gs` | Menu audit endpoints: uploads, flags by hand, guidelines, report | Yes |
| `MenuAuditView.html`, `MenuAuditScript.html` | The Menu audit tab | — |
| `Payroll.gs` | Payroll review: reads the four exports, runs every check | No |
| `PayrollApi.gs` | Payroll endpoints: dashboard, upload (one pay period per property), report, settings, PDP daily totals | Yes |
| `PayrollView.html`, `PayrollScript.html` | The Payroll tab (opens the Sales Summary .zip in the browser) | — |
| `QuestionsScript.html` | Questions for the property: tick boxes, overview and copied text, shared by five pages | — |

### Tests

```bash
node pnl_tracker/tests/run_tests.js
```

The tests load the service-free files into Node and run them against made-up
exports that copy R365's layout, including its quirks: repeated group names,
three-level nesting, and blank amounts. Real exports hold the company's
financials, so they are kept out of the repository.

The inventory tests (`tests/inventory_tests.js`, run by the same command)
test the shared rules, check that the two copies of `InventoryRules.gs`
match, and run the endpoint files against `tests/gas_mock.js`. That file is
an in-memory stand-in for SpreadsheetApp, LockService and the other
services. The made-up count exports are in `inventory_audit/tests/sample.js`.

The labor tests (`tests/labor_tests.js`, also run by the same command) use
made-up exports in R365's layout from `tests/labor_sample.js`. The menu
audit tests (`tests/menu_audit_tests.js`) use the made-up inventory, Toast
and menu item files in `tests/menu_audit_sample.js`. The payroll tests
(`tests/payroll_tests.js`) use made-up exports in Toast's and PDP's layouts
from `tests/payroll_sample.js`, with each problem planted once.

To click through the app without deploying, build a preview page. It runs
every `.gs` file in the browser against the same stand-in:

```bash
node pnl_tracker/tests/preview.js /tmp/preview.html --pnl
```

Add `--user someone@example.com` to see the no-access page, and
`--prop CODE:Name` to add a property, for example to upload real exports. Add
`--vue <file>` to inline Vue when offline.
