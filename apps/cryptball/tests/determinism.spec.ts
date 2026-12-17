import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { cpus, totalmem, platform, arch } from "node:os";
import { test, expect } from "@playwright/test";
import { runDeterminism, runReplayProfile } from "./determinism/run.ts";
import { SPORT_IDS, sportHasSpecials } from "../sim/session";
import {
  runSnowballBanks,
  runSnowballCombos,
  runSnowballCrossings,
  runSnowballHeights,
  runSportsDeterminism,
  runSportsReplayProfile,
} from "./determinism/sports";
// Checkpoint 29 pins Snowball map identity. The v28 digests were verified
// after normalizing only the checkpoint version and Snowball map field.
// Browser-to-Node parity alone misses regressions shared by both.
const fixtureDigests = {
  runSnowballBanks: "f9d9c55fa39a37476f7d68f35e4bc8d41db2b0bf9ae12776c717a0b65c69cbdb",
  runDeterminism: "86b17d85eb733b566fba98ad797965c6de5de450c9e734e12b3c3d6baf88fb9d",
  runSnowballCombos: "d377c35471006fa748238f3f3d0432f37ff621ae2ddbbd811d07192ed2b8ab9e",
  runSnowballCrossings: "52814cf9d274b95cf938d3b38e3dfb6a1b4937ef6f108c5e972031cc58f92f34",
  runSnowballHeights: "79ca1c61bf9a24fe67056968826db3424bc7baa48a7e64eed0ad07ad4aa7fe7c",
  plainDodge: "788fe29b751418da897bbe07a511dc66dc6856a4463b2ecd7d58bbd30eb941de",
  // MST-201 working sprint baseline. Compared with e183cc84, only the five
  // human Snowball rows changed: Royale and Teams (default, 2v2, 3v3, 4v4).
  // Indoor Dodge is also pinned independently.
  runSportsDeterminism: "050e9998db25055045a6d26af6916bda140fd37dcb94e0e432c0215c6d59aed9",
};
function checkFixture(name: keyof typeof fixtureDigests, result: unknown) {
  expect(createHash("sha256").update(JSON.stringify(result)).digest("hex"), name)
    .toBe(fixtureDigests[name]);
}

const canonical = runDeterminism();
test("full match checkpoint hashes agree with Node at every tick", async ({
  page,
}, info) => {
  checkFixture("runDeterminism", canonical);
  await page.goto("/games/cryptball/tests/determinism/");
  await page.waitForFunction(
    () => typeof (window as any).runDeterminism === "function",
  );
  const actual = (await page.evaluate(() =>
    (window as any).runDeterminism(),
  )) as ReturnType<typeof runDeterminism>;
  for (let tick = 0; tick < canonical.hashes.length; tick++)
    expect(
      actual.hashes[tick],
      `first divergent checkpoint at tick ${tick + 1}`,
    ).toBe(canonical.hashes[tick]);
  expect(actual.hashes.length).toBe(canonical.hashes.length);
  expect(actual.phase).toBe("results");
  expect(actual.scenarios).toEqual(canonical.scenarios);
  for (const scenario of actual.scenarios)
    expect(scenario.slides).toBeGreaterThan(0);
  await page.reload();
  await page.waitForFunction(
    () => typeof (window as any).runReplayProfile === "function",
  );
  const browserProfile = (await page.evaluate(() =>
    (window as any).runReplayProfile(),
  )) as ReturnType<typeof runReplayProfile>;
  const nodeProfile = runReplayProfile();
  expect(browserProfile.fixtureTick).toBe(nodeProfile.fixtureTick);
  expect(browserProfile.ballVelocity).toEqual(nodeProfile.ballVelocity);
  const browserReplayP95Ms = browserProfile.p95Ms;
  const nodeReplayP95Ms = nodeProfile.p95Ms;
  const profile = JSON.stringify(
    {
      engine: info.project.name,
      ticks: actual.hashes.length,
      scenarios: actual.scenarios,
      nodeReplayP95Ms,
      browserReplayP95Ms,
      warmupTrials: 20,
      measuredTrials: 40,
      targetP95Ms: 4,
      meetsTarget: browserReplayP95Ms <= 4 && nodeReplayP95Ms <= 4,
      frameBudgetMs: 16.67,
      hardware: {
        cpu: cpus()[0]?.model,
        logicalCpus: cpus().length,
        memoryGiB: totalmem() / 2 ** 30,
        platform: platform(),
        arch: arch(),
      },
      aiReplanningForced: true,
      replayTicks: 12,
      scenario: "first-moving-ball-after-tick-500",
      fixtureTick: nodeProfile.fixtureTick,
      ballVelocity: nodeProfile.ballVelocity,
      ai: true,
    },
    null,
    2,
  );
  await mkdir(".local-game-tests/cryptball-determinism/profiles", {
    recursive: true,
  });
  await writeFile(
    `.local-game-tests/cryptball-determinism/profiles/${info.project.name}.json`,
    profile,
  );
  await info.attach("replay-profile.json", {
    body: profile,
    contentType: "application/json",
  });
  expect(browserReplayP95Ms).toBeLessThan(16.67);
});

test("Snowball diagonal contact and held poses agree through restores", async ({ page }) => {
  const expected = runSnowballBanks();
  checkFixture("runSnowballBanks", expected);
  await page.goto("/games/cryptball/tests/determinism/");
  expect(await page.evaluate(() => (window as any).runSnowballBanks())).toEqual(expected);
});

