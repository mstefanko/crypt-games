import { deepStrictEqual, strictEqual } from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { Checkpoint, GameEvent, Observation } from "../../apps/cryptball/sim/contract";
import { FIXED } from "../../apps/cryptball/sim/rules";
import { unprojectCourt } from "../../apps/cryptball/src/projection";
import { projectSnowballCourt, SNOWBALL_CAMERAS, snowballBases } from "../../apps/cryptball/src/snowball-camera";
import { digest, isLive, projectionSamples, replay, trialSession, type Sport, type Tape, type Trial } from "./session";

export const yardTrials = ["royale", "teams-2", "teams-3", "teams-4", "snowball-crossing", "snowball-teams-crossing"] as const;
export type YardTrial = (typeof yardTrials)[number];

const fixtureDirectory = new URL("../../apps/cryptball/tests/fixtures/", import.meta.url);
type HistoricalCheckpoint = Omit<Checkpoint, "version"> & { version: 28 };
type Golden = {
  trial: Trial;
  tape: Tape;
  initial: HistoricalCheckpoint;
  resume: HistoricalCheckpoint;
  finalCheckpoint: HistoricalCheckpoint;
  final: string;
  ticks: number;
  events: string;
  resumeEvents: string;
  eventTypes: string[];
  checkpoints: { tick: number; sha256: string }[];
  crossings: { seat: string; id: string; tick: number; phase: string }[];
  projected: ReturnType<typeof projectionSamples>[];
};

export function readYardTrial(name: YardTrial) {
  const bytes = readFileSync(new URL(`snowball-trial-${name}.json.gz`, fixtureDirectory));
  const golden: Golden = JSON.parse(gunzipSync(bytes).toString("utf8"));
  return { golden, sourceSha256: createHash("sha256").update(bytes).digest("hex") };
}

const yardIdentity = {
  schemaVersion: 1,
  catalogueVersion: 1,
  id: "yard",
  revision: 1,
  digest: "809a313e87047817fff612429145ec7355ff6672f1b8bb626a6a0cbf77a07868",
};

// The historical digests require v28 serialization, including property order.
// Validate both schema changes before changing $.version or dropping $.state.snowballMap.
function toHistoricalCheckpoint(checkpoint: Checkpoint, label: string): HistoricalCheckpoint {
  strictEqual(checkpoint.version, 29, `${label} $.version`);
  const { snowballMap, ...state } = checkpoint.state;
  deepStrictEqual(snowballMap, yardIdentity, `${label} $.state.snowballMap`);
  return { ...checkpoint, version: 28, state };
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function propertyPath(path: string, key: string) {
  return /^[a-zA-Z_$][\w$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
}

function sortKeys(value: Json): Json {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortKeys(value[key])]));
}

function canonicalJson(value: unknown): Json {
  const serialized = JSON.stringify(value, (key, entry: unknown) => {
    if (typeof entry === "number" && !Number.isFinite(entry)) throw Error(`Non-finite replay value at ${key}`);
    return entry;
  });
  return sortKeys(JSON.parse(serialized));
}

function semanticEvents(events: GameEvent[]): Json[] {
  return events.map(event => canonicalJson(event));
}

function isRecord(value: Json | undefined): value is Record<string, Json> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertJson(actual: Json | undefined, expected: Json | undefined, path: string, label: string) {
  if (actual === expected) return;
  if (Array.isArray(actual) && Array.isArray(expected)) {
    for (let index = 0; index < Math.max(actual.length, expected.length); index++) {
      assertJson(actual[index], expected[index], `${path}[${index}]`, label);
    }
    return;
  }
  if (isRecord(actual) && isRecord(expected)) {
    for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
      assertJson(Object.hasOwn(actual, key) ? actual[key] : undefined,
        Object.hasOwn(expected, key) ? expected[key] : undefined, propertyPath(path, key), label);
    }
    return;
  }
  deepStrictEqual(actual, expected, `${label} ${path}`);
}

function historicalSemanticCheckpoint({ version, ...checkpoint }: Checkpoint | HistoricalCheckpoint, label: string) {
  strictEqual(version, 28, `${label} historical $.version`);
  return canonicalJson(checkpoint);
}

