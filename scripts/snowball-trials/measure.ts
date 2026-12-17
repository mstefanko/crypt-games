import type { Checkpoint, CommandFrame, GameEvent, Observation, Player } from "../../apps/cryptball/sim/contract";
import { SNOW_TEAM_BALL_LIMIT } from "../../apps/cryptball/sim/modes/crypt-dodge/spec";
import { SNOW_BLOCKERS, SNOWBALL_DEAD_ZONE } from "../../apps/cryptball/sim/modes/snowball/spec";
import { FIXED } from "../../apps/cryptball/sim/rules";
import { createScriptPolicy, digest, health, HZ, isEnemy, isLive, POLICY_VERSION, REVIEWED_POLICY_VERSION, projectionSamples, recordFrame, scriptFrame,
  throwCharge, tracePoint, trialSession, type ScriptPolicy, type ShotSelection, type Tape, type Trial } from "./session";
import { sees, threatRows } from "./threats";

type ThreatRow = ReturnType<typeof threatRows>[number];
type PackCause = "eliminated" | "hit" | "cancel-command" | "traverse" | "dodge" | "duck" |
  "movement" | "stagger" | "capacity" | "round-ended" | "regulation-transition" | "tick-limit" | "unresolved";
type Pack = { seat: string; start: number; end?: number; age?: number;
  result?: "completed" | "interrupted" | "censored"; cause?: PackCause };
type Release = {
  tick: number;
  positionBasis: "before-teams-input" | "after-royale-movement";
  selection: ShotSelection | null;
  selectedUnits: number | null;
  intendedTargetId: string | null;
  intendedTargetUnits: number | null;
  nearestHostileUnits: number | null;
};
type Escape = { seat: string; start: number; consecutive: number; finish?: number; failure?: string;
  followup?: number; packed?: boolean; renewed?: boolean; followupCensored?: boolean; followupEliminated?: boolean };

const launch = (e: GameEvent) => e.type === "snowball-throw" || e.type === "dodge-throw";
const damage = (e: GameEvent) => e.type === "snowball-hit" || e.type === "dodge-ding";
const elimination = (e: GameEvent) => e.type === "snowball-eliminated" || e.type === "dodge-out";

