-- Q4. Does having something on the line change whether a round actually
-- gets finished? Segment completion rate by stake type.
--
-- Technique: straightforward segmentation, but the ORDER BY is doing real
-- work here -- CASE-mapping stakeType to an intentional low-to-high-stakes
-- order rather than alphabetical, so the trend (if any) reads left to right.

SELECT
  c."stakeType",
  count(*) AS total_competitions,
  count(*) FILTER (WHERE c.status = 'completed') AS completed,
  count(*) FILTER (WHERE c.status = 'abandoned') AS abandoned,
  round(100.0 * count(*) FILTER (WHERE c.status = 'completed') / count(*), 1) AS pct_completed
FROM "Competition" c
GROUP BY c."stakeType"
ORDER BY CASE c."stakeType" WHEN 'bragging_rights' THEN 0 WHEN 'xp' THEN 1 WHEN 'cash' THEN 2 END;
