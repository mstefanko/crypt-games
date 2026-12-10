import { setRouteVariant } from "../sim/modes/snowball/geometry";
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
import type { SportId } from "../sim/sports-spec";

const horizons = [12, 20, 24, 32];
const warmups = 20;
const samples = 100;

function evolvingSnowballCheckpoints(
  sport: SportId,
  seed: number,
  retainedHumans: number,
) {
  const authority = new MatchAuthority(`benchmark-${seed}`, false, sport);
  // MatchAuthority uses the round epoch as the Snowball simulation seed.
  authority.epoch = seed;
  const peers = ["p0", "p1", "p2"].map((id) => authority.join(id, "Guest"));
  if (sport === "snowball") authority.setBotFill("p0", true);
  for (const peer of peers) authority.ready(peer.id);
  expect(authority.start()).toBe(true);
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
  const lastAge = departureAge + samples * snapshotEvery - 1;
  for (let age = 1; age <= lastAge; age++) {
    if (age === departureAge)
      for (const peer of peers.slice(retainedHumans)) authority.drop(peer.id);
    for (const [index, peer] of peers.entries()) {
      if (!peer.active || !peer.connected) continue;
      const cycle = (age + seed * 7 + index * 19) % 96;
      const aim =
        ((peer.team === 0 ? 0 : 128) + (cycle < 48 ? 28 : -28) + 256) % 256;
      expect(
        authority.receive(peer.id, {
          epoch: authority.epoch,
          generation: peer.generation,
          seq: age,
          tick: authority.session.getTick() + 1,
          revision: authority.session.getControllerRevision(peer.id)!,
          command: {
            aim,
            moveX: cycle < 32 ? Math.sign(64 - aim) : 0,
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
    const livingBots = living.filter(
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
      livingBots,
      livingHumans: living.length - livingBots,
      bytes: encodeSnapshot(snapshot),
    });
  }
  expect(checkpoints).toHaveLength((warmups + samples) * snapshotEvery);
  expect(checkpoints[departureAge - 1]?.livingBots).toBe(8 - retainedHumans);
  return checkpoints;
}

function benchmarkEvolvingSnowball() {
  const results = [];
  for (const sport of ["snowball-teams"] as const) {
    for (const { seed, retainedHumans } of [
      { seed: 1, retainedHumans: 1 },
      { seed: 7, retainedHumans: 2 },
      { seed: 29, retainedHumans: 1 },
    ]) {
      setRouteVariant("fast");
      const checkpoints = evolvingSnowballCheckpoints(
        sport,
        seed,
        retainedHumans,
      );
      for (const [offset, horizon] of horizons.entries()) {
        const session = createCryptballSession({ sportId: sport });
        const sequence = checkpoints.filter(
          (_, index) => index % horizons.length === offset,
        );
        const variants = ["exact", "fast", "cache", "cold"] as const;
        const resultsByVariant = variants.map(() => [] as typeof sequence[number][]);
        sequence.forEach(({ bytes, ...metadata }, index) => {
          const output = [];
          for (let n = 0; n < variants.length; n++) {
            const i = (index + n) % variants.length;
            setRouteVariant(variants[i]);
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
            resultsByVariant[i].push({
              ...metadata, bytes: bytes.byteLength, ms: performance.now() - started,
            });
            output.push(JSON.stringify(session.capture()));
          }
          for (const checkpoint of output) if (checkpoint !== output[0]) throw Error("Replay state differed");
        });
        for (const [i, timings] of resultsByVariant.entries()) {
        const measured = timings.slice(warmups);
        const ordered = measured
          .map((sample) => sample.ms)
          .sort((a, b) => a - b);
        results.push({
          sport,
          horizon,
          seed,
          variant: variants[i],
          retainedHumans,
          samples: measured.length,
          firstCheckpointMs: measured[0].ms,
          p95Ms: ordered[Math.ceil(ordered.length * 0.95) - 1]!,
          maxMs: ordered.at(-1)!,
          withinBudget: ordered[Math.ceil(ordered.length * 0.95) - 1]! < 4,
          checkpoints: measured,
        });
        }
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
  for (const sport of SPORT_IDS.slice(0, 0)) {
    const authority = new MatchAuthority("benchmark", false, sport);
    const ids = Array.from({ length: authority.capacity }, (_, i) => `p${i}`);
    for (const id of ids) {
      authority.join(id, "Guest");
      authority.ready(id);
    }
    authority.start();
    const sampleTick = MULTIPLAYER_LOBBY_TICKS + MULTIPLAYER_OPENING_TICKS + 60;
    for (let tick = 0; tick < sampleTick; tick++) authority.advance();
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
        p95Ms: timings[Math.floor(timings.length * 0.95)]!,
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
    "Cryptball evolving Snowball replay benchmark",
    JSON.stringify(evolvingSummary),
  );
  for (const row of report)
    expect.soft(row.p95Ms, JSON.stringify(row)).toBeLessThan(4);
}, 120000);