export function assertSemanticCheckpoint(actual: HistoricalCheckpoint, expected: Json, label: string) {
  assertJson(historicalSemanticCheckpoint(actual, label), expected, "$", label);
}

export function assertVersion29SemanticCheckpoint(actual: Checkpoint, expected: Json, label: string) {
  assertSemanticCheckpoint(toHistoricalCheckpoint(actual, label), expected, label);
}

export function assertSemanticEvents(actual: GameEvent[], expected: readonly Json[], label: string) {
  const events = semanticEvents(actual);
  for (let index = 0; index < Math.min(events.length, expected.length); index++) {
    assertJson(events[index], expected[index], "$", `${label} event #${index} at tick ${actual[index].tick}`);
  }
  strictEqual(events.length, expected.length, `${label} event count`);
}

const roundProjection = (value: number) => Number(value.toFixed(8));

function threeProjections(state: Observation, sport: Sport) {
  return SNOWBALL_CAMERAS.map(preset => {
    const basis = snowballBases[preset];
    const players = state.players.map(player => {
      const x = player.x / FIXED, y = player.y / FIXED;
      const screen = projectSnowballCourt(basis, x, y, sport);
      const art = basis.ground(screen.x, screen.y);
      const world = unprojectCourt(art.x, art.y, sport);
      return {
        seat: player.id,
        screen: { x: roundProjection(screen.x), y: roundProjection(screen.y) },
        error: roundProjection(Math.hypot(world.x - x, world.y - y)),
      };
    });
    return { preset, players };
  });
}

type ProjectionSample = { tick: number; presets: ReturnType<typeof threeProjections> };
type Replay<C = Checkpoint> = {
  checkpoints: { tick: number; state: C }[];
  events: GameEvent[];
  resumedEvents: GameEvent[];
  resumeEventOffset: number;
  resumedFinal: C;
  final: C;
  crossings: Golden["crossings"];
  classic: Golden["projected"];
  three: ProjectionSample[];
};

export function replayYardTrial(golden: Golden): Replay {
  const { trial, tape } = golden;
  const initial = trialSession(trial).session;
  const resumeTick = golden.resume.state.tick;
  const wanted = new Set([...golden.checkpoints.map(row => row.tick), resumeTick]);
  const checkpoints: Replay["checkpoints"] = [{ tick: initial.getTick(), state: initial.capture() }];
  const classic = [projectionSamples(initial.observe(), trial.sport)];
  const three = [{ tick: initial.getTick(), presets: threeProjections(initial.observe(), trial.sport) }];
  const events: GameEvent[] = [], resumedEvents: GameEvent[] = [];
  const crossings: Golden["crossings"] = [];
  const crossingBySeat = new Map<string, string>();
  let activeTicks = 0;
  let resume: Checkpoint | undefined;
  let resumeEventOffset = 0;

  const session = replay(trial, tape, (current, tickEvents) => {
    const tick = current.getTick();
    const state = current.observe();
    const live = isLive(state);
    const sampleProjection = live && [60, 120, 180].includes(activeTicks);
    if (sampleProjection) classic.push(projectionSamples(state, trial.sport));
    if (sampleProjection || wanted.has(tick)) three.push({ tick, presets: threeProjections(state, trial.sport) });
    if (live) activeTicks++;
    for (const player of state.players) {
      const last = crossingBySeat.get(player.id);
      if (player.traverse && !last) {
        crossingBySeat.set(player.id, player.traverse.id);
        crossings.push({ seat: player.id, id: player.traverse.id, tick, phase: "enter" });
      }
      if (!player.traverse && last) {
        crossingBySeat.delete(player.id);
        crossings.push({ seat: player.id, id: last, tick, phase: "exit" });
      }
    }
    events.push(...tickEvents);
    if (wanted.has(tick)) {
      const checkpoint = current.capture();
      checkpoints.push({ tick, state: checkpoint });
      if (tick === resumeTick) {
        resume = checkpoint;
        resumeEventOffset = events.length;
      }
    }
  });
  if (!resume) throw Error(`Tape never reached restore tick ${resumeTick}`);
  const resumed = replay(trial, tape, (_current, tickEvents) => resumedEvents.push(...tickEvents), resume);
  return { checkpoints, events, resumedEvents, resumeEventOffset, resumedFinal: resumed.capture(),
    final: session.capture(), crossings, classic, three };
}

