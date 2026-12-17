import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { Checkpoint, GameEvent, Observation } from "../../apps/cryptball/sim/contract";
import { verifyShot, type runShot } from "./battery";
import type { measure } from "./measure";
import { verifyMeasurement } from "./verify-measurement";
import { digest, health, isLive, replay, trialSession } from "./session";

type Result = ReturnType<typeof measure>;
const [baseline, output, shotOutput] = process.argv.slice(2);
if (!baseline || !output) throw Error("Usage: verify.ts <baseline-directory> <output-file> [shot-output-file]");

const read = (file: string) => JSON.parse(readFileSync(join(baseline, file), "utf8"));
const index: { runs: string[]; paired: { id: string }[]; battery?: string[] } = read("index.json");
const { methodologyVersion = 1 } = read("manifest.json");
if (![1, 2, 3].includes(methodologyVersion)) throw Error("Unknown Yard evidence methodology");
const verified = [];
for (const id of [...index.runs, ...index.paired.map(pair => pair.id)]) {
  const summary: Omit<Result, "raw"> = read(`${id}.summary.json`);
  const saved: Result["raw"] = JSON.parse(gunzipSync(readFileSync(join(baseline, `${id}.json.gz`))).toString("utf8"));
  if (methodologyVersion >= 2) {
    verified.push(verifyMeasurement(id, summary, saved, index.runs.includes(id), methodologyVersion === 2));
    continue;
  }
  // The original v1 archives predate the current threat estimator. Preserve
  // their checkpoint, event and exposure-coverage verification.
  const events: GameEvent[] = [];
  const checks = new Map(summary.checkpoints.map(check => [check.tick, check.sha256]));
  const assertDigest = (checkpoint: Checkpoint, expected: string) => {
    if (digest(checkpoint) !== expected) throw Error(`Checkpoint mismatch in ${id} at tick ${checkpoint.state.tick}`);
  };
  assertDigest(trialSession(summary.trial).session.capture(), digest(saved.initial));
  const sampleByTick = new Map<number, Map<string, Result["raw"]["samples"][number]>>();
  for (const row of saved.samples) {
    if (!sampleByTick.has(row.tick)) sampleByTick.set(row.tick, new Map());
    sampleByTick.get(row.tick)!.set(row.target, row);
  }
  let sample: Map<string, Result["raw"]["samples"][number]> | undefined;
  let previous: Observation = saved.initial.state;
  let activeTick = 0;
  const openingKinematics: (string | number)[][][] = [];
  let live = 0, vulnerable = 0, measured = 0, loaded3 = 0, allReady3 = 0;
  const end = replay(summary.trial, saved.tape, (session, tickEvents) => {
    const check = checks.get(session.getTick());
    if (check) assertDigest(session.capture(), check);
    events.push(...tickEvents);
    // The sample observes the start of the measured tick. Hold its counts
    // for that six-tick bucket, using actual eligibility on every live tick.
    if (isLive(previous)) {
      if (activeTick <= 180) openingKinematics.push(previous.players.map(p => [p.id, p.x, p.y, p.vx, p.vy]));
      sample = sampleByTick.get(previous.tick) ?? sample;
      for (const p of previous.players) {
        if (!health(previous, p.id)) continue;
        live++;
        if (previous.snowball ? previous.tick < previous.snowball.athletes[p.id].invulnerableUntil : p.immunityTicks) continue;
        vulnerable++;
        const row = sample?.get(p.id);
        if (!row || activeTick - row.activeTick >= 6) continue;
        measured++;
        loaded3 += Number(row.loaded >= 3);
        allReady3 += Number(row.allReady >= 3);
      }
      activeTick++;
    }
    previous = session.observe();
  });
  assertDigest(end.capture(), summary.sha256);
  if (digest(saved.final) !== summary.sha256 || digest(events) !== summary.events ||
    digest(saved.events) !== summary.events || digest(saved.tape) !== summary.inputs ||
    live !== summary.exposure.livePlayerTicks || vulnerable !== summary.exposure.vulnerablePlayerTicks ||
    (saved.samples.length > 0 && measured !== vulnerable))
    throw Error(`Replay evidence mismatch in ${id}`);
  verified.push({ id, ticks: end.getTick(), sha256: summary.sha256, events: summary.events,
    live, vulnerable, measured, loaded3, allReady3, sport: summary.trial.sport,
    initialPosition: summary.initialPosition, openingKinematics: digest(openingKinematics) });
}
for (const sport of ["snowball", "snowball-teams"]) {
  const pairs = verified.filter(row => row.sport === sport && index.paired.some(pair => pair.id === row.id));
  if (pairs.length && (pairs.length !== 2 || pairs[0].initialPosition !== pairs[1].initialPosition ||
    pairs[0].openingKinematics === pairs[1].openingKinematics)) {
    throw Error(`Fixed-start input-seed pair did not change positions or velocities in ${sport}`);
  }
}
const verifiedShots = (index.battery ?? []).map(id => {
  const shot: ReturnType<typeof runShot> = {
    ...read(`${id}.summary.json`),
    raw: JSON.parse(gunzipSync(readFileSync(join(baseline, `${id}.json.gz`))).toString("utf8")),
  };
  if (!verifyShot(shot, methodologyVersion < 3)) throw Error(`Shot replay mismatch in ${id}`);
  return { id, final: shot.final, eventHash: shot.eventHash, outcome: shot.outcome };
});
if (shotOutput) writeFileSync(shotOutput, JSON.stringify(verifiedShots, null, 2) + "\n", { flag: "wx" });
writeFileSync(output, JSON.stringify(verified, null, 2) + "\n", { flag: "wx" });
const metrics = methodologyVersion >= 2
  ? ", recomputed threat samples, packs, escape episodes and charge metrics" : " and historical threat sample coverage";
console.log(`Verified ${verified.length} command tapes, checkpoints, events, exact live/vulnerable time${metrics}. Verified ${verifiedShots.length} staged shots.`);