test("Snowball combos agree with Node through every moving throw tick", async ({ page }) => {
  await page.goto("/games/cryptball/tests/determinism/");
  const actual = await page.evaluate(() => (window as any).runSnowballCombos());
  const expected = runSnowballCombos();
  checkFixture("runSnowballCombos", expected);
  expect(actual).toEqual(expected);
});

test("Snowball vaults and climbs agree through midair restores", async ({ page }) => {
  await page.goto("/games/cryptball/tests/determinism/");
  const actual = await page.evaluate(() => (window as any).runSnowballCrossings());
  const expected = runSnowballCrossings();
  checkFixture("runSnowballCrossings", expected);
  expect(actual).toEqual(expected);
});

test("Snowball height matchups agree through contact and midair restores", async ({ page }) => {
  const expected = runSnowballHeights();
  checkFixture("runSnowballHeights", expected);
  await page.goto("/games/cryptball/tests/determinism/");
  await page.waitForFunction(() => typeof (window as any).runSnowballHeights === "function");
  const actual = await page.evaluate(() => (window as any).runSnowballHeights());
  expect(actual).toEqual(expected);
});

test("new sports preserve complete match and takeover hashes across runtimes", async ({
  page,
}, info) => {
  test.setTimeout(180000);
  const expected = runSportsDeterminism();
  checkFixture("plainDodge", expected.filter(row => row.sportId === "crypt-dodge"));
  checkFixture("runSportsDeterminism", expected);
  await page.goto("/games/cryptball/tests/determinism/");
  await page.waitForFunction(
    () => typeof (window as any).runSportsDeterminism === "function",
  );
  const actual = (await page.evaluate(() =>
    (window as any).runSportsDeterminism(),
  )) as ReturnType<typeof runSportsDeterminism>;
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    const source = expected[i],
      result = actual[i];
    expect(result.sportId).toBe(source.sportId);
    const scenario = "snowTeamSize" in source && source.snowTeamSize
      ? `${source.snowTeamSize}v${source.snowTeamSize} human Snowball teams` : `${source.sportId} humans=${source.humans}`;
    expect(result.hashes.length).toBe(source.hashes.length);
    const mismatch = result.hashes.findIndex(
      (value, tick) => value !== source.hashes[tick],
    );
    expect(
      mismatch,
      `${scenario} first divergent tick ${mismatch + 1}`,
    ).toBe(-1);
    expect(result.eventCounts).toEqual(source.eventCounts);
    if (result.humans && (result.sportId === "snowball" || result.sportId === "snowball-teams"))
      expect(result.eventCounts["snowball-fake"], scenario).toBe(1);
    expect(result.score).toEqual(source.score);
    if ("snowTeamSize" in source && source.snowTeamSize)
      expect(result.eventCounts["dodge-throw"], scenario).toBeGreaterThan(0);
    if (!result.humans) {
      expect(result.phase, `${result.sportId} bots must finish a match`).toBe(
        "results",
      );
      if (result.sportId === "snowball") {
        expect(result.winnerId).toMatch(/^player-[0-7]$/);
        expect(result.eventCounts["snowball-hit"]).toBeGreaterThan(0);
      } else if (result.sportId !== "crypt-guardian")
        expect(result.score[0] + result.score[1]).toBeGreaterThan(0);
    }
    if (result.sportId === "rift-volley")
      expect(result.maximumHeight).toBeGreaterThan(24 * 256);
  }
  for (const sportId of SPORT_IDS) {
    const specials = actual.filter((scenario) => scenario.sportId === sportId)
      .flatMap((scenario) => Object.keys(scenario.eventCounts).filter((key) => key.startsWith("special:")));
    if (!sportHasSpecials(sportId)) {
      expect(specials, `${sportId} uses cosmetic teams`).toEqual([]);
      continue;
    }
    for (const team of ["rams", "foxes", "owls", "gators", "bats", "hornets"])
      expect(specials, `${sportId} must exercise ${team}`).toContain(`special:${team}`);
  }
  await page.reload();
  await page.waitForFunction(
    () => typeof (window as any).runSportsReplayProfile === "function",
  );
  const browserProfiles = (await page.evaluate(() =>
    (window as any).runSportsReplayProfile(),
  )) as ReturnType<typeof runSportsReplayProfile>;
  const nodeProfiles = runSportsReplayProfile();
  const report = {
    engine: info.project.name,
    scenarios: actual.map(({ hashes, ...summary }) => ({
      ...summary,
      ticks: hashes.length,
    })),
    browserProfiles,
    nodeProfiles,
    replayTicks: 12,
    warmupTrials: 20,
    measuredTrials: 40,
  };
  const reportDir = ".local-game-tests/cryptball-determinism/profiles";
  await mkdir(reportDir, { recursive: true });
  await writeFile(
    `${reportDir}/sports-${info.project.name}.json`,
    JSON.stringify(report, null, 2),
  );
  for (let i = 0; i < nodeProfiles.length; i++) {
    const profile = browserProfiles[i];
    expect(profile.fixtureHash).toBe(nodeProfiles[i].fixtureHash);
    expect(profile.checkpointBytes).toBe(nodeProfiles[i].checkpointBytes);
    expect(profile.p95Ms, `${profile.sportId} restore and replay p95`).toBeLessThan(16.67);
  }
});
