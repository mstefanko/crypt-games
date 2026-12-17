import { createHash } from "node:crypto";
import { createCryptballSession } from "../../apps/cryptball/sim/session";
import type { Checkpoint, CommandFrame, CryptballSession, Observation, Player, GameEvent } from "../../apps/cryptball/sim/contract";
import { aimHeading, FIXED, RULES } from "../../apps/cryptball/sim/rules";
import { snowballChargeFromSpeed } from "../../apps/cryptball/sim/modes/snowball/flight";
import { SNOWBALL_CHARGE_TICKS, snowballSpawnMarks } from "../../apps/cryptball/sim/modes/snowball/spec";
import { quantizeCommand } from "../../apps/cryptball/protocol";
import { projectCourt, unprojectCourt } from "../../apps/cryptball/src/projection";

export type Sport = "snowball" | "snowball-teams";
export type Frame = Record<string, CommandFrame>;
export type Trial = {
  sport: Sport;
  seed: number;
  rotation: number;
  roster?: string[];
  policy: "stock" | "mixed" | "script";
  swap?: boolean;
  inputSeed?: number;
  tickLimit?: number;
};

// This label predates the reviewed measurement schema. Keep it for original captures.
export const POLICY_VERSION = "yard-command-v2";
export const REVIEWED_POLICY_VERSION = "yard-command-v2-latched";
export const HZ = RULES.hz;

export const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export const isLive = (state: Observation) => state.phase === "play" &&
  (!state.dodge || state.dodge.subphase === "live" || state.dodge.subphase === "sudden-death");

export function health(state: Observation, id: string) {
  return state.snowball?.athletes[id]?.health ?? state.dodge!.athletes[id].lives;
}

export const isEnemy = (state: Observation, p: Player, q: Player) =>
  p.id !== q.id && (!state.dodge || p.team !== q.team);

export function loadedIds(state: Observation) {
  return new Set(state.snowball
    ? state.players.filter(p => ["ready", "charge", "throw"].includes(state.snowball!.athletes[p.id].phase)).map(p => p.id)
    : state.dodge!.balls.flatMap(b => b.mode.holderId && !b.retired ? [b.mode.holderId] : []));
}

export function trialSession(trial: Trial) {
  const session = createCryptballSession({
    sportId: trial.sport, seed: trial.seed, snowballActiveIds: trial.roster,
  });
  const state = session.observe();
  const marks = snowballSpawnMarks(state.players.length);
  const markIndex = (p: Player) => marks.findIndex(mark => p.x === mark.x * FIXED && p.y === mark.y * FIXED);
  const sides = state.dodge ? [0, 1].map(side => state.players.filter(p => p.team === side))
    : [[...state.players].sort((a, b) => markIndex(a) - markIndex(b))];
  const participants = sides.flatMap((players, side) => {
    const offset = ((trial.rotation % players.length) + players.length) % players.length;
    const rotated = [...players.slice(offset), ...players.slice(0, offset)];
    const seats = trial.policy === "stock" ? [] : trial.policy === "mixed" ? rotated.slice(0, 1) : rotated;
    return seats.map((p, rank) => ({
      id: `role-${trial.swap && state.dodge ? 1 - side : side}-${rank}`, playerId: p.id, team: p.team,
    }));
  });
  session.setParticipants(participants);
  return { session, participants };
}

export type ShotSelection = "short" | "long-in-band" | "long-nearest-fallback";
type ChargeIntent = { targetId: string; selection: ShotSelection; selectedUnits: number; heading: number };
export type ScriptPolicy = typeof scriptFrame & { intentFor?: (role: string) => ChargeIntent | undefined };

// The original stateless policy remains available for the six v1 goldens.
export function scriptFrame(state: Observation, participants: ReturnType<typeof trialSession>["participants"],
  seed: number, liveTick: number): Frame {
  return scriptedFrame(state, participants, seed, liveTick);
}

export function createScriptPolicy(): ScriptPolicy {
  const intents = new Map<string, ChargeIntent>();
  const policy: ScriptPolicy = (state, participants, seed, liveTick) => scriptedFrame(state, participants, seed, liveTick, intents);
  policy.intentFor = role => intents.get(role);
  return policy;
}

