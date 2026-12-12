import { isSnowballSport } from "../sim/sports-spec";
import { expect, it } from "vitest";
import { performance } from "node:perf_hooks";
import { writeFileSync } from "node:fs";
import { MatchAuthority } from "../../cryptball-server/src/model";
import {
  MULTIPLAYER_LOBBY_TICKS,
  MULTIPLAYER_OPENING_TICKS,
  decodeSnapshot,
  encodeSnapshot,
  heldCommand,
} from "../protocol";
import { createCryptballSession, SPORT_IDS } from "../sim/session";
import type { SportId } from "../sim/contract";

const horizons = [12, 20, 24, 32];
const warmups = 20;
const samples = 100;
const replayBudgetMs = 4;

function nearestRankP95(ordered: readonly number[]): number {
  return ordered[Math.ceil(ordered.length * 0.95) - 1]!;
}

it("selects the 95th ordered sample for a 100-sample p95", () => {
  expect(nearestRankP95(Array.from({ length: 100 }, (_, i) => i + 1))).toBe(95);
  expect(nearestRankP95([1, 2, 3])).toBe(3);
});

function evolvingSnowballCheckpoints(
  sport: SportId,
  seed: number,
  startingHumans: number,
  retainedHumans: number,
) {
  const authority = new MatchAuthority(`benchmark-${seed}`, false, sport);
  // MatchAuthority uses the round epoch as the Snowball simulation seed.
  authority.epoch = seed;
  const peers = Array.from({ length: startingHumans }, (_, i) => authority.join("p" + i, "Guest"));
  if (sport === "snowball") authority.setBotFill("p0", true);
  for (const peer of peers) authority.ready(peer.id);
  if (authority.phase === "waiting") expect(authority.start()).toBe(true);
  while (
    authority.session.getTick() < MULTIPLAYER_OPENING_TICKS ||
    authority.phase === "countdown"
  )
    authority.advance();
  expect(authority.session.getPhase()).toBe("play");
  const checkpoints = [];
  // Interleave four sequences so each horizon sees distinct snapshot bytes
  // at nearly the same ages, close to the live three-tick broadcast cadence.
  const snapshotEvery = horizons.length;
  // Warm the replay path on earlier checkpoints. The first measured group
  // includes the actual departure and the following three simulation ticks.
  const departureAge = warmups * snapshotEvery + 1;
  const rejoinAge = departureAge + 120;
  const lastAge = departureAge + samples * snapshotEvery - 1;
  for (let age = 1; age <= lastAge; age++) {
    if (age === departureAge)
      for (const peer of peers.slice(retainedHumans)) authority.drop(peer.id);
    if (sport === "snowball-teams" && age === rejoinAge) {
      for (const peer of peers.slice(retainedHumans)) {
        authority.reconnect(peer.id);
        authority.suspend(peer.id, false);
        expect(peer.active).toBe(true);
      }
    }
    for (const [index, peer] of peers.entries()) {
      if (!peer.active || !peer.connected) continue;
      const cycle = (age + seed * 7 + index * 19) % 96;
      const aim =
        ((peer.team === 0 ? 0 : 128) + (cycle < 48 ? 28 : -28) + 256) % 256;
      expect(
        authority.receive(peer.id, {
          epoch: authority.epoch,
          generation: peer.generation,
          seq: peer.lastSeq + 1,
          tick: authority.session.getTick() + 1,
          revision: authority.session.getControllerRevision(peer.id)!,
          command: {
            aim,
            moveX: cycle < 32 ? (peer.team === 0 ? 1 : -1) : 0,
            moveY: cycle < 32 ? (cycle < 16 ? 1 : -1) : 0,
            pack: cycle === 36,
            strikePressed: cycle === 62,
            strikeHeld: cycle >= 62 && cycle < 74,
            strikeReleased: cycle === 74,
          },
        }),
      ).toBe(true);
    }
    authority.advance();
    const events = authority.session.drainEvents();
    const snapshot = authority.snapshot("p0", events);
    const state = snapshot.checkpoint.state;
    expect(state.phase).toBe("play");
    if (age === departureAge)
      for (const peer of peers.slice(retainedHumans))
        expect(
          state.controllers.find((controller) => controller.id === peer.id)
            ?.active,
        ).toBe(false);
    const living = state.players.filter(
      (player) =>
        (state.snowball?.athletes[player.id]?.health ??
          state.dodge?.athletes[player.id]?.lives ??
          0) > 0,
    );
    const uncontrolled = living.filter(
      (player) =>
        !state.controllers.some(
          (controller) =>
            controller.active && controller.playerId === player.id,
        ),
    ).length;
    checkpoints.push({
      checkpointTick: snapshot.tick,
      matchAgeTicks: snapshot.tick - MULTIPLAYER_OPENING_TICKS,
      fromDepartureTicks: age - departureAge,
      livingBots: state.dodge?.humanOnly ? 0 : uncontrolled,
      idleHumans: state.dodge?.humanOnly ? uncontrolled : 0,
      activeHumans: living.length - uncontrolled,
      athletes: state.players.length,
      bytes: encodeSnapshot(snapshot),
    });
  }
  expect(checkpoints).toHaveLength((warmups + samples) * snapshotEvery);
  const edge = checkpoints[departureAge - 1]!;
  if (sport === "snowball-teams") {
    expect(edge.athletes).toBe(startingHumans);
    expect(edge.livingBots).toBe(0);
    expect(edge.idleHumans).toBe(startingHumans - retainedHumans);
    expect(checkpoints[rejoinAge - 1]!.idleHumans).toBe(0);
  } else expect(edge.livingBots).toBe(8 - retainedHumans);
  return checkpoints;
}

