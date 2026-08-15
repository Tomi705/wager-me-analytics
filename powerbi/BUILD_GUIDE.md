# Power BI build guide

The six CSVs in `/data` are already the finished query results — no
modeling or relationships needed in Power BI, each one maps to one or two
visuals directly. This is a "load and chart" build, not a data-modeling
exercise; the SQL in `/sql` already did the modeling.

## 1. Load the data

`Get Data` → `Text/CSV`, once per file in `/data` (all six). Power BI will
infer types correctly except: confirm `cohort` in `03_retention_cohorts.csv`
loads as **text**, not a date — it's a `YYYY-MM` label, not a real date, and
Power BI's auto-detection sometimes tries to coerce it.

## 2. Report page: "Wager Me — Product Analytics"

One page, four zones. Suggested grid (in a standard 16:9 canvas):

### Top strip — KPI cards (y: 0–15%)

Four `Card` visuals, left to right:
| Card | Source | Field |
|---|---|---|
| Total signups | `01_activation_funnel` (row `segment = all`) | `signed_up` |
| Activation rate | same row | `pct_activated` |
| Invite-driven share | `02a_invite_share` | `pct_invite_driven` |
| Avg successful referrals / activated user | `02b_referral_rate` | `avg_successful_referrals_per_activated_user` |

### Left column — funnel + segment comparison (y: 15–55%, x: 0–50%)

**Funnel chart** (Power BI's built-in `Funnel` visual):
- Category: manually create 3 category rows, or use the `all` row's three
  numeric columns as separate measures — simplest is to reshape
  `01_activation_funnel` in Power Query (Unpivot `signed_up` /
  `played_first_round` / `played_second_round` into a single Stage/Count
  pair) so the funnel visual gets one category column + one value column.
- Stages in order: Signed up → Played 1st round → Played 2nd round.

**Clustered bar chart** below it: `01_activation_funnel`, filtered to
`segment IN (organic, invite)`, Axis = `segment`, Value = `pct_activated`.
This is the headline comparison — invite-driven users activate at roughly
double the rate of organic ones — so give it real width, not a corner.

### Right column — retention heatmap (y: 15–55%, x: 50–100%)

**Matrix visual** from `03_retention_cohorts`:
- Rows: `cohort`
- Columns: `month_offset`
- Values: `pct_retained`
- Conditional formatting → Background color, on the `pct_retained` field,
  diverging scale (e.g. red at 0% through white at 50% to green at 100%+).
  This turns the matrix into a cohort-retention heatmap, the standard shape
  for this kind of chart.
- Note in a text box under it: the Feb 2026 cohort is only 12 users —
  call out that early cohort's swings as small-sample noise, not signal.

### Bottom strip — stake type + rivalry (y: 55–100%)

Two clustered bar charts side by side:
- Left: `04_stake_type_completion` — Axis = `stakeType` (sort by the
  bragging_rights → xp → cash order already in the CSV, not alphabetical),
  Value = `pct_completed`.
- Right: `05_rivalry_engagement` — Axis = `has_rivalry`, Value =
  `avg_rounds_per_month_active`. Rename the axis labels "Has rivalry" /
  "No rivalry" via the field's value replacement (they'll load as
  `TRUE`/`FALSE` otherwise).

## 3. Once built

Export or screenshot the finished page into `powerbi/screenshots/`
(a full-page PNG is enough) and drop the `.pbix` itself into `powerbi/`.
Both get embedded in the main README once they exist.
