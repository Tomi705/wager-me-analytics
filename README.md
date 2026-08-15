# Wager Me — Product Analytics Case Study

A product-analytics pass on [wager-me](https://github.com/Tomi705/wager-me), a
social golf-wagering app I built. Five business questions, answered in SQL,
against a modeled dataset of the app's own domain — signups, rounds,
competitions, stakes, rivalries.

## Data: synthetic, and here's exactly why

wager-me is pre-launch. Its real database has ~20 minutes of E2E-test
fixture data — 16 users, 21 rounds, nowhere near enough to say anything real
about activation or retention. Rather than analyze 16 rows or pretend to
have traffic that doesn't exist yet, this case study **generates a modeled
six-month usage history** (`generate/generate.ts`) with parameters chosen to
be plausible, not measured: a signup curve with mild growth, ~22% of
signups who never play a round, friend clusters that form and play with
decaying frequency, and a stake-type-dependent abandonment rate.

Every one of those parameters is a documented assumption in the generator's
comments, not a hidden thumb on the scale. Being upfront about synthetic
data is the correct call here, not a limitation to hide — and building the
generator (activation drop-off, invite-chain modeling, retention decay) is
itself evidence of understanding how these mechanics actually work, not
just how to write a `GROUP BY`.

**Actual generated shape:** 350 users over 26 weeks, 435 rounds (71
abandoned), 15 materialized rivalries, 2,310 analytics events. Full run
output and reproduction steps are at the bottom of this file.

## Schema

A simplified, purpose-built model — the real app additionally has leagues,
groups, notifications, achievements, and full shot-by-shot geospatial
scoring via PostGIS, none of which these five questions touch.

```mermaid
erDiagram
    User ||--o{ GolfRound : creates
    User ||--o{ GolfRoundPlayer : plays
    User ||--o{ AnalyticsEvent : triggers
    User }o--o{ Rivalry : "has (aId/bId)"
    User }o--|| User : "referredById"
    GolfRound ||--o{ GolfRoundPlayer : has
    GolfRound ||--o{ Competition : has
    Competition ||--o| CompetitionResult : produces
    GolfCourse ||--o{ GolfRound : hosts
```

## The five questions

### 1. Activation funnel — [`sql/01_activation_funnel.sql`](sql/01_activation_funnel.sql)

| segment | signed up | played 1st round | played 2nd round | activation % | return % of activated |
|---|---|---|---|---|---|
| all | 350 | 202 | 158 | 57.7% | 78.2% |
| invite | 188 | 140 | 110 | **74.5%** | 78.6% |
| organic | 162 | 62 | 48 | **38.3%** | 77.4% |

**Finding:** invite-driven signups activate at roughly double the rate of
organic ones (74.5% vs 38.3%), but once someone plays a first round, return
behavior is nearly identical regardless of how they arrived (~78% both).
The invite mechanism's entire value is at the very top of the funnel — it
gets people to try the app. It does nothing to make them stickier afterward.

**Recommendation:** the round-invite flow is the highest-leverage lever
this data shows for getting new signups to actually play. Prompting every
organic signup to invite friends into their first round is worth testing
directly. Retention, on the other hand, needs its own initiative — invites
won't move that number.

### 2. Round-invite growth loop — [`sql/02_invite_virality.sql`](sql/02_invite_virality.sql)

53.7% of all users are invite-driven. Among the 202 activated users, 116
(57.4%) generated at least one successful referral, averaging **0.87
successful referrals per activated user**.

**Scope note:** this measures *realized* virality — the share of users who
came through an invite, and how many successful referrals activated users
produce — not a true K-factor. There's no event for an invite that was sent
and never accepted, so a real send-to-conversion rate isn't computable from
this dataset. If this were a real instrumentation gap, the fix is a
`round_invite_shared` event; I'm flagging it rather than papering over it.

**Recommendation:** more than half the user base already arrived without
any paid acquisition. Given that, the highest-value near-term move is
instrumenting invite *sends* (not just accepts) to get a real conversion
rate — and in the meantime, reducing friction on the round-invite share
action, since it's already carrying most of growth on its own.

### 3. Retention cohorts — [`sql/03_retention_cohorts.sql`](sql/03_retention_cohorts.sql)

Month-over-month return rate by signup cohort (see the Power BI heatmap for
the full grid). The Feb 2026 cohort is only 12 users and swings noisily
(33% → 8%) — read that as small-sample noise, not signal. From March
onward, cohorts settle into a more consistent **35–55% month-1 retention**
with a bumpy but non-collapsing tail, rather than a sharp cliff.

**Finding:** this reads closer to a "plateau" retention curve than a
"leaky bucket" — a reasonable sign for a pre-launch social product, if the
same shape holds once there's real traffic behind it.

**Recommendation:** treat the March–July cohorts as the reliable read, not
February. Worth revisiting this exact query against real data a few months
post-launch to see if the plateau holds at actual scale.

### 4. Stake type vs. completion rate — [`sql/04_stake_type_completion.sql`](sql/04_stake_type_completion.sql)

| stake type | competitions | completed | abandoned | completion % |
|---|---|---|---|---|
| bragging_rights | 194 | 146 | 48 | 75.3% |
| xp | 187 | 166 | 21 | 88.8% |
| cash | 54 | 52 | 2 | **96.3%** |

**Finding:** a clean, monotonic relationship — rounds with something on the
line get finished far more reliably than bragging-rights-only rounds, a
21-point gap between the two ends.

**Recommendation:** consider defaulting new rounds to at least an XP stake
instead of bragging rights, or prompting for one before the round starts.
A finished round is also what generates the XP/rivalry/activity-feed
content that makes the app feel alive — completion isn't just a vanity
metric here, it's upstream of everything else.

### 5. Rivalry and repeat play — [`sql/05_rivalry_engagement.sql`](sql/05_rivalry_engagement.sql)

| has rivalry | users | avg rounds played | avg rounds / month active |
|---|---|---|---|
| yes | 29 | 10.31 | **5.87** |
| no | 173 | 4.39 | 2.93 |

**Finding:** rivaled users play at roughly double the rate of non-rivaled
users, and that gap holds even after normalizing for tenure (not just
raw round count). **Caveat:** this is correlational, not causal — a
rivalry can only form after two people have already played each other
twice, so some of this gap is selection (engaged players form rivalries)
rather than proof that rivalries *create* engagement.

**Recommendation:** rivalry is the strongest engagement signal in this
dataset. Worth testing whether surfacing a "rematch?" prompt after a
*single* meeting — before an organic rivalry would normally form — pulls
the same lever earlier in a user's lifecycle, rather than waiting for it
to happen on its own.

## Dashboard

Built in Power BI from the CSVs in [`/data`](data) — see
[`powerbi/BUILD_GUIDE.md`](powerbi/BUILD_GUIDE.md) for the exact visuals,
fields, and layout. Screenshots in [`powerbi/screenshots/`](powerbi/screenshots)
once built.

## Reproduce this

```bash
npm install
createdb wagerme_analytics   # or: psql -c "CREATE DATABASE wagerme_analytics"
export DATABASE_URL="postgresql://USER:PASSWORD@127.0.0.1:5432/wagerme_analytics?schema=public"
npx prisma db push
npm run generate              # populates the dataset
psql "$DATABASE_URL" -f sql/01_activation_funnel.sql
# ...repeat for 02-05, or see generate/generate.ts's console output for the run summary
```

## Repo structure

```
prisma/schema.prisma     # simplified analytics schema (see "Schema" above)
generate/generate.ts     # synthetic data generator, fully documented inline
sql/                      # one .sql file per business question
data/                     # CSV export of each query's result, for Power BI
powerbi/                  # BUILD_GUIDE.md + the finished dashboard once built
```