function benchmarkEvolvingSnowball() {
  const results = [];
  for (const sport of ["snowball", "snowball-teams"] as const) {
    const fixtures = sport === "snowball" ? [
      { seed: 1, startingHumans: 3, retainedHumans: 1 },
      { seed: 7, startingHumans: 3, retainedHumans: 2 },
      { seed: 29, startingHumans: 3, retainedHumans: 1 },
    ] : [
      { seed: 29, startingHumans: 4, retainedHumans: 3 },
      { seed: 29, startingHumans: 6, retainedHumans: 5 },
      { seed: 29, startingHumans: 8, retainedHumans: 7 },
      { seed: 29, startingHumans: 8, retainedHumans: 8 },
    ];
    for (const { seed, startingHumans, retainedHumans } of fixtures) {
      const checkpoints = evolvingSnowballCheckpoints(sport, seed, startingHumans, retainedHumans);
      for (const [offset, horizon] of horizons.entries()) {
        const session = createCryptballSession({ sportId: sport });
        const sequence = checkpoints.filter(
          (_, index) => index % horizons.length === offset,
        );
        const timings = sequence.map(({ bytes, ...metadata }) => {
          const started = performance.now();
          const snapshot = decodeSnapshot(bytes);
          session.restore(snapshot.checkpoint);
          const { remote, participantId } = snapshot;
          let local = remote[participantId] ?? {};
          for (let tick = 0; tick < horizon; tick++) {
            session.stepParticipants(
              { ...remote, [participantId]: local },
              { automaticSwitches: false },
            );
            local = heldCommand(local, sport);
          }
          session.drainEvents();
          session.observeFor(participantId);
          const seen = new Set<string>();
          for (const event of snapshot.events)
            seen.add(`${event.epoch}:${event.counter}`);
          return {
            ...metadata,
            bytes: bytes.byteLength,
            ms: performance.now() - started,
          };
        });
        const measured = timings.slice(warmups);
        const ordered = measured
          .map((sample) => sample.ms)
          .sort((a, b) => a - b);
        const p95Ms = nearestRankP95(ordered);
        results.push({
          sport,
          horizon,
          seed,
          startingHumans,
          retainedHumans,
          samples: measured.length,
          firstCheckpointMs: measured[0].ms,
          p95Ms,
          maxMs: ordered.at(-1)!,
          withinBudget: p95Ms < replayBudgetMs,
          checkpoints: measured,
        });
      }
    }
  }
  return results;
}

