-- Q1. Activation funnel: signup -> first round -> second round.
--
-- Technique: conditional aggregation (FILTER) over a per-user subquery that
-- finds each user's Nth round via a correlated ORDER BY ... OFFSET. Cut by
-- signupSource to see whether invite-driven signups activate differently
-- than organic ones -- the two rows at the bottom are the actual finding.

WITH first_two_rounds AS (
  SELECT
    u.id,
    u."signupSource",
    (
      SELECT gr."teeTime" FROM "GolfRoundPlayer" grp
      JOIN "GolfRound" gr ON gr.id = grp."roundId"
      WHERE grp."userId" = u.id
      ORDER BY gr."teeTime" ASC LIMIT 1
    ) AS first_round_at,
    (
      SELECT gr."teeTime" FROM "GolfRoundPlayer" grp
      JOIN "GolfRound" gr ON gr.id = grp."roundId"
      WHERE grp."userId" = u.id
      ORDER BY gr."teeTime" ASC OFFSET 1 LIMIT 1
    ) AS second_round_at
  FROM "User" u
)
SELECT
  'all' AS segment,
  count(*) AS signed_up,
  count(*) FILTER (WHERE first_round_at IS NOT NULL) AS played_first_round,
  count(*) FILTER (WHERE second_round_at IS NOT NULL) AS played_second_round,
  round(100.0 * count(*) FILTER (WHERE first_round_at IS NOT NULL) / count(*), 1) AS pct_activated,
  round(100.0 * count(*) FILTER (WHERE second_round_at IS NOT NULL)
    / NULLIF(count(*) FILTER (WHERE first_round_at IS NOT NULL), 0), 1) AS pct_of_activated_who_return
FROM first_two_rounds

UNION ALL

SELECT
  "signupSource" AS segment,
  count(*),
  count(*) FILTER (WHERE first_round_at IS NOT NULL),
  count(*) FILTER (WHERE second_round_at IS NOT NULL),
  round(100.0 * count(*) FILTER (WHERE first_round_at IS NOT NULL) / count(*), 1),
  round(100.0 * count(*) FILTER (WHERE second_round_at IS NOT NULL)
    / NULLIF(count(*) FILTER (WHERE first_round_at IS NOT NULL), 0), 1)
FROM first_two_rounds
GROUP BY "signupSource"
ORDER BY segment;