export function distribution(samples: number[]) {
  if (!samples.length) return { count: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (p: number) => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
  return { count: sorted.length, min: sorted[0], p50: percentile(0.5), p95: percentile(0.95),
    p99: percentile(0.99), max: sorted.at(-1) };
}

export function measure(trial: Trial, samplePressure = true, policy: ScriptPolicy = createScriptPolicy(),
  resumeCaptureAfterTick = trial.tickLimit ? trial.tickLimit / 3 : Infinity, legacyV2 = false) {
  const { session, participants } = trialSession(trial);
  let state = session.observe();
  let activeTicks = 0;
  const tape: Tape = [];
  const samples: ThreatRow[] = [], tickMs: number[] = [];
  const events: GameEvent[] = [];
  const poses: ReturnType<typeof tracePoint>[] = [];
  const projected = [projectionSamples(state, trial.sport)];
  const crossings: { seat: string; id: string; tick: number; phase: "enter" | "exit" }[] = [];
  const checkpoints = [{ tick: state.tick, sha256: digest(session.capture()) }];
  const initial = session.capture();
  let resume: Checkpoint | undefined;
  let resumeEventOffset: number | undefined;
  const start = state.players.map(({ id, team, x, y, heading }) => ({ id, team, x, y, heading }));
  const packs: Pack[] = [], openPacks = new Map<string, Pack>();
  const escapes: Escape[] = [];
  const openEscapes = new Map<string, Escape>();
  const recentEscapes = new Map<string, Escape>();
  const previouslyPressured = new Set<string>();
  const exposure = {
    livePlayerTicks: 0, vulnerablePlayerTicks: 0, liveSamples: 0, vulnerableSamples: 0,
    loaded3Samples: 0, allReady3Samples: 0,
  };
  const perSeat = new Map(start.map(p => [p.id, {
    ...p, liveTicks: 0, vulnerableTicks: 0, loaded3Samples: 0, allReady3Samples: 0, vulnerableSamples: 0,
    firstDamage: null as number | null, outAt: null as number | null,
    firstNearCover: null as number | null,
  }]));
  let clockExpiry = false;
  let maxShots = 0;
  const chargeShots: { tick: number; charge: number; nearestHostileUnits: number | null;
    actorId: string; controller: "script" | "bot"; scriptRole: string | null; release: Release | null }[] = [];
  const committedReleases = new Map<string, Release>();
  const roles = new Map(participants.map(p => [p.playerId, p.id]));
  let lastSample = new Map<string, ThreatRow>();
  const weightedPressure = { measured: 0, loaded3: 0, allReady3: 0 };
  while (state.phase !== "results" && state.dodge?.subphase !== "round-end" &&
    state.tick < (trial.tickLimit ?? 8000)) {
    const live = isLive(state);
    if (live) {
      if (activeTicks <= 180 || activeTicks % 60 === 0) poses.push(tracePoint(state));
      if (activeTicks > 0 && activeTicks % 60 === 0 && activeTicks <= 180) projected.push(projectionSamples(state, trial.sport));
      const rows = samplePressure && activeTicks % 6 === 0 ? threatRows(state, activeTicks) : [];
      if (samplePressure && activeTicks % 6 === 0) {
        samples.push(...rows);
        lastSample = new Map(rows.map(row => [row.target, row]));
      }
      for (const p of state.players) {
        if (!health(state, p.id)) continue;
        const seat = perSeat.get(p.id)!;
        seat.liveTicks++;
        if (seat.firstNearCover === null && SNOW_BLOCKERS.some(({ rect }) =>
          Math.hypot(Math.max(0, rect.x - p.x, p.x - rect.x - rect.width),
            Math.max(0, rect.y - p.y, p.y - rect.y - rect.height)) <= 22 * FIXED))
          seat.firstNearCover = activeTicks;
        exposure.livePlayerTicks++;
        if (state.snowball ? state.tick >= state.snowball.athletes[p.id].invulnerableUntil : !p.immunityTicks) {
          seat.vulnerableTicks++;
          exposure.vulnerablePlayerTicks++;
          const row = lastSample.get(p.id);
          if (row && activeTicks - row.activeTick < 6) {
            weightedPressure.measured++;
            weightedPressure.loaded3 += Number(row.loaded >= 3);
            weightedPressure.allReady3 += Number(row.allReady >= 3);
          }
        }
      }
      for (const [id, episode] of recentEscapes) if (activeTicks >= episode.followup!) recentEscapes.delete(id);
      for (const row of rows) {
        exposure.liveSamples++;
        if (row.vulnerable) {
          const seat = perSeat.get(row.target)!;
          seat.vulnerableSamples++;
          seat.loaded3Samples += Number(row.loaded >= 3);
          seat.allReady3Samples += Number(row.allReady >= 3);
          exposure.vulnerableSamples++;
          exposure.loaded3Samples += Number(row.loaded >= 3);
          exposure.allReady3Samples += Number(row.allReady >= 3);
        }
        if (row.loaded >= 2 && (legacyV2 || row.vulnerable)) {
          const prior = recentEscapes.get(row.target);
          if (prior && prior.finish! < activeTicks) prior.renewed = true;
          if (!previouslyPressured.has(row.target) && !openEscapes.has(row.target) && !prior) {
            const escape = { seat: row.target, start: activeTicks, consecutive: 0 };
            escapes.push(escape);
            openEscapes.set(row.target, escape);
          }
          previouslyPressured.add(row.target);
        } else previouslyPressured.delete(row.target);
      }
      for (const [id, episode] of openEscapes) {
        const target = state.players.find(p => p.id === id)!;
        if (!health(state, id) || activeTicks - episode.start >= 2 * HZ) {
          episode.failure = health(state, id) ? "window-expired" : "eliminated";
          openEscapes.delete(id);
          continue;
        }
        const hidden = !state.players.some(p => health(state, p.id) && isEnemy(state, p, target) && sees(p, target));
        episode.consecutive = hidden ? episode.consecutive + 1 : 0;
        if (episode.consecutive === 30) {
          episode.finish = activeTicks;
          episode.followup = activeTicks + 5 * HZ;
          recentEscapes.set(id, episode);
          openEscapes.delete(id);
        }
      }
    }

    const frame = policy(state, participants, trial.inputSeed ?? trial.seed, activeTicks);
    recordFrame(tape, frame);
    const started = performance.now();
    session.stepParticipants(frame);
    const elapsed = performance.now() - started;
    if (live) tickMs.push(elapsed);
    const tickEvents = session.drainEvents();
    events.push(...tickEvents);
    const previous = state;
    state = session.observe();
    if (live) activeTicks++;
    for (const [index, p] of state.players.entries()) {
      const old = previous.players[index].traverse?.id;
      if (p.traverse && !old) crossings.push({ seat: p.id, id: p.traverse.id, tick: state.tick, phase: "enter" });
      if (!p.traverse && old) crossings.push({ seat: p.id, id: old, tick: state.tick, phase: "exit" });
    }

    if (previous.remainingTicks === 1 &&
      (previous.dodge?.subphase === "live" || (live && !!previous.snowball)) &&
      (state.remainingTicks === 0 || state.dodge?.subphase === "sudden-death")) clockExpiry = true;
    const shots = state.snowball?.shots.length ?? state.dodge!.balls.filter(b => b.mode.state === "hostile-flight").length;
    maxShots = Math.max(maxShots, shots);
    if (!resume && state.tick >= resumeCaptureAfterTick &&
      (shots > 0 || state.players.some(p => p.traverse))) {
      resume = session.capture();
      resumeEventOffset = events.length;
    }
    // Teams commits aim in input before movement. Royale commits after movement,
    // signalled by windup. Both launch later, after their tell.
    const windups = new Set(tickEvents.filter(e => e.type === "snowball-windup").map(e => e.playerId));
    for (const actor of state.players) {
      const pending = state.dodge?.athletes[actor.id].pendingThrow;
      const newTell = pending && pending.releaseTick !== previous.dodge?.athletes[actor.id].pendingThrow?.releaseTick;
      if (!newTell && !windups.has(actor.id)) continue;
      const role = roles.get(actor.id);
      const intent = role ? policy.intentFor?.(role) : undefined;
      const snapshot = newTell ? previous : state;
      const shooter = snapshot.players.find(p => p.id === actor.id)!;
      const target = intent && snapshot.players.find(p => p.id === intent.targetId);
      committedReleases.set(actor.id, {
        tick: state.tick, positionBasis: newTell ? "before-teams-input" : "after-royale-movement",
        selection: intent?.selection ?? null, selectedUnits: intent?.selectedUnits ?? null,
        intendedTargetId: intent?.targetId ?? null,
        intendedTargetUnits: target && health(snapshot, target.id) ? distance(shooter, target) : null,
        nearestHostileUnits: nearestHostile(snapshot, shooter),
      });
    }
    for (const event of tickEvents) {
      if (event.playerId) {
        const seat = perSeat.get(event.playerId)!;
        if (damage(event)) seat.firstDamage ??= activeTicks;
        if (elimination(event)) {
          seat.outAt ??= activeTicks;
          if (openPacks.has(event.playerId)) closePack(openPacks, event.playerId, event.tick, "interrupted", "eliminated");
          const episode = openEscapes.get(event.playerId);
          if (episode) {
            episode.failure = "eliminated";
            openEscapes.delete(event.playerId);
          }
          const following = recentEscapes.get(event.playerId);
          if (following && activeTicks < following.followup!) {
            following.followupCensored = true;
            following.followupEliminated = true;
            recentEscapes.delete(event.playerId);
          }
        }
        if (event.type === "snowball-gather") {
          const pack = { seat: event.playerId, start: event.tick };
          packs.push(pack);
          openPacks.set(event.playerId, pack);
        }
        if (event.type === "snowball-ready" && openPacks.has(event.playerId)) {
          closePack(openPacks, event.playerId, event.tick, "completed");
          const escape = recentEscapes.get(event.playerId);
          if (escape) escape.packed = true;
        }
      }
      const charge = throwCharge(event);
      if (charge !== undefined && launch(event) && event.playerId) {
        const shooter = state.players.find(p => p.id === event.playerId)!;
        const role = roles.get(shooter.id);
        chargeShots.push({
          tick: event.tick, charge, nearestHostileUnits: nearestHostile(state, shooter),
          actorId: shooter.id, controller: role ? "script" : "bot", scriptRole: role ?? null,
          release: committedReleases.get(shooter.id) ?? null,
        });
        committedReleases.delete(shooter.id);
      }
    }
    for (const id of openPacks.keys()) {
      const packing = state.snowball ? state.snowball.athletes[id].phase === "gather" : state.dodge!.athletes[id].packUntil;
      if (!packing) {
        const role = roles.get(id);
        const cause = packEndCause(previous, state, id, role ? frame[role] : undefined, tickEvents);
        const censored = legacyV2 ? !isLive(state) : cause === "round-ended" || cause === "regulation-transition";
        closePack(openPacks, id, state.tick, censored ? "censored" : "interrupted", cause);
      }
    }
    for (const id of committedReleases.keys()) {
      if (state.snowball?.athletes[id].phase !== "throw" && !state.dodge?.athletes[id].pendingThrow)
        committedReleases.delete(id);
    }
    if (state.tick % 600 === 0) checkpoints.push({ tick: state.tick, sha256: digest(session.capture()) });
  }
  const truncated = state.phase !== "results" && state.dodge?.subphase !== "round-end";
  for (const id of openPacks.keys()) closePack(openPacks, id, state.tick, "censored", truncated ? "tick-limit" : "round-ended");
  for (const escape of openEscapes.values()) escape.failure = "censored";
  for (const escape of recentEscapes.values()) escape.followupCensored = activeTicks < escape.followup!;
  const final = session.capture();
  const sha256 = digest(final);
  if (checkpoints.at(-1)!.tick !== state.tick) checkpoints.push({ tick: state.tick, sha256 });
  const firstDamage = events.find(damage)?.tick ?? null;
  const damageTicks = [...new Set(events.filter(damage).map(e => e.tick))];
  const encounterGaps = damageTicks.slice(1).map((tick, i) => tick - damageTicks[i]);
  return {
    trial, policyVersion: policy === scriptFrame ? POLICY_VERSION : REVIEWED_POLICY_VERSION, participants, start,
    inputs: digest(tape), events: digest(events), checkpoints, motion: digest(poses),
    openingMotion: digest(poses.slice(0, 181)), initialPosition: digest(start),
    sha256, ticks: state.tick, activeTicks, firstDamage, encounterGaps,
    winner: state.snowball?.winnerId ?? state.dodge?.roundWinner ?? null,
    finish: state.snowball?.finishReason ?? state.dodge?.subphase,
    clockExpiry, truncated, maxShots, exposure, weightedPressure, samplePressure, seats: [...perSeat.values()].map(seat => ({
      ...seat, health: health(state, seat.id), placement: state.snowball?.placements.find(p => p.playerId === seat.id)?.place,
      longestBetweenHits: encounterGaps.length ? Math.max(...encounterGaps) : null,
    })),
    opening: samples.filter(row => [0, 60, 180].includes(row.activeTick)),
    packs, escapes, chargeShots, projected, crossings,
    raw: { tape, events, poses, samples, tickMs, initial, final,
      resume, resumeEventOffset },
  };
}

const distance = (a: Player, b: Player) => Math.hypot(a.x - b.x, a.y - b.y) / FIXED;
function nearestHostile(state: Observation, shooter: Player) {
  const distances = state.players.filter(p => health(state, p.id) && isEnemy(state, shooter, p))
    .map(p => distance(shooter, p));
  return distances.length ? Math.min(...distances) : null;
}

function packEndCause(before: Observation, after: Observation, id: string, command: CommandFrame | undefined,
  events: GameEvent[]): PackCause {
  const old = before.players.find(p => p.id === id)!;
  const player = after.players.find(p => p.id === id)!;
  const ownEvents = events.filter(event => event.playerId === id);
  const athlete = after.snowball?.athletes[id] ?? after.dodge!.athletes[id];
  if (command?.cancel) return "cancel-command";
  if (player.traverse && !old.traverse) return "traverse";
  if (ownEvents.some(event => event.type === "slide")) return "dodge";
  if (athlete.ducking) return "duck";
  if (Math.hypot(command?.moveX ?? 0, command?.moveY ?? 0) > SNOWBALL_DEAD_ZONE) return "movement";
  if (ownEvents.some(damage)) return "hit";
  if (!isLive(after) && (after.phase === "results" || after.dodge?.subphase === "round-end")) return "round-ended";
  if (before.dodge?.subphase === "live" && before.remainingTicks === 1) return "regulation-transition";
  if (player.staggerTicks) return "stagger";
  if (player.slideTicks || player.slideRecovery) return "dodge";
  if (player.vx || player.vy) return "movement";
  if (before.dodge?.athletes[id].packUntil === after.tick && after.dodge?.balls.length === SNOW_TEAM_BALL_LIMIT)
    return "capacity";
  return "unresolved";
}

function closePack(openPacks: Map<string, Pack>, id: string, tick: number, result: Pack["result"], cause?: PackCause) {
  const pack = openPacks.get(id)!;
  Object.assign(pack, { result, end: tick, age: tick - pack.start, ...(cause && { cause }) });
  openPacks.delete(id);
}
