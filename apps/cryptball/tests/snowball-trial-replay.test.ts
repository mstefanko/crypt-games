import { beforeAll, describe, expect, it } from "vitest";
import {
  assertSemanticEvents, assertVersion29Replay, assertVersion29SemanticCheckpoint, readSupplemental, readYardTrial,
  readYardV29Digests, replayYardTrial, yardTrials,
} from "../../../scripts/snowball-trials/parity";
import { digest, isLive, trialSession } from "../../../scripts/snowball-trials/session";
import { profilePackets } from "../../../scripts/snowball-trials/packets";
import { sees, threatRows } from "../../../scripts/snowball-trials/threats";
import { getSnowballMap } from "../sim/modes/snowball/maps";
import { snowballSpawnMarks } from "../sim/modes/snowball/spec";
import { FIXED } from "../sim/rules";
import { SNOWBALL_CAMERAS } from "../src/snowball-camera";

const supplemental = readSupplemental();
const version29Digests = readYardV29Digests();

describe.each(yardTrials)("Yard Trial A %s", name => {
  const { golden, sourceSha256 } = readYardTrial(name);
  const expected = supplemental[name];
  let actual: ReturnType<typeof replayYardTrial>;

  beforeAll(() => {
    actual = replayYardTrial(golden);
  });

  it("preserves semantic parity at every recorded checkpoint and after mid-action restore", () => {
    expect(sourceSha256).toBe(expected.sourceSha256);
    expect(actual.final.state.tick).toBe(golden.ticks);
    expect(actual.checkpoints.map(row => row.tick)).toEqual(expected.checkpoints.map(row => row.tick));
    for (const [index, { tick, state }] of actual.checkpoints.entries()) {
      assertVersion29SemanticCheckpoint(state, expected.checkpoints[index].state, `${name} checkpoint tick ${tick}`);
    }
    expect(expected.checkpoints.at(-1)?.tick).toBe(golden.ticks);
    const final = expected.checkpoints.at(-1)!.state;
    assertVersion29SemanticCheckpoint(actual.final, final, `${name} final checkpoint`);
    assertVersion29SemanticCheckpoint(actual.resumedFinal, final, `${name} restored final checkpoint`);
    expect(actual.crossings).toEqual(golden.crossings);
    if (name.endsWith("crossing")) {
      expect(actual.crossings.map(c => [c.id, c.phase])).toEqual([["yard-mound", "enter"], ["yard-mound", "exit"]]);
      const resume = actual.checkpoints.find(row => row.tick === golden.resume.state.tick);
      expect(resume?.state.state.players.some(p => p.traverse)).toBe(true);
    }
  });

  it("preserves semantic parity for ordered event payloads and the restored suffix", () => {
    assertSemanticEvents(actual.events, expected.events, name);
    expect(actual.resumeEventOffset).toBe(expected.resumeEventOffset);
    assertSemanticEvents(actual.resumedEvents, expected.events.slice(expected.resumeEventOffset), `${name} restored`);
    expect([...new Set(actual.events.map(e => e.type))].sort()).toEqual(golden.eventTypes);
    if (!name.endsWith("crossing")) {
      expect(actual.events.some(e => e.type === "snowball-ready")).toBe(true);
      expect(actual.events.some(e => e.type === "snowball-hit" || e.type === "dodge-ding")).toBe(true);
    }
  });

  it("matches normalized v28 and raw v29 full checkpoint and event digests", () => {
    assertVersion29Replay(golden, actual, version29Digests[name], name);
  });

  it("preserves Classic and all Three preset projections and round trips", () => {
    expect(actual.classic).toEqual(golden.projected);
    expect(Math.max(...actual.classic.flat().map(row => row.error))).toBeLessThan(2);
    expect(actual.three).toEqual(expected.three);
    for (const { presets } of actual.three) {
      expect(presets.map(row => row.preset)).toEqual(SNOWBALL_CAMERAS);
      for (const { players } of presets) {
        for (const { error } of players) expect(error).toBeLessThan(2);
      }
    }
  });
});

