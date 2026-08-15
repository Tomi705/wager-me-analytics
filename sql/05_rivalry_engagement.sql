-- Q5. Do users with an active rivalry play more than users without one?
--
-- Technique: correlated subquery to flag rivalry membership, then compare
-- a rate (rounds per month of tenure) rather than a raw count, so the
-- comparison isn't just re-discovering that rivalries need >=2 meetings to
-- exist in the first place (which mechanically requires some minimum
-- activity). Restricted to activated users only -- comparing against
-- users who never played at all would be comparing against zero, not a
-- real baseline.
--
-- Caveat worth stating plainly: this is correlational. Rivalries can only
-- form between users who already played each other twice, so some of this
-- gap is selection (engaged players form rivalries) rather than proof that
-- rivalries *cause* more play. Framed as "engaged-and-rivaled vs
-- engaged-but-not" for that reason, not as a causal claim.

WITH activated AS (
  SELECT u.id, u."createdAt",
    (SELECT count(*) FROM "GolfRoundPlayer" grp WHERE grp."userId" = u.id) AS rounds_played,
    (SELECT min(gr."teeTime") FROM "GolfRoundPlayer" grp JOIN "GolfRound" gr ON gr.id = grp."roundId" WHERE grp."userId" = u.id) AS first_round_at,
    (SELECT max(gr."teeTime") FROM "GolfRoundPlayer" grp JOIN "GolfRound" gr ON gr.id = grp."roundId" WHERE grp."userId" = u.id) AS last_round_at
  FROM "User" u
  WHERE EXISTS (SELECT 1 FROM "GolfRoundPlayer" grp WHERE grp."userId" = u.id)
),
tagged AS (
  SELECT
    a.*,
    EXISTS (SELECT 1 FROM "Rivalry" r WHERE r."aId" = a.id OR r."bId" = a.id) AS has_rivalry,
    -- tenure in months from first round to last round, floored at 1 so a
    -- single-session player doesn't divide by zero or produce an inflated rate
    GREATEST(1.0, EXTRACT(EPOCH FROM (a.last_round_at - a.first_round_at)) / (30 * 86400)) AS tenure_months
  FROM activated a
)
SELECT
  has_rivalry,
  count(*) AS users,
  round(avg(rounds_played), 2) AS avg_rounds_played,
  round(avg(rounds_played / tenure_months), 2) AS avg_rounds_per_month_active
FROM tagged
GROUP BY has_rivalry
ORDER BY has_rivalry DESC;
