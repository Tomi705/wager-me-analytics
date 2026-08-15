-- Q2. Round-invite growth loop: how much of the user base is invite-driven,
-- and how many successful referrals does an activated user produce.
--
-- Scope note (read before trusting this number): wager-me's growth loop is
-- "invite a friend to a round", not a generic app-level referral link, and
-- this dataset only records ACCEPTED invites (an AnalyticsEvent fires when
-- someone signs up through one). There's no event for an invite that was
-- sent and never accepted, so this measures realized virality (share of
-- users acquired this way, and successful referrals per activated inviter)
-- -- not a full send-to-conversion K-factor. Real invite-send tracking
-- would need a "round_invite_shared" event; worth flagging as an
-- instrumentation gap if this were a real product, not just a demo.
--
-- Technique: self-join User against itself via referredById.

SELECT
  count(*) AS total_users,
  count(*) FILTER (WHERE "signupSource" = 'invite') AS invite_driven_users,
  round(100.0 * count(*) FILTER (WHERE "signupSource" = 'invite') / count(*), 1) AS pct_invite_driven
FROM "User";

-- Successful referrals per activated (played >=1 round) referring user.
WITH activated AS (
  SELECT DISTINCT "userId" FROM "GolfRoundPlayer"
),
referral_counts AS (
  SELECT referrer.id AS referrer_id, count(referred.id) AS successful_referrals
  FROM "User" referrer
  JOIN activated ON activated."userId" = referrer.id   -- only activated users can plausibly invite to a round
  LEFT JOIN "User" referred ON referred."referredById" = referrer.id
  GROUP BY referrer.id
)
SELECT
  count(*) AS activated_users_eligible_to_refer,
  count(*) FILTER (WHERE successful_referrals > 0) AS users_with_a_successful_referral,
  round(avg(successful_referrals), 2) AS avg_successful_referrals_per_activated_user,
  round(100.0 * count(*) FILTER (WHERE successful_referrals > 0) / count(*), 1) AS pct_of_activated_users_who_referred
FROM referral_counts;
