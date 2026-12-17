import { validateInput } from "../../apps/cryptball/protocol";
import type { CommandFrame, GameEvent, Observation } from "../../apps/cryptball/sim/contract";
import { SNOWBALL_CHARGE_TICKS } from "../../apps/cryptball/sim/modes/snowball/spec";
import { aimHeading, FIXED } from "../../apps/cryptball/sim/rules";
import { digest, isLive, loadedIds, recordFrame, replay, throwCharge, trialSession, type Frame, type Sport, type Tape, type Trial } from "./session";

const sports = ["snowball", "snowball-teams"] as const;
const postures = ["stationary", "moving", "duck"] as const;
const ranges = [225, 285, 345, 405, 465] as const;
type Posture = typeof postures[number];

function shotKey(event: GameEvent) {
  return event.type === "snowball-throw" || event.type === "snowball-splat"
    ? [event.playerId ?? event.ownerId, event.sequence].join("/")
    : [event.ballId, event.throwId].join("/");
}

export function runShot(sport: Sport, units: number, posture: Posture, charge = SNOWBALL_CHARGE_TICKS,
  lowRelease = false) {
  const trial: Trial = { sport, seed: 201, rotation: 0, policy: "script", roster: sport === "snowball"
    ? ["player-0", "player-4"] : ["player-0", "player-1", "player-4", "player-5"] };
  const { session, participants } = trialSession(trial);
  const shooter = participants.find(p => p.playerId === "player-0")!;
  const target = participants.find(p => p.playerId === "player-4")!;
  while (!isLive(session.observe())) session.stepParticipants();
  session.drainEvents();
  // One staged checkpoint per case, with the live Yard rules, valid roster,
  // and ordinary held opening balls. Keep the other Teams players out of lane.
  const initial = session.capture();
  for (const player of initial.state.players) {
    const lane = player.id === shooter.playerId || player.id === target.playerId;
    const west = player.id === shooter.playerId || player.id === "player-1";
    player.x = (west ? -1 : 1) * (lane ? units / 2 : 160) * FIXED;
    player.y = (lane ? 61 : -65) * FIXED;
  }
  session.restore(initial);
  if (!loadedIds(session.observe()).has(shooter.playerId)) throw Error("Battery shooter has no opening ball");
  const tape: Tape = [[initial.state.tick, {}]];
  const events: GameEvent[] = [];
  let release: { tick: number; units: number; heading: number; command: CommandFrame } | undefined;
  let launch: { tick: number; units: number; charge: number; key: string; z: number } | undefined;
  let launchEvent: GameEvent | undefined;
  let contact: GameEvent | undefined;
  let hit: GameEvent | undefined;
  let motionTicks = 0, duckTicks = 0;
  const pose = (state: Observation, id: string) => state.players.find(p => p.id === id)!;
  const distance = (state: Observation) => {
    const a = pose(state, shooter.playerId), b = pose(state, target.playerId);
    return Math.hypot(a.x - b.x, a.y - b.y) / FIXED;
  };
  for (let i = 0; i < 150 && !contact; i++) {
    const before = session.observe();
    const a = pose(before, shooter.playerId), b = pose(before, target.playerId);
    const heading = aimHeading(b.x - a.x, b.y - a.y);
    const frame: Frame = {};
    if (!release) {
      const command: CommandFrame = i === 0 ? charge === 0
        ? { aim: heading, strikePressed: true, strikeReleased: true, ...(lowRelease && { duckHeld: true }) }
        : { aim: heading, strikePressed: true, strikeHeld: true }
        : a.chargeTicks >= charge - 1 ? { aim: heading, strikeReleased: true } : { aim: heading, strikeHeld: true };
      if (command.strikeReleased) release = { tick: before.tick + 1, units: distance(before), heading, command };
      frame[shooter.id] = command;
    }
    if (release && posture === "duck") frame[target.id] = { duckHeld: true };
    if (release && posture === "moving" && before.tick >= release.tick) {
      // Strafe across the committed aim. Reverse every nine ticks to keep
      // moving inside the lane until the flight is resolved.
      frame[target.id] = { moveY: Math.floor((before.tick - release.tick) / 9) % 2 ? -1 : 1 };
    }
    for (const command of Object.values(frame)) {
      if (!validateInput({ epoch: 1, generation: 1, revision: 1, seq: i + 1, tick: before.tick + 1, command }, sport))
        throw Error("Battery command failed protocol object validation");
    }
    recordFrame(tape, frame);
    session.stepParticipants(frame);
    const after = session.observe();
    const next = pose(after, target.playerId);
    if (next.x !== b.x || next.y !== b.y) motionTicks++;
    if ((after.snowball?.athletes[target.playerId] ?? after.dodge!.athletes[target.playerId]).ducking) duckTicks++;
    const batch = session.drainEvents();
    events.push(...batch);
    launchEvent ??= batch.find(e => (e.type === "snowball-throw" || e.type === "dodge-throw") && e.playerId === shooter.playerId);
    if (launchEvent && !launch) {
      launch = { tick: launchEvent.tick, units: distance(after), charge: throwCharge(launchEvent)!,
        key: shotKey(launchEvent), z: Number(launchEvent.z) };
    }
    if (!launch) continue;
    contact = batch.find(e => (e.type === "snowball-splat" || e.type === "snow-splat") && shotKey(e) === launch!.key);
    // Royale damage lacks a shot serial. With a single launch, the
    // owner and the terminal splat tick uniquely identify its damage.
    hit ??= batch.find(e => e.type === "snowball-hit" ? e.ownerId === shooter.playerId && e.tick === contact?.tick :
      e.type === "dodge-ding" && shotKey(e) === launch!.key);
  }
  if (!release || !launch || !contact || launch.charge !== charge || release.units !== units ||
    (posture === "moving" && !motionTicks) || (posture === "duck" && !duckTicks))
    throw Error(`Incomplete shot case: ${sport}/${units}/${posture}/${charge} ${JSON.stringify({ release, launch, contact, motionTicks, duckTicks, events })}`);
  const final = session.capture();
  return {
    trial, posture, requestedUnits: units,
    attribution: { actorId: shooter.playerId, controller: "script" as const, scriptRole: shooter.id, intendedTargetId: target.playerId },
    release, launch, launchEvent, contact,
    outcome: hit?.playerId === target.playerId ? "target-hit" : "target-miss",
    hit, motionTicks, duckTicks, final: digest(final), eventHash: digest(events),
    raw: { initial, tape, events, final },
  };
}

export function shotBattery() {
  return sports.flatMap(sport => [
    ...ranges.flatMap(units => postures.map(posture => runShot(sport, units, posture))),
    runShot(sport, 50, "stationary", 0),
    runShot(sport, 50, "stationary", 0, true),
  ]);
}

export function verifyShot(shot: ReturnType<typeof runShot>, legacyV2 = false) {
  const regenerated = runShot(shot.trial.sport, shot.requestedUnits, shot.posture,
    shot.launch.charge, !!shot.release.command.duckHeld);
  const { attribution: recordedAttribution, ...recorded } = shot;
  const { attribution, ...expected } = regenerated;
  if (digest(recorded) !== digest(expected) ||
    (!legacyV2 && digest(recordedAttribution) !== digest(attribution))) return false;
  const events: GameEvent[] = [];
  const end = replay(shot.trial, shot.raw.tape, (_session, batch) => events.push(...batch), shot.raw.initial);
  return digest(end.capture()) === shot.final && digest(shot.raw.final) === shot.final &&
    digest(events) === shot.eventHash && digest(shot.raw.events) === shot.eventHash;
}
