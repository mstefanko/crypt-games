import { measure } from "./measure";
import { createScriptPolicy, digest, type ScriptPolicy } from "./session";

type Result = ReturnType<typeof measure>;
type Summary = Omit<Result, "raw">;

export function verifyMeasurement(id: string, summary: Summary, saved: Result["raw"],
  samplePressure: boolean, legacyV2 = false) {
  const check = (label: string, actual: unknown, expected: unknown) => {
    if (digest(actual) !== digest(expected)) throw Error(`Replay ${label} mismatch in ${id}`);
  };
  const script = createScriptPolicy();
  let entry = 0;
  let steps = 0;
  const fromTape: ScriptPolicy = (state, participants, seed, liveTick) => {
    const next = saved.tape[entry];
    if (!next) throw Error(`Command tape ended before the simulation in ${id}`);
    const [duration, frame] = next;
    if (!Number.isSafeInteger(duration) || duration <= 0) throw Error(`Invalid run length in ${id}`);
    check(`policy frame at tick ${state.tick + 1}`, script(state, participants, seed, liveTick), frame);
    if (++steps === duration) {
      entry++;
      steps = 0;
    }
    return frame;
  };
  fromTape.intentFor = script.intentFor;
  const actual = measure(summary.trial, samplePressure, fromTape, undefined, legacyV2);
  if (entry !== saved.tape.length || steps !== 0) throw Error(`Unconsumed command tape in ${id}`);
  if (!legacyV2) check("sampling configuration", samplePressure, summary.samplePressure);
  check("policy version", actual.policyVersion, summary.policyVersion);
  check("input hash", digest(saved.tape), summary.inputs);
  check("initial checkpoint", actual.raw.initial, saved.initial);
  check("final checkpoint", actual.raw.final, saved.final);
  check("resume checkpoint", actual.raw.resume ?? null, saved.resume ?? null);
  check("resume event offset", actual.raw.resumeEventOffset ?? null, saved.resumeEventOffset ?? null);
  check("events", actual.raw.events, saved.events);
  check("kinematics", actual.raw.poses, saved.poses);
  check("threat samples", actual.raw.samples, saved.samples);
  for (const key of ["events", "checkpoints", "sha256", "ticks", "activeTicks", "exposure",
    "opening", "escapes", "participants", "start", "initialPosition", "motion", "openingMotion",
    "winner", "finish", "clockExpiry", "truncated", "maxShots", "seats", "firstDamage", "encounterGaps",
    "crossings", "projected"] as const) {
    // Some scalar properties are omitted from JSON when undefined.
    check(key, actual[key] ?? null, summary[key] ?? null);
  }
  const packs = legacyV2 ? actual.packs.map(({ cause: _cause, ...row }) => row) : actual.packs;
  const shots = legacyV2 ? actual.chargeShots.map(({ tick, charge, nearestHostileUnits }) =>
    ({ tick, charge, nearestHostileUnits })) : actual.chargeShots;
  check("packs", packs, summary.packs);
  check("charge shots", shots, summary.chargeShots);
  if (!legacyV2) check("weighted pressure", actual.weightedPressure, summary.weightedPressure);
  if (samplePressure && actual.weightedPressure.measured !== actual.exposure.vulnerablePlayerTicks)
    throw Error(`Replay pressure coverage mismatch in ${id}`);
  return {
    id, ticks: actual.ticks, sha256: actual.sha256, events: actual.events,
    live: actual.exposure.livePlayerTicks, vulnerable: actual.exposure.vulnerablePlayerTicks,
    ...actual.weightedPressure, sport: actual.trial.sport, initialPosition: actual.initialPosition,
    openingKinematics: digest(actual.raw.poses.slice(0, 181).map(frame => frame.map(player => player.slice(0, 5)))),
  };
}