function scriptedFrame(state: Observation, participants: ReturnType<typeof trialSession>["participants"],
  seed: number, liveTick: number, intents?: Map<string, ChargeIntent>): Frame {
  if (!isLive(state)) return {};
  const live = state.players.filter(p => health(state, p.id));
  const loaded = loadedIds(state);
  const frame: Frame = {};
  for (const participant of participants) {
    const p = live.find(player => player.id === participant.playerId);
    if (!p?.charging) intents?.delete(participant.id);
    if (!p) continue;
    // Role IDs travel with a policy when Teams swaps ends.
    const roleNumber = Number(participant.id.split("-")[1]) * 11 + Number(participant.id.split("-")[2]);
    const offset = ((seed >>> 0) + roleNumber * 19) % 41;
    const cycle = Math.floor((liveTick + offset) / 78);
    const t = (liveTick + offset) % 78;
    const enemies = live.filter(q => isEnemy(state, p, q))
      .map(q => ({ q, range: Math.hypot(q.x - p.x, q.y - p.y) / FIXED }))
      .sort((a, b) => a.range - b.range);
    const long = (cycle + roleNumber + seed) % 3 === 0;
    const intent = intents?.get(participant.id);
    if (p.charging && intent) {
      const target = enemies.find(({ q }) => q.id === intent.targetId);
      if (target) intent.heading = aimHeading(target.q.x - p.x, target.q.y - p.y);
      frame[participant.id] = p.chargeTicks >= (intent.selection !== "short" ? SNOWBALL_CHARGE_TICKS - 1 : 0)
        ? { aim: intent.heading, strikeReleased: true } : { aim: intent.heading, strikeHeld: true };
      continue;
    }
    const inBand = long ? enemies.find(enemy => enemy.range > 225 && enemy.range < 465) : undefined;
    const target = inBand ?? enemies[0];
    if (!target) continue;
    const { q, range } = target;
    const aim = aimHeading(q.x - p.x, q.y - p.y);
    const direction = ((seed >>> (roleNumber % 16)) + cycle + roleNumber) % 2 ? 1 : -1;
    const dx = (q.x - p.x) / Math.max(1, range * FIXED);
    const dy = (q.y - p.y) / Math.max(1, range * FIXED);
    const move = range > 85 ? 0.8 : -0.45;
    if (p.charging) {
      frame[participant.id] = p.chargeTicks >= (long ? SNOWBALL_CHARGE_TICKS - 1 : 0)
        ? { aim, strikeReleased: true } : { aim, strikeHeld: true };
    } else if (loaded.has(p.id) && state.snowball?.athletes[p.id].phase !== "throw" &&
      !state.dodge?.athletes[p.id].pendingThrow &&
      range < (long ? 475 : 215) && (t >= 12 || long)) {
      const selection = long ? inBand ? "long-in-band" : "long-nearest-fallback" : "short";
      intents?.set(participant.id, { targetId: q.id, selection, selectedUnits: range, heading: aim });
      frame[participant.id] = { aim, strikePressed: true, strikeHeld: true };
    } else if (!loaded.has(p.id) && (t >= 24 || state.snowball?.athletes[p.id].phase === "gather" ||
      state.dodge?.athletes[p.id].packUntil)) {
      frame[participant.id] = { aim, pack: true };
    } else {
      frame[participant.id] = quantizeCommand({
        aim, moveX: move * dx - direction * dy * 0.55, moveY: move * dy + direction * dx * 0.55,
        sprintHeld: true, ...(t === 6 && (cycle + roleNumber) % 3 === 0 && { slide: true }),
      });
    }
  }
  return frame;
}

export function throwCharge(event: GameEvent) {
  if (event.type === "dodge-throw") return Number(event.charge);
  if (event.type === "snowball-throw") return snowballChargeFromSpeed(Number(event.vx), Number(event.vy), HZ);
  return undefined;
}

export function projectionSamples(state: Observation, sport: Sport) {
  return state.players.map(p => {
    const x = p.x / FIXED, y = p.y / FIXED;
    const screen = projectCourt(x, y, sport);
    const world = unprojectCourt(screen.x, screen.y, sport);
    return { seat: p.id, screen, error: Math.hypot(world.x - x, world.y - y) };
  });
}

type TapeEntry = [steps: number, frame: Frame];
export type Tape = TapeEntry[];

export function recordFrame(tape: Tape, frame: Frame) {
  const previous = tape.at(-1);
  if (previous && JSON.stringify(previous[1]) === JSON.stringify(frame)) previous[0]++;
  else tape.push([1, frame]);
}

export function tracePoint(state: Observation) {
  return state.players.map(p => [p.id, p.x, p.y, p.vx, p.vy, p.heading, p.traverse?.id]);
}

export function replay(trial: Trial, tape: Tape,
  afterTick: (session: CryptballSession, events: GameEvent[]) => void, saved?: Checkpoint) {
  const { session } = trialSession(trial);
  if (saved) session.restore(saved);
  let start = saved?.state.tick ?? 0;
  for (const [steps, frame] of tape) {
    const skipped = Math.min(start, steps);
    start -= skipped;
    for (let tick = skipped; tick < steps; tick++) {
      session.stepParticipants(frame);
      afterTick(session, session.drainEvents());
    }
  }
  return session;
}