export function assertFullReplay(golden: Golden, actual: Replay<Checkpoint | HistoricalCheckpoint>, name: string) {
  const checked = new Map(actual.checkpoints.map(row => [row.tick, row.state]));
  for (const { tick, sha256 } of golden.checkpoints) {
    const checkpoint = checked.get(tick);
    if (!checkpoint) throw Error(`${name} missing full checkpoint at tick ${tick}`);
    strictEqual(digest(checkpoint), sha256, `${name} full checkpoint digest at tick ${tick}`);
  }
  strictEqual(digest(checked.get(golden.initial.state.tick)), digest(golden.initial), `${name} full initial checkpoint`);
  strictEqual(digest(checked.get(golden.resume.state.tick)), digest(golden.resume), `${name} full restore checkpoint`);
  strictEqual(digest(actual.final), golden.final, `${name} full final checkpoint digest`);
  strictEqual(digest(actual.final), digest(golden.finalCheckpoint), `${name} full final checkpoint`);
  strictEqual(digest(actual.resumedFinal), golden.final, `${name} full restored final checkpoint digest`);
  strictEqual(digest(actual.events), golden.events, `${name} full event digest`);
  strictEqual(digest(actual.resumedEvents), golden.resumeEvents, `${name} full restored event digest`);
}

type Version29Digests = {
  checkpoints: { tick: number; digest: string }[];
  final: string;
  resumedFinal: string;
  events: string;
  resumeEvents: string;
};

export function readYardV29Digests(): Record<YardTrial, Version29Digests> {
  return JSON.parse(readFileSync(new URL("snowball-trial-yard-v29-digests.json", fixtureDirectory), "utf8"));
}

export function assertVersion29Replay(golden: Golden, actual: Replay, expected: Version29Digests, name: string) {
  assertFullReplay(golden, {
    ...actual,
    checkpoints: actual.checkpoints.map(({ tick, state }) => ({
      tick,
      state: toHistoricalCheckpoint(state, `${name} checkpoint tick ${tick}`),
    })),
    final: toHistoricalCheckpoint(actual.final, `${name} final checkpoint`),
    resumedFinal: toHistoricalCheckpoint(actual.resumedFinal, `${name} restored final checkpoint`),
  }, name);

  deepStrictEqual(actual.checkpoints.map(row => row.tick), expected.checkpoints.map(row => row.tick), `${name} v29 checkpoint ticks`);
  for (const [index, { tick, state }] of actual.checkpoints.entries()) {
    strictEqual(digest(state), expected.checkpoints[index].digest, `${name} v29 full checkpoint digest at tick ${tick}`);
  }
  strictEqual(digest(actual.final), expected.final, `${name} v29 full final checkpoint digest`);
  strictEqual(digest(actual.resumedFinal), expected.resumedFinal, `${name} v29 full restored final checkpoint digest`);
  strictEqual(digest(actual.events), expected.events, `${name} v29 full event digest`);
  strictEqual(digest(actual.resumedEvents), expected.resumeEvents, `${name} v29 full restored event digest`);
}

export function historicalSemanticReplay(actual: Replay<Checkpoint | HistoricalCheckpoint>, sourceSha256: string) {
  return {
    sourceSha256,
    checkpoints: actual.checkpoints.map(({ tick, state }) => ({
      tick, state: historicalSemanticCheckpoint(state, `Historical supplement checkpoint tick ${tick}`),
    })),
    events: semanticEvents(actual.events),
    resumeEventOffset: actual.resumeEventOffset,
    three: actual.three,
  };
}

type Supplemental = Record<YardTrial, ReturnType<typeof historicalSemanticReplay>>;

export function readSupplemental(): Supplemental {
  return JSON.parse(gunzipSync(readFileSync(new URL("snowball-trial-parity.json.gz", fixtureDirectory))).toString("utf8"));
}
