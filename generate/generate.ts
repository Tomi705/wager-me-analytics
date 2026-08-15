// Synthetic-but-realistic usage generator for the wager-me-analytics case study.
//
// wager-me is pre-launch — real usage history is ~20 minutes of E2E test
// fixtures, not enough to say anything real about activation or retention.
// This script models six months of plausible usage instead, and is
// deliberately transparent about being a model: every probability below is
// a parameter, not a measurement, and the methodology is documented in the
// README right alongside the findings.
//
// Design, in one pass:
//   1. Generate signup cohorts week by week over a 26-week window, with a
//      mild growth trend (early weeks smaller than later weeks).
//   2. ~22% of signups never play a single round — pure funnel drop-off.
//   3. The rest are grouped into friend clusters of 2-6. Cluster member 0
//      is an organic signup; members 1+ are invited by an earlier cluster
//      member via a round invite (wager-me's actual growth loop — you invite
//      someone to a *round*, not to the app generically) and their
//      `referredById` is set accordingly.
//   4. Each cluster gets an engagement tier (power / casual / low) that sets
//      how many rounds it plays over the months after it forms, with
//      frequency decaying over time (most social apps: strong first month,
//      long tail after).
//   5. Each round gets a competition with a type/stake drawn from a fixed
//      distribution. Abandonment probability (started, never finished)
//      varies by stake type — bragging-rights rounds are the easiest to
//      walk away from, cash the hardest — which is the actual finding in
//      sql/04_stake_type_completion.sql, not a coincidence.
//   6. Repeat head-to-head opponents accumulate a Rivalry row, same as the
//      real app.
//
// Everything here is inserted with explicit historical timestamps — nothing
// depends on the database clock — so the funnel/cohort queries see a real
// six-month spread, not everything stamped "now".

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// Deterministic PRNG so re-running this script reproduces the same dataset.
let seedState = 1337;
function rand() {
  seedState = (seedState * 1103515245 + 12345) % 2147483648;
  return seedState / 2147483648;
}
function randInt(min: number, max: number) {
  return min + Math.floor(rand() * (max - min + 1));
}
function pick<T>(arr: T[]): T {
  return arr[randInt(0, arr.length - 1)];
}

const WEEKS = 26;
const SIM_START = new Date();
SIM_START.setDate(SIM_START.getDate() - WEEKS * 7);

const FIRST_NAMES = [
  "Alex", "Jordan", "Sam", "Taylor", "Morgan", "Casey", "Riley", "Drew", "Jamie", "Cameron",
  "Blake", "Reese", "Quinn", "Avery", "Rowan", "Skyler", "Dakota", "Elliot", "Hayden", "Emerson",
  "Marcus", "Devon", "Kai", "Logan", "Parker", "Sawyer", "Finn", "Micah", "Grant", "Wes",
];
const LAST_INITIALS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

const COURSES = [
  "Sault Sainte Marie Country Club", "Crimson Ridge", "Whitepine Links",
  "Northbrook Municipal", "Old Mill Fairways",
];

const COMPETITION_TYPES = ["head_to_head", "lowest_score", "skins", "closest_to_pin"];
// Cash stakes restricted to score-based types, mirroring the real app's rule
// (closest_to_pin is self-declared/judged, not integrity-safe for money yet).
const CASH_ELIGIBLE_TYPES = ["head_to_head", "lowest_score", "skins"];

function pickCompetitionType() {
  const r = rand();
  if (r < 0.45) return "head_to_head";
  if (r < 0.65) return "skins";
  if (r < 0.85) return "lowest_score";
  return "closest_to_pin";
}
function pickStake(type: string) {
  const r = rand();
  const cashOk = CASH_ELIGIBLE_TYPES.includes(type);
  if (cashOk && r < 0.15) return { stakeType: "cash", stakeAmount: pick([500, 1000, 2000, 2500]) };
  if (r < 0.55) return { stakeType: "xp", stakeAmount: pick([200, 500, 750, 1000]) };
  return { stakeType: "bragging_rights", stakeAmount: 0 };
}
// Abandonment probability by stake type — the case study's actual finding:
// having something on the line correlates with finishing what you started.
const ABANDON_RATE: Record<string, number> = { bragging_rights: 0.20, xp: 0.11, cash: 0.05 };

function weekDate(week: number, dayOffset = 0) {
  const d = new Date(SIM_START);
  d.setDate(d.getDate() + week * 7 + dayOffset);
  return d;
}

type GenUser = {
  id: string;
  createdAtWeek: number;
  clusterId: number | null;
  neverActive: boolean;
};