it("measures simulation decode/restore/replay/event intake at bounded horizons with a real clock", () => {
  const report: {
    sport: string;
    horizon: number;
    samples: number;
    p95Ms: number;
    maxMs: number;
    bytes: number;
  }[] = [];
  for (const sport of SPORT_IDS) {
    const authority = new MatchAuthority("benchmark", false, sport);
    const ids = Array.from({ length: authority.capacity }, (_, i) => `p${i}`);
    for (const id of ids) {
      authority.join(id, "Guest");
      authority.ready(id);
    }
    authority.start();
    const sampleTick = MULTIPLAYER_LOBBY_TICKS + MULTIPLAYER_OPENING_TICKS + 60;
    for (let tick = 0; tick < sampleTick; tick++) {
      if (sport === "snowball-teams" && authority.phase === "playing" &&
          authority.session.getTick() >= MULTIPLAYER_OPENING_TICKS) {
        // The authority neutralizes silent controllers after 30 ticks. Keep
        // these seats human-driven so the measured commands actually execute.
        for (const id of ids) {
          const peer = authority.peers.get(id)!;
          expect(authority.receive(id, {
            epoch: authority.epoch, generation: peer.generation,
            seq: peer.lastSeq + 1, tick: authority.session.getTick() + 1,
            revision: authority.session.getControllerRevision(id)!,
            command: { aim: peer.team ? 128 : 0, moveY: tick % 60 < 30 ? 1 : -1 },
          })).toBe(true);
        }
      }
      authority.advance();
    }
    if (sport === "snowball-teams")
      expect(authority.session.capture().state.controllers.filter(c => c.active)).toHaveLength(ids.length);
    expect(authority.session.getPhase()).toBe("play");
    const bytes = encodeSnapshot(
      authority.snapshot("p0", authority.session.drainEvents()),
    );
    const session = createCryptballSession({ sportId: sport });
    for (const horizon of horizons) {
      const timings: number[] = [];
      for (let sample = 0; sample < 120; sample++) {
        const started = performance.now();
        const snapshot = decodeSnapshot(bytes);
        session.restore(snapshot.checkpoint);
        let command = {
          moveX: 1,
          moveY: 0.5,
          aim: sample % 16,
          strikePressed: true,
          [isSnowballSport(sport) ? "slide" : "dash"]: true,
        };
        for (let tick = 0; tick < horizon; tick++) {
          session.stepParticipants(
            Object.fromEntries(ids.map((id) => [id, command])),
          );
          command = heldCommand(command, sport) as typeof command;
        }
        session.drainEvents();
        session.observeFor("p0");
        const seen = new Set<string>();
        for (const event of snapshot.events)
          seen.add(`${event.epoch}:${event.counter}`);
        if (sample >= 20) timings.push(performance.now() - started);
      }
      timings.sort((a, b) => a - b);
      report.push({
        sport,
        horizon,
        samples: timings.length,
        p95Ms: nearestRankP95(timings),
        maxMs: timings.at(-1)!,
        bytes: bytes.byteLength,
      });
    }
  }
  const evolving = benchmarkEvolvingSnowball();
  if (process.env.CRYPTBALL_BENCHMARK_REPORT)
    writeFileSync(
      process.env.CRYPTBALL_BENCHMARK_REPORT,
      JSON.stringify(
        {
          clock: "node:perf_hooks real monotonic",
          referenceDevice:
            "local development host; not supported-device release qualification",
          scope:
            "simulation path only; excludes adapter disposition handling, correction offsets, renderer and browser costs",
          budgetMs: replayBudgetMs,
          evolvingScope:
            "report only: distinct authority checkpoints after player departures, with match age measured from the end of the opening hold",
          report,
          evolving,
        },
        null,
        2,
      ),
    );
  console.info("Cryptball real-clock replay benchmark", JSON.stringify(report));
  const evolvingSummary = evolving.map(({ checkpoints, ...summary }) => ({
    ...summary,
    firstMatchAgeTicks: checkpoints[0].matchAgeTicks,
    lastMatchAgeTicks: checkpoints.at(-1)!.matchAgeTicks,
    minLivingBots: Math.min(...checkpoints.map((sample) => sample.livingBots)),
    maxLivingBots: Math.max(...checkpoints.map((sample) => sample.livingBots)),
  }));
  console.info(
    "Cryptball evolving Snowball replay benchmark (report only)",
    JSON.stringify(evolvingSummary),
  );
  for (const row of report)
    expect.soft(row.p95Ms, JSON.stringify(row)).toBeLessThan(replayBudgetMs);
}, 60000);