describe("Yard Trial A parity regression guards", () => {
  const { golden } = readYardTrial("royale");
  const expected = supplemental.royale.checkpoints[0].state;
  let actual: ReturnType<typeof replayYardTrial>;

  beforeAll(() => {
    actual = replayYardTrial(golden);
  });

  it("accepts reordered object keys in the semantic comparison", () => {
    const { version, rng, state, ...rest } = actual.checkpoints[0].state;
    const reorderedState = Object.fromEntries(Object.entries(state).reverse()) as typeof state;
    assertVersion29SemanticCheckpoint({ rng, state: reorderedState, ...rest, version }, expected, "checkpoint tick 0");
  });

  it.each([28, 30])("rejects checkpoint version %i before normalization", version => {
    const changed = structuredClone(actual.checkpoints[0].state);
    Reflect.set(changed, "version", version);
    expect(() => assertVersion29SemanticCheckpoint(changed, expected, "checkpoint tick 0")).toThrow("$.version");
  });

  it.each(["expanded-yard", "c-lite"] as const)("rejects the registered %s map", id => {
    const changed = structuredClone(actual.checkpoints[0].state);
    changed.state.snowballMap = getSnowballMap(id).identity;
    expect(() => assertVersion29SemanticCheckpoint(changed, expected, "checkpoint tick 0")).toThrow("$.state.snowballMap");
  });

  it.each([
    ["schemaVersion", 2], ["catalogueVersion", 2], ["id", "unknown"], ["revision", 2],
    ["digest", "0".repeat(64)], ["extra", true],
  ])("rejects a changed or extra Yard identity field %s", (field, value) => {
    const changed = structuredClone(actual.checkpoints[0].state);
    Object.assign(changed.state.snowballMap!, { [field]: value });
    expect(() => assertVersion29SemanticCheckpoint(changed, expected, "checkpoint tick 0")).toThrow("$.state.snowballMap");
  });

  it("rejects an absent map and a missing identity field", () => {
    const changed = structuredClone(actual.checkpoints[0].state);
    Reflect.deleteProperty(changed.state.snowballMap!, "revision");
    expect(() => assertVersion29SemanticCheckpoint(changed, expected, "checkpoint tick 0")).toThrow("$.state.snowballMap");
    delete changed.state.snowballMap;
    expect(() => assertVersion29SemanticCheckpoint(changed, expected, "checkpoint tick 0")).toThrow("$.state.snowballMap");
  });

  it("checks the version and map on the separate final and restored captures", () => {
    const wrongFinal = structuredClone(actual);
    Reflect.set(wrongFinal.final, "version", 28);
    expect(() => assertVersion29Replay(golden, wrongFinal, version29Digests.royale, "royale"))
      .toThrow("final checkpoint $.version");

    const wrongRestore = structuredClone(actual);
    wrongRestore.resumedFinal.state.snowballMap = getSnowballMap("c-lite").identity;
    expect(() => assertVersion29Replay(golden, wrongRestore, version29Digests.royale, "royale"))
      .toThrow("restored final checkpoint $.state.snowballMap");
  });

  it("rejects changed gameplay, RNG, unlisted metadata and player order", () => {
    const checkpoint = actual.checkpoints[0].state;
    const changed = structuredClone(checkpoint);
    changed.state.players[0].x++;
    expect(() => assertVersion29SemanticCheckpoint(changed, expected, "checkpoint tick 0")).toThrow("$.state.players[0].x");

    const streams = checkpoint.rng.streams.map(stream => ({ ...stream, draws: stream.draws + 1 }));
    const rng = { ...checkpoint, rng: { ...checkpoint.rng, streams } };
    expect(() => assertVersion29SemanticCheckpoint(rng, expected, "checkpoint tick 0")).toThrow("$.rng.streams[0].draws");

    const nestedVersion = { ...checkpoint, state: { ...checkpoint.state, version: 1 } };
    expect(() => assertVersion29SemanticCheckpoint(nestedVersion, expected, "checkpoint tick 0")).toThrow("$.state.version");

    const nestedMap = { ...checkpoint, snowballMap: checkpoint.state.snowballMap };
    expect(() => assertVersion29SemanticCheckpoint(nestedMap, expected, "checkpoint tick 0")).toThrow("$.snowballMap");

    const reordered = structuredClone(checkpoint);
    reordered.state.players.reverse();
    expect(() => assertVersion29SemanticCheckpoint(reordered, expected, "checkpoint tick 0")).toThrow(/players/);
  });

  it("rejects a changed checkpoint despite a matching v29 digest", () => {
    const changed = structuredClone(actual);
    changed.checkpoints[0].state.state.players[0].x++;
    const digests = structuredClone(version29Digests.royale);
    digests.checkpoints[0].digest = digest(changed.checkpoints[0].state);
    expect(() => assertVersion29Replay(golden, changed, digests, "royale")).toThrow("royale full checkpoint digest at tick 0");
  });

  it("rejects a wrong v29 checkpoint digest after historical parity passes", () => {
    const digests = structuredClone(version29Digests.royale);
    digests.checkpoints[0].digest = golden.checkpoints[0].sha256;
    expect(() => assertVersion29Replay(golden, actual, digests, "royale")).toThrow("v29 full checkpoint digest at tick 0");
  });

  it.each([
    ["final", "final checkpoint"], ["resumedFinal", "restored final checkpoint"],
    ["events", "event"], ["resumeEvents", "restored event"],
  ] as const)("rejects a wrong v29 %s digest", (field, label) => {
    const digests = { ...version29Digests.royale, [field]: "0".repeat(64) };
    expect(() => assertVersion29Replay(golden, actual, digests, "royale")).toThrow(`v29 full ${label} digest`);
  });

  it("rejects an event payload change and a same-tick order change", () => {
    const { events } = actual;
    const expected = supplemental.royale.events;
    const reorderedKeys = events.map(event => Object.fromEntries(Object.entries(event).reverse()) as typeof event);
    expect(() => assertSemanticEvents(reorderedKeys, expected, "royale")).not.toThrow();

    const payload = structuredClone(events);
    const contact = payload.findIndex(event => event.type === "snowball-hit");
    expect(contact).toBeGreaterThanOrEqual(0);
    payload[contact].playerId = "changed-target";
    expect(() => assertSemanticEvents(payload, expected, "royale")).toThrow(/changed-target/);

    const swapped = [...events];
    const adjacent = events.findIndex((event, index) => event.tick === events[index + 1]?.tick);
    expect(adjacent).toBeGreaterThanOrEqual(0);
    [swapped[adjacent], swapped[adjacent + 1]] = [swapped[adjacent + 1], swapped[adjacent]];
    expect(() => assertSemanticEvents(swapped, expected, "royale")).toThrow(`event #${adjacent} at tick ${events[adjacent].tick}`);
  });
});

