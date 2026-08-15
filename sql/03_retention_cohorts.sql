-- Q3. Retention cohort grid: of users who signed up in cohort month M,
-- what fraction played at least one round in each month after signup.
--
-- Technique: date_trunc for cohort bucketing, a cross join against a small
-- generate_series to build the month-offset grid (so months with 0 return
-- users still show up as a 0.0% row instead of silently disappearing),
-- then a correlated EXISTS per cohort/offset cell.

WITH cohorts AS (
  SELECT id, date_trunc('month', "createdAt") AS cohort_month, "createdAt"
  FROM "User"
),
cohort_sizes AS (
  SELECT cohort_month, count(*) AS cohort_size
  FROM cohorts
  GROUP BY cohort_month
),
offsets AS (
  SELECT generate_series(0, 5) AS month_offset  -- month 0 = signup month itself
),
grid AS (
  SELECT c.cohort_month, o.month_offset, c.id
  FROM cohorts c
  CROSS JOIN offsets o
),
activity_in_window AS (
  SELECT
    g.cohort_month,
    g.month_offset,
    count(*) FILTER (
      WHERE EXISTS (
        SELECT 1 FROM "GolfRoundPlayer" grp
        JOIN "GolfRound" gr ON gr.id = grp."roundId"
        WHERE grp."userId" = g.id
          AND gr."teeTime" >= g.cohort_month + (g.month_offset || ' months')::interval
          AND gr."teeTime" <  g.cohort_month + ((g.month_offset + 1) || ' months')::interval
      )
    ) AS returned
  FROM grid g
  GROUP BY g.cohort_month, g.month_offset
)
SELECT
  to_char(a.cohort_month, 'YYYY-MM') AS cohort,
  s.cohort_size,
  a.month_offset,
  a.returned,
  round(100.0 * a.returned / s.cohort_size, 1) AS pct_retained
FROM activity_in_window a
JOIN cohort_sizes s ON s.cohort_month = a.cohort_month
-- Don't project offsets past "today" for the newest cohorts -- there's no
-- data there yet, and showing 0.0% would misread as churn instead of "too soon to tell".
WHERE a.cohort_month + (a.month_offset || ' months')::interval <= now()
ORDER BY cohort, a.month_offset;