async function main() {
  console.log("Generating synthetic wager-me usage data...");

  // ---- Courses -------------------------------------------------------
  const courses = [];
  for (const name of COURSES) courses.push(await prisma.golfCourse.create({ data: { name } }));

  // ---- Signup cohorts, week by week, mild growth trend ---------------
  const TOTAL_USERS = 350;
  const weights = Array.from({ length: WEEKS }, (_, w) => 1 + w * 0.12); // later weeks bigger
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const perWeek = weights.map((w) => Math.round((w / weightSum) * TOTAL_USERS));

  // ---- Assign users to clusters up front (so referredById exists before insert) ----
  const NEVER_ACTIVE_RATE = 0.22;
  const users: GenUser[] = [];
  let uid = 0;
  const usedNames = new Set<string>();
  function uniqueUsername() {
    let name: string;
    do {
      name = `${pick(FIRST_NAMES).toLowerCase()}${pick(LAST_INITIALS).toLowerCase()}${randInt(1, 999)}`;
    } while (usedNames.has(name));
    usedNames.add(name);
    return name;
  }

  // Build clusters: each cluster forms in a given week, sized 2-6, with a tier.
  type Cluster = { id: number; formWeek: number; tier: "power" | "casual" | "low"; memberIds: string[] };
  const clusters: Cluster[] = [];
  let clusterSeq = 0;

  for (let w = 0; w < WEEKS; w++) {
    let toPlace = perWeek[w];
    while (toPlace > 0) {
      const neverActiveHere = Math.round(toPlace * NEVER_ACTIVE_RATE * rand() * 2); // noisy but bounded
      const neverActiveCount = Math.min(toPlace, neverActiveHere);
      for (let i = 0; i < neverActiveCount; i++) {
        users.push({ id: `pending-${uid++}`, createdAtWeek: w, clusterId: null, neverActive: true });
        toPlace--;
      }
      if (toPlace <= 0) break;

      const size = Math.min(toPlace, randInt(2, 6));
      const tierRoll = rand();
      const tier: Cluster["tier"] = tierRoll < 0.15 ? "power" : tierRoll < 0.70 ? "casual" : "low";
      const cluster: Cluster = { id: clusterSeq++, formWeek: w, tier, memberIds: [] };
      for (let i = 0; i < size; i++) {
        const u: GenUser = { id: `pending-${uid++}`, createdAtWeek: w, clusterId: cluster.id, neverActive: false };
        users.push(u);
        cluster.memberIds.push(u.id);
      }
      clusters.push(cluster);
      toPlace -= size;
    }
  }

  console.log(`Planned ${users.length} users across ${clusters.length} clusters.`);

  // ---- Insert users (organic first-in-cluster, then invited members) --
  const idMap = new Map<string, string>(); // pending id -> real cuid
  const clusterFirstMember = new Map<number, string>();
  const insertedByWeek: { id: string; week: number }[] = []; // for backdated referrer lookups

  for (const cluster of clusters) {
    for (let i = 0; i < cluster.memberIds.length; i++) {
      const pendingId = cluster.memberIds[i];
      const genUser = users.find((u) => u.id === pendingId)!;
      const createdAt = weekDate(genUser.createdAtWeek, randInt(0, 6));
      const isFirst = i === 0;
      const referredByPending = isFirst ? null : cluster.memberIds[randInt(0, i - 1)];
      const referredById = referredByPending ? idMap.get(referredByPending) ?? null : null;

      const created = await prisma.user.create({
        data: {
          username: uniqueUsername(),
          displayName: "Player",
          createdAt,
          signupSource: isFirst ? "organic" : "invite",
          referredById,
        },
      });
      idMap.set(pendingId, created.id);
      insertedByWeek.push({ id: created.id, week: genUser.createdAtWeek });
      if (isFirst) clusterFirstMember.set(cluster.id, created.id);

      await prisma.analyticsEvent.create({
        data: { userId: created.id, event: "signup_started", propsJson: JSON.stringify({ hasInvite: !isFirst }), createdAt },
      });
      await prisma.analyticsEvent.create({
        data: { userId: created.id, event: "signup_completed", propsJson: "{}", createdAt },
      });
      if (!isFirst && referredById) {
        await prisma.analyticsEvent.create({
          data: { userId: created.id, event: "invite_accepted", propsJson: JSON.stringify({ referredById }), createdAt },
        });
      }
    }
  }

  // Never-active users: still sign up (some invited, some organic), never play.
  // Sorted by week so each user can only be "invited" by someone who
  // genuinely signed up earlier — insertedByWeek only ever contains people
  // already in the database by the time we get here.
  const neverActiveUsers = users.filter((u) => u.neverActive).sort((a, b) => a.createdAtWeek - b.createdAtWeek);
  for (const u of neverActiveUsers) {
    const createdAt = weekDate(u.createdAtWeek, randInt(0, 6));
    const earlierCandidates = insertedByWeek.filter((c) => c.week <= u.createdAtWeek);
    const invited = rand() < 0.35 && earlierCandidates.length > 0;
    const referredById = invited ? pick(earlierCandidates).id : null;
    const created = await prisma.user.create({
      data: {
        username: uniqueUsername(),
        displayName: "Player",
        createdAt,
        signupSource: invited ? "invite" : "organic",
        referredById,
      },
    });
    idMap.set(u.id, created.id);
    await prisma.analyticsEvent.create({
      data: { userId: created.id, event: "signup_started", propsJson: JSON.stringify({ hasInvite: invited }), createdAt },
    });
    await prisma.analyticsEvent.create({
      data: { userId: created.id, event: "signup_completed", propsJson: "{}", createdAt },
    });
    if (invited) {
      await prisma.analyticsEvent.create({
        data: { userId: created.id, event: "invite_accepted", propsJson: JSON.stringify({ referredById }), createdAt },
      });
    }
  }

  console.log(`Inserted ${idMap.size} users.`);

  // ---- Per-user skill (persistent, drives who tends to win) -----------
  const skill = new Map<string, number>();
  for (const realId of idMap.values()) skill.set(realId, 0.25 + rand() * 0.4);

  // ---- Play out rounds per cluster, frequency decaying after formation --
  const TIER_ROUNDS: Record<string, [number, number]> = { power: [10, 22], casual: [3, 8], low: [1, 2] };
  let roundsCreated = 0;
  let roundsAbandoned = 0;
  const rivalryKey = (a: string, b: string) => [a, b].sort().join(":");
  const rivalryTally = new Map<string, { aId: string; bId: string; aWins: number; bWins: number }>();

  for (const cluster of clusters) {
    const memberRealIds = cluster.memberIds.map((p) => idMap.get(p)!);
    const [minR, maxR] = TIER_ROUNDS[cluster.tier];
    const roundCount = randInt(minR, maxR);
    const weeksAvailable = WEEKS - cluster.formWeek;
    if (weeksAvailable <= 0) continue;

    for (let r = 0; r < roundCount; r++) {
      // Frequency decays: early rounds land sooner after formation, later
      // rounds are spread further out (the long tail of a cooling-off cluster).
      const progress = r / roundCount;
      const weekOffset = Math.min(weeksAvailable - 1, Math.floor(progress * weeksAvailable + rand() * 3));
      const week = cluster.formWeek + weekOffset;
      const teeTime = weekDate(week, randInt(0, 6));

      const course = pick(courses);
      const groupSize = Math.min(memberRealIds.length, randInt(2, Math.min(4, memberRealIds.length)));
      const shuffled = [...memberRealIds].sort(() => rand() - 0.5);
      const players = shuffled.slice(0, groupSize);
      const creatorId = pick(players);

      const type = pickCompetitionType();
      const { stakeType, stakeAmount } = pickStake(type);
      const abandoned = rand() < ABANDON_RATE[stakeType];

      const round = await prisma.golfRound.create({
        data: {
          courseId: course.id,
          creatorId,
          teeTime,
          status: abandoned ? "abandoned" : "completed",
          players: { create: players.map((userId) => ({ userId })) },
        },
      });
      roundsCreated++;
      if (abandoned) roundsAbandoned++;

      await prisma.analyticsEvent.create({
        data: { userId: creatorId, event: "round_created", propsJson: JSON.stringify({ roundId: round.id }), createdAt: teeTime },
      });
      for (const p of players) {
        if (p === creatorId) continue;
        await prisma.analyticsEvent.create({
          data: { userId: p, event: "round_joined", propsJson: JSON.stringify({ roundId: round.id }), createdAt: teeTime },
        });
      }

      const competition = await prisma.competition.create({
        data: { roundId: round.id, type, status: abandoned ? "abandoned" : "completed", stakeType, stakeAmount },
      });

      if (!abandoned) {
        // Winner: skill-weighted draw among participants.
        const weighted = players.map((p) => ({ p, s: skill.get(p)! + rand() * 0.3 }));
        weighted.sort((a, b) => b.s - a.s);
        const winnerId = weighted[0].p;

        await prisma.competitionResult.create({ data: { competitionId: competition.id, winnerId } });
        await prisma.analyticsEvent.create({
          data: { userId: winnerId, event: "competition_completed", propsJson: JSON.stringify({ competitionId: competition.id, won: true }), createdAt: teeTime },
        });

        for (const p of players) {
          await prisma.user.update({
            where: { id: p },
            data: {
              xp: { increment: p === winnerId ? 40 : 10 },
              wins: { increment: p === winnerId ? 1 : 0 },
              losses: { increment: p === winnerId ? 0 : 1 },
            },
          });
        }

        // Rivalry: head-to-head only, tally repeat opponents.
        if (type === "head_to_head" && players.length === 2) {
          const [a, b] = players;
          const key = rivalryKey(a, b);
          const entry = rivalryTally.get(key) ?? { aId: a < b ? a : b, bId: a < b ? b : a, aWins: 0, bWins: 0 };
          if (winnerId === entry.aId) entry.aWins++; else entry.bWins++;
          rivalryTally.set(key, entry);
        }
      }
    }
  }

  console.log(`Created ${roundsCreated} rounds (${roundsAbandoned} abandoned, ${((roundsAbandoned / roundsCreated) * 100).toFixed(1)}%).`);

  // ---- Materialize rivalries: only pairs who've played each other 2+ times --
  let rivalryCount = 0;
  for (const { aId, bId, aWins, bWins } of rivalryTally.values()) {
    if (aWins + bWins < 2) continue;
    await prisma.rivalry.create({ data: { aId, bId, aWins, bWins } });
    rivalryCount++;
  }
  console.log(`Materialized ${rivalryCount} rivalries (2+ head-to-head meetings).`);

  console.log("Done.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