describe("Yard Trial A geometry and threats", () => {
  it("reproduces all 28 full-roster tall-cover pairs from the runtime Yard geometry", () => {
    const marks = snowballSpawnMarks(8).map(({ x, y }) => ({ x: x * FIXED, y: y * FIXED }));
    const blocked = (pad: number) => marks.flatMap((a, i) => marks.slice(i + 1)
      .flatMap((b, j) => sees(a, b, pad) ? [] : [`${i + 1}/${i + j + 2}`]));
    expect(blocked(0)).toEqual(["1/6", "2/3", "3/8", "5/7"]);
    expect(blocked(3)).toEqual(["1/6", "2/3", "3/4", "3/8", "5/6", "5/7", "6/8", "7/8"]);
  });

  it.each([["royale", 7], ["teams-2", 2], ["teams-3", 3], ["teams-4", 4]] as const)(
    "keeps %s opening threat counts within hostile roster size",
    (name, max) => {
      const { golden: { trial } } = readYardTrial(name);
      const { session } = trialSession(trial);
      while (!isLive(session.observe())) session.stepParticipants();
      const state = session.observe();
      const rows = threatRows(state, 0);
      expect(rows).toHaveLength(state.players.length);
      expect(rows.some(row => row.firstLoaded !== null)).toBe(true);
      for (const row of rows) {
        expect(row.loaded).toBe(row.allReady);
        expect(row.loaded).toBeLessThanOrEqual(max);
        if (row.firstLoaded) expect(row.firstLoaded.hitIn).toBeGreaterThan(row.firstLoaded.delay);
      }
    },
  );
});

describe("Yard Trial A packet sampling", () => {
  it.each(["snowball", "snowball-teams"] as const)("encodes and decodes %s snapshots in both roles", sport => {
    const result = profilePackets(sport, 360);
    expect(result.players).toBe(8);
    expect(result.observers).toBe(8);
    expect(result.activeTick).toBeGreaterThan(0);
    expect(result.maxShots).toBeGreaterThan(0);
    expect(result.packetErrors).toEqual([]);
    expect(result.bytes.player.count).toBe(result.bytes.observer.count * result.players);
    expect(result.bytes.player.max).toBeLessThanOrEqual(result.hardLimitBytes);
    expect(result.bytes.observer.max).toBeLessThanOrEqual(result.hardLimitBytes);
  });
});
