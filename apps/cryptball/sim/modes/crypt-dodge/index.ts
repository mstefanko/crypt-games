import type {
  CommandFrame,
  CommandOrigin,
  Player,
  State,
  Team,
} from "../../contract";
import {
  DeterministicRandom,
  deriveRandomSeed,
} from "@onepage/game-simulation/random";
import { circleOverlapsRect, circleSweepCircle } from "@onepage/game-simulation/circle-geometry";
import {
  aimHeading,
  headingVector,
  length,
  normalized,
  FIXED as F,
  RULES,
} from "../../rules";
import { event, recordStat } from "../../actions";
import { makePlayer } from "../../match";
import {
  DODGE,
  DODGE_DOWN_TICKS,
  SNOW_TEAM_BALL_LIMIT,
} from "./spec";
import { sportTeamSize, usesDodgeRules } from "../../sports-spec";
import { abandonSnowballCharge, isSnowballFakeCommand } from "../snowball/actions";
import { snowballSearchGoal, type SnowballCommand } from "../snowball/ai";
import {
  SNOWBALL_CHARGE_TICKS, SNOWBALL_COMBO_CAP, SNOWBALL_DEAD_ZONE, SNOWBALL_DUCK_HEIGHT,
  SNOWBALL_GATHER_TICKS, SNOWBALL_IMMUNITY_TICKS, SNOWBALL_JUMP_HEIGHT, SNOWBALL_RECOVERY_TICKS,
  SNOWBALL_STANDING_HEIGHT, SNOWBALL_THROW_TICKS, SNOW_BODY_RADIUS,
  SNOW_SHOT_RADIUS,
  snowballFlightTicks, validSnowballRelease,
} from "../snowball/spec";
import { clampSnowballPoint, snowballBoundaryTime, snowballContains } from "../snowball/boundary";
import { coverContact, moveSnowballBody, routeSnowball, snowballCanStandInMap, snowballShelterContact } from "../snowball/geometry";
import { snowballBodyPosture, snowballBodyTime } from "../snowball/body-height";
import {
  snowballAttack, snowballChargeFromSpeed, snowballContactHeight,
  snowballHeightAt, snowballLaunch, snowballMuzzleShare, snowballPointAt, snowballSpeed, snowballStepBoundary, snowballStepCover, snowballThreat, teamSnowballFlight,
} from "../snowball/flight";
import {
  advanceSnowballDive, canSnowballDive, moveSnowballTraversal, snowballComboHeight, snowballComboOpen,
  snowballModularBotSteering, snowballMoveSpeed, snowballTraversal, snowballTraversalShortcut,
  startSnowballMove, startSnowballTraversal, stopSnowballMove, stopSnowballTraversal,
  validSnowballComboTell, validSnowballDiveTiming, validSnowballLaunch, validSnowballTraversal,
  SNOWBALL_DIVE_DISTANCE, snowballGroundSpeed, snowballUphillScale,
} from "../snowball/movement";
import { resolveSnowballMap, YARD_MAP, type CompiledSnowballMap } from "../snowball/maps";
import { snowTeamBallLine } from "./snowball";
import { lodgeTeamWaypoint } from "./lodge-steering";
import { clearSnowballSightings, lastSeenSnowballOpponent, observeSnowballOpponents } from "../snowball/vision";
export { DODGE, DODGE_DOWN_TICKS } from "./spec";
const RESET_TICKS = 24;
export interface DodgeAthlete {
  lives: number;
  aiThrowId: number;
  packUntil?: number;
  ducking?: boolean;
  catchStart: number;
  catchOrigin?: CommandOrigin;
  catchKind: "standing" | "dive" | null;
  catchReady: number;
  primaryHeld: boolean;
  needsRelease: boolean;
  collectAfter: number;
  passAssistUntil: number;
  fireReturnUntil: number;
  downUntil: number;
  downHeading: number;
  pendingThrow: {
    releaseTick: number;
    heading: number;
    charge: number;
    height?: number;
    origin?: CommandOrigin;
  } | null;
}
export interface CryptDodgeState {
  kind: "crypt-dodge";
  aiSeed: number;
  humanOnly?: true;
  throwSerial?: number;
  subphase: "countdown" | "live" | "settling" | "sudden-death" | "round-end";
  round: number;
  openingTeam: Team;
  roundWinner: Team | "draw" | null;
  drawnRounds: number;
  suddenDeathTicks: number;
  settleTicks: number;
  athletes: Record<string, DodgeAthlete>;
  balls: DodgeBall[];
  ball: {
    powered: boolean;
    fireReturn: boolean;
    origin?: CommandOrigin;
    state: "held" | "friendly-pass" | "hostile-flight" | "dead-loose" | "reset";
    holderId: string | null;
    attackingTeam: Team | null;
    throwId: number;
    releaseTick: number;
    hitClaim: string | null;
    receivingTeam: Team;
    passTarget: string | null;
    passerId: string | null;
    unreachableTicks: number;
    lastX: number;
    lastY: number;
  };
  possessionTeam: Team | null;
  possessionDeadline: number;
  transferAt: number;
}
export interface DodgeBall {
  id: string;
  physical: State["ball"];
  mode: CryptDodgeState["ball"];
  possessionTeam: Team | null;
  possessionDeadline: number;
  transferAt: number;
  retired: boolean;
}
export function clearSnowTeamInput(s: State, p: Player, keepTell = false) {
  const a = s.dodge!.athletes[p.id];
  a.packUntil = 0;
  a.ducking = false;
  if (!keepTell) a.pendingThrow = null;
  a.primaryHeld = false;
  p.charging = false;
  p.chargeTicks = 0;
  delete p.chargeOrigin;
}

function occupied(s: Pick<State, "dodge">, id: string) {
  return s.dodge!.balls.some(b => !b.retired && b.mode.state === "held" && b.mode.holderId === id);
}
function bind(s: State, b: DodgeBall) {
  const d = s.dodge!;
  d.ball = b.mode; s.ball = b.physical;
  s.possessionId = b.mode.holderId;
  d.possessionTeam = b.possessionTeam;
  d.possessionDeadline = b.possessionDeadline; d.transferAt = b.transferAt;
}
function save(s: State, b: DodgeBall) {
  const d = s.dodge!;
  b.possessionTeam = d.possessionTeam;
  b.possessionDeadline = d.possessionDeadline; b.transferAt = d.transferAt;
}
// The legacy aliases always have a value, even when every snowball is spent.
function snowRecord(id: string): DodgeBall {
  return {
    id,
    physical: {
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0,
      dragCarry: 0, lastTouch: null, passFrom: null, passTarget: null, passTeam: null,
      passTick: 0, powerTeam: null, powerActionKey: null, bankBonusRemaining: 0, powerExpires: 0,
    },
    mode: {
      powered: false, fireReturn: false, state: "dead-loose", holderId: null,
      attackingTeam: null, throwId: 0, releaseTick: 0, hitClaim: null,
      receivingTeam: 0, passTarget: null, passerId: null, unreachableTicks: 0, lastX: 0, lastY: 0,
    },
    possessionTeam: null, possessionDeadline: 0, transferAt: 0, retired: false,
  };
}
function primary(s: State) { bind(s, s.dodge!.balls[0] ?? snowRecord("")); }
function snowBallSlot(ball: DodgeBall) { return Number(ball.id.slice("dodge-".length)); }
function packSnowball(s: State, p: Player) {
  const balls = s.dodge!.balls;
  let slot = 0;
  while (slot < balls.length && snowBallSlot(balls[slot]) === slot) slot++;
  if (slot === SNOW_TEAM_BALL_LIMIT) return false;
  const record = snowRecord(`dodge-${slot}`);
  balls.splice(slot, 0, record);
  bind(s, record);
  hold(s, p);
  return true;
}
function ballEvent(s: State, type: Parameters<typeof event>[1], p?: Player, detail: Record<string, unknown> = {}) {
  event(s, type, p, { ...detail, ballId: s.dodge?.balls.find(b => b.mode === s.dodge!.ball)?.id });
}
function athlete(): DodgeAthlete {
  return {
    lives: DODGE.lives,
    aiThrowId: -1,
    catchStart: -1,
    catchKind: null,
    catchReady: 0,
    primaryHeld: false,
    needsRelease: false,
    collectAfter: 0,
    passAssistUntil: 0,
    fireReturnUntil: 0,
    downUntil: 0,
    downHeading: 0,
    pendingThrow: null,
  };
}
function living(s: Pick<State, "dodge">, p: Player) {
  return !!s.dodge?.athletes[p.id]?.lives;
}
function snowTeams(s: Pick<State, "sportId">) {
  return s.sportId === "snowball-teams";
}
const DODGE_BALL_BOUNDS = { x: 161 * F, y: 91 * F };
const LEGACY_SNOW_BALL_BOUNDS = { x: 237 * F, y: 79 * F };

function clampBall(s: State, x: number, y: number) {
  if (snowTeams(s)) return clampSnowballPoint({ x, y }, SNOW_SHOT_RADIUS, false, resolveSnowballMap(s.snowballMap));
  const edge = DODGE_BALL_BOUNDS;
  return { x: Math.max(-edge.x, Math.min(edge.x, x)), y: Math.max(-edge.y, Math.min(edge.y, y)) };
}

function snowTeamBallInBounds(ball: { x: number; y: number }, legacyHeld: boolean, map: CompiledSnowballMap) {
  return legacyHeld
    ? Math.abs(ball.x) <= LEGACY_SNOW_BALL_BOUNDS.x && Math.abs(ball.y) <= LEGACY_SNOW_BALL_BOUNDS.y
    : snowballContains(ball, SNOW_SHOT_RADIUS, false, map);
}
function landingTeam(s: State, x: number) {
  return snowTeams(s) || x === 0 ? s.dodge!.ball.receivingTeam : x < 0 ? 0 : 1;
}
function rosterSlot(s: Pick<State, "sportId">, p: Player) {
  return Number(p.id.slice("player-".length)) % sportTeamSize(s.sportId);
}
export function clampDodgePlayer(p: Player, length = 160) {
  const edge = (length - 1) * F;
  p.x = Math.round(
    p.team === 0
      ? Math.max(-edge, Math.min(-DODGE.halfStrip, p.x))
      : Math.max(DODGE.halfStrip, Math.min(edge, p.x)),
  );
  p.y = Math.round(Math.max(-89 * F, Math.min(89 * F, p.y)));
}
function snowTeamHeldHeight(p: Player, ducking = false) {
  if (p.snowMove === "jump" || p.snowMove === "hop")
    return p.slideTicks ? SNOWBALL_JUMP_HEIGHT : SNOWBALL_DUCK_HEIGHT;
  if (!p.traverse && (p.slideTicks || p.slideRecovery)) return 4 * F;
  return ducking ? SNOWBALL_DUCK_HEIGHT : SNOWBALL_STANDING_HEIGHT;
}
function socket(s: State, p: Player) {
  const snow = snowTeams(s);
  const diving = !p.traverse && (p.slideTicks || p.slideRecovery);
  const v = headingVector(!snow && diving && p.slideTicks ? p.slideHeading : p.heading);
  const reach = (diving ? (snow ? 3 : 14) : 11) * F;
  s.ball.x = p.x + Math.round((v.x * reach) / 65536);
  s.ball.y = p.y + Math.round((v.y * reach) / 65536);
  s.ball.z = (diving ? 4 : 12) * F;
  if (snow) {
    s.ball.z = snowTeamHeldHeight(p, s.dodge!.athletes[p.id].ducking);
    const map = resolveSnowballMap(s.snowballMap);
    const target = clampSnowballPoint(s.ball, SNOW_SHOT_RADIUS, false, map);
    // Keep enough clearance to put the ball down at the hand without embedding it in cover.
    Object.assign(s.ball, snowTeamSocketPoint(p, target, p.traverse ? s.ball.z : 0, map));
  }
  s.ball.vx = s.ball.vy = s.ball.vz = s.ball.rx = s.ball.ry = s.ball.rz = 0;
}
function snowTeamSocketPoint(p: Player, target: { x: number; y: number }, height: number, map: CompiledSnowballMap) {
  const contact = snowTeamBallLine(p, target, height, map);
  const fraction = contact ? Math.max(0, contact.time - 256) / 65536 : 1;
  target.x = p.x + Math.trunc((target.x - p.x) * fraction);
  target.y = p.y + Math.trunc((target.y - p.y) * fraction);
  return clampSnowballPoint(target, SNOW_SHOT_RADIUS, false, map);
}
function hold(s: State, p: Player, caught = false) {
  const d = s.dodge!,
    b = d.ball;
  const priorTeam = d.possessionTeam;
  b.fireReturn = false;
  b.state = "held";
  b.holderId = p.id;
  b.attackingTeam = null;
  b.receivingTeam = p.team;
  b.unreachableTicks = 0;
  s.possessionId = p.id;
  s.ball.lastTouch = p.id;
  s.ball.passFrom = s.ball.passTarget = null;
  s.ball.passTeam = null;
  if (snowTeams(s)) {
    d.athletes[p.id].packUntil = 0;
  } else if (priorTeam !== p.team || !d.possessionDeadline) {
    d.possessionTeam = p.team;
    d.possessionDeadline = s.tick + DODGE.possessionTicks;
    d.transferAt = 0;
  }
  if (caught) {
    d.athletes[p.id].needsRelease = true;
    p.charging = false;
    p.chargeTicks = 0;
  }
  socket(s, p);
}
function dead(s: State, team: Team, x = s.ball.x, y = s.ball.y) {
  ({ x, y } = clampBall(s, x, y));
  const d = s.dodge!,
    b = d.ball;
  if (b.holderId) d.athletes[b.holderId].fireReturnUntil = 0;
  b.fireReturn = false;
  b.state = "dead-loose";
  b.holderId = null;
  b.attackingTeam = null;
  b.receivingTeam = team;
  b.passTarget = null;
  b.passerId = null;
  b.unreachableTicks = 0;
  b.lastX = x;
  b.lastY = y;
  s.possessionId = null;
  s.ball.x = x;
  s.ball.y = y;
  s.ball.z = s.ball.vz = s.ball.rz = 0;
  s.ball.passFrom = s.ball.passTarget = null;
  s.ball.passTeam = null;
}
function restart(s: State, team: Team, preservePossession = false) {
  const d = s.dodge!;
  const retainDeadline =
    preservePossession && d.possessionTeam === team && d.possessionDeadline > 0;
  for (const p of s.players) if (p.id === d.ball.holderId) {
    p.charging = false;
    p.chargeTicks = 0;
    d.athletes[p.id].pendingThrow = null;
  }
  dead(s, team, (team === 0 ? -116 : 116) * F, 0);
  d.ball.state = "reset";
  d.ball.releaseTick = s.tick;
  d.possessionTeam = preservePossession && d.possessionTeam === null ? null : team;
  if (!retainDeadline && d.possessionTeam !== null) {
    d.possessionDeadline = s.tick + DODGE.possessionTicks;
    d.transferAt = 0;
  }
  s.ball.vx = s.ball.vy = 0;
  if (!preservePossession)
    ballEvent(s, "dodge-possession-transfer", undefined, {
      team,
      x: s.ball.x,
      y: s.ball.y,
    });
}
export function resetDodge(s: State, seed?: number, humanOnly = s.dodge?.humanOnly) {
  clearSnowballSightings(s);
  const old = s.dodge;
  const snow = snowTeams(s);
  const sideCount = humanOnly ? s.players.length / 2 : sportTeamSize(s.sportId);
  const formation = snow ? resolveSnowballMap(s.snowballMap).teams[sideCount] : undefined;
  if (snow && !formation) throw Error("Unsupported Snowball roster for map");
  const openingTeam: Team = old
    ? old.openingTeam === 0
      ? 1
      : 0
    : ((((Math.trunc(seed ?? 0xc7ba11) % 2) + 2) % 2) as Team);
  s.dodge = {
    kind: "crypt-dodge",
    aiSeed:
      old?.aiSeed ??
      ((Math.trunc(seed ?? 0xc7ba11) % 4294967296) + 4294967296) % 4294967296,
    subphase: s.mode === "practice" ? "live" : "countdown",
    round: old ? old.round + (old.roundWinner === "draw" ? 0 : 1) : 1,
    openingTeam,
    roundWinner: null,
    drawnRounds: old?.drawnRounds ?? 0,
    suddenDeathTicks: 0,
    settleTicks: 0,
    ...(snow ? { throwSerial: old?.throwSerial ?? 0 } : {}),
    ...(humanOnly ? { humanOnly } : {}),
    athletes: Object.fromEntries(s.players.map((p) => [p.id, snow ? { ...athlete(), packUntil: 0, ducking: false } : athlete()])),
    balls: [],
    ball: {
      powered: false,
      fireReturn: false,
      state: "held",
      holderId: null,
      attackingTeam: null,
      throwId: old?.ball.throwId ?? 0,
      releaseTick: s.tick,
      hitClaim: null,
      receivingTeam: openingTeam,
      passTarget: null,
      passerId: null,
      unreachableTicks: 0,
      lastX: 0,
      lastY: 0,
    },
    possessionTeam: null,
    possessionDeadline: 0,
    transferAt: 0,
  };
  const ranks = [0, 0];
  s.players = s.players.map((p, i) => {
    if (snow) {
      const rank = ranks[p.team]++;
      const spawn = formation![p.team][rank];
      if (!spawn) throw Error("Missing Snowball formation spawn for team rank");
      return {
        ...makePlayer(Number(p.id.slice("player-".length)), s.sportId),
        x: spawn.x,
        y: spawn.y,
        distance: p.distance,
      };
    }
    const side = p.team === 0 ? -1 : 1;
    return {
      ...makePlayer(i, s.sportId),
      x: side * (i % 2 ? 104 : 114) * F,
      y: (i % 2 ? 36 : -30) * F,
      distance: p.distance,
    };
  });
  s.remainingTicks = DODGE.roundTicks;
  s.overtime = false;
  s.restartProtection = 0;
  s.restartTeam = null;
  s.goalTeam = null;
  s.phase = s.mode === "practice" ? "play" : "ready";
  s.phaseTicks = s.mode === "practice" ? 0 : DODGE.countdown;
  const d = s.dodge;
  if (snow) {
    for (const p of s.players) packSnowball(s, p);
    primary(s);
    return;
  }
  d.balls = ([0, 1] as const).map(team => ({
    id: `dodge-${team}`, physical: { ...s.ball },
    mode: { ...d.ball, state: "dead-loose", holderId: null, receivingTeam: team },
    possessionTeam: null, possessionDeadline: 0, transferAt: 0, retired: false,
  }));
  for (const b of d.balls) {
    bind(s, b);
    const team = b.mode.receivingTeam;
    dead(s, team, (team === 0 ? -1 : 1) * DODGE.halfStrip,
      (team === 0 ? -18 : 18) * F);
    s.ball.vx = s.ball.vy = 0;
    save(s, b);
  }
  primary(s);
}
export function advanceDodge(s: State) {
  if (snowTeams(s)) advanceSnowTeamProtection(s);
  if (s.phase === "results" || --s.phaseTicks > 0) return;
  if (s.phase === "goal") {
    resetDodge(s);
    return;
  }
  s.phase = "play";
  s.dodge!.subphase = "live";
  ballEvent(s, "whistle");
}
function finishRound(s: State, winner: Team | "draw") {
  if (s.dodge!.subphase === "round-end" || s.phase === "results") return;
  clearSnowballSightings(s);
  const d = s.dodge!;
  const snow = snowTeams(s);
  d.roundWinner = winner;
  d.subphase = "round-end";
  if (snow) {
    d.balls = d.balls.filter((b) => b.mode.state === "held" && d.athletes[b.mode.holderId!].lives);
  } else for (const b of d.balls) b.mode.fireReturn = false;
  for (const p of s.players) {
    p.charging = false;
    p.chargeTicks = 0;
    p.vx = p.vy = 0;
    const a = d.athletes[p.id];
    a.pendingThrow = null;
    if (snow) {
      a.packUntil = 0;
      a.ducking = false;
      const held = d.balls.find(b => b.mode.holderId === p.id);
      const needsSocket = p.traverse || p.snowMove || held?.physical.z === SNOWBALL_JUMP_HEIGHT;
      stopSnowballMove(p, resolveSnowballMap(s.snowballMap));
      if (needsSocket && held) {
        bind(s, held);
        socket(s, p);
      }
    }
    a.fireReturnUntil = 0;
    a.downUntil = 0;
    a.downHeading = 0;
  }
  // Rebinding a crosser’s held ball must not change the round-end event’s primary ball.
  if (snow) primary(s);
  if (winner === "draw") d.drawnRounds++;
  else s.score[winner]++;
  ballEvent(s, "dodge-round-end", undefined, { winner, round: d.round });
  if (winner !== "draw" && s.score[winner] >= 2) {
    s.phase = "results";
    s.phaseTicks = 0;
    s.winner = winner;
    ballEvent(s, "match-end", undefined, { winner });
  } else {
    s.phase = "goal";
    s.phaseTicks = DODGE.roundPause;
  }
}
function compare(s: State): Team | null {
  const totals = [0, 0],
    count = [0, 0];
  for (const p of s.players) {
    const n = s.dodge!.athletes[p.id].lives;
    totals[p.team] += n;
    if (n) count[p.team]++;
  }
  if (count[0] !== count[1]) return count[0] > count[1] ? 0 : 1;
  if (totals[0] !== totals[1]) return totals[0] > totals[1] ? 0 : 1;
  return null;
}
function catchWindowEnd(a: DodgeAthlete) {
  if (a.catchKind === "standing") return a.catchStart + DODGE.catchTell + DODGE.catchActive;
  if (a.catchKind === "dive") return a.catchStart + 11;
  return 0;
}
function catchActive(s: State, p: Player) {
  const a = s.dodge!.athletes[p.id],
    elapsed = s.tick - a.catchStart;
  if (s.tick < a.downUntil || s.tick >= catchWindowEnd(a) || occupied(s, p.id)) return false;
  return a.catchKind === "standing"
    ? elapsed >= DODGE.catchTell &&
        (!s.dodge!.ball.powered || (elapsed >= DODGE.catchTell + 2 && elapsed < DODGE.catchTell + 5))
    : a.catchKind === "dive" && elapsed >= 2 &&
      !s.dodge!.ball.powered;
}
function facesBall(p: Player, x: number, y: number, dive: boolean) {
  const v = headingVector(dive ? p.slideHeading : p.heading),
    dx = x - p.x,
    dy = y - p.y;
  const n = length(dx, dy);
  return !n || dx * v.x + dy * v.y >= n * 65536 * (dive ? 0.64279 : 0.5);
}
export function passReceiver(s: Pick<State, "sportId" | "dodge" | "tick" | "players">, p: Player, _heading: number) {
  if (snowTeams(s)) return undefined;
  return s.players.find((q) =>
    q.team === p.team && q.id !== p.id && living(s, q) && !occupied(s, q.id));
}
function snowTeamSplat(
  s: State, point: { x: number; y: number }, z: number, contact: string, coverId?: string, p?: Player,
) {
  ballEvent(s, "snow-splat", p, {
    ...point, z, contact, throwId: s.dodge!.ball.throwId, ...(coverId ? { coverId } : {}),
  });
  if (coverId) ballEvent(s, "snow-cover-hit", undefined, { coverId, ...point, z });
}

function snowTeamMuzzle(s: State, p: Player, muzzle: { x: number; y: number }, height: number) {
  const map = resolveSnowballMap(s.snowballMap);
  const cover = coverContact(p, muzzle, height, SNOW_SHOT_RADIUS, height, map);
  const wall = snowballBoundaryTime(p, muzzle, SNOW_SHOT_RADIUS, map);
  const stop = Math.min(cover?.time ?? Infinity, wall);
  if (stop === Infinity) {
    Object.assign(s.ball, snowballPointAt(p, muzzle, 65536));
    return;
  }
  const bodyFirst = s.players.some(q => q !== p && living(s, q) &&
    (circleSweepCircle({ ...p, radius: SNOW_SHOT_RADIUS }, muzzle, { ...q, radius: SNOW_BODY_RADIUS }) ?? Infinity) < stop);
  if (bodyFirst) {
    // Keep the launch-side pose until the moving-body sweep can resolve it.
    Object.assign(s.ball, clampSnowballPoint(snowballPointAt(p, muzzle, Math.max(0, stop - 1)), SNOW_SHOT_RADIUS, false, map));
    return;
  }
  const coverId = cover?.time === stop ? cover.id : undefined;
  const point = clampSnowballPoint(snowballPointAt(p, muzzle, stop), SNOW_SHOT_RADIUS, false, map);
  snowTeamSplat(s, point, height, coverId ? "cover" : "wall", coverId);
  dead(s, s.dodge!.ball.receivingTeam, point.x, point.y);
}

function release(
  s: State,
  p: Player,
  pass: boolean,
  heading: number,
  charge: number,
  origin?: CommandOrigin,
  height = SNOWBALL_STANDING_HEIGHT,
) {
  const d = s.dodge!,
    b = d.ball;
  if (b.state !== "held" || b.holderId !== p.id) return;
  const a = d.athletes[p.id];
  const snow = snowTeams(s);
  if (!snow) {
    socket(s, p);
    Object.assign(s.ball, clampBall(s, s.ball.x, s.ball.y));
  }
  const target = pass ? passReceiver(s, p, heading) : undefined;
  if (pass && !target) {
    d.athletes[p.id].collectAfter = s.tick + 18;
    p.charging = false; p.chargeTicks = 0;
    dead(s, p.team);
    s.ball.vx = s.ball.vy = 0;
    return;
  }
  const empowered = !snow && !pass && s.tick <= a.passAssistUntil && a.passAssistUntil > 0;
  if (empowered) charge = DODGE.chargeTicks;
  b.powered = !snow && !pass && charge >= DODGE.chargeTicks;
  b.fireReturn = !snow && !pass && s.tick < a.fireReturnUntil;
  a.fireReturnUntil = 0;
  if (!pass) d.athletes[p.id].passAssistUntil = 0;
  const h = target
    ? aimHeading(target.x - s.ball.x, target.y - s.ball.y)
    : heading;
  const snowLaunch = snow ? snowballLaunch(h, charge, 1) : undefined;
  const v = headingVector(h),
    ordinarySpeed = pass
      ? DODGE.passSpeed
      : DODGE.quickSpeed +
        Math.round(
          ((DODGE.chargedSpeed - DODGE.quickSpeed) * charge) /
            DODGE.chargeTicks,
        ),
    speed = b.fireReturn
      ? Math.round(ordinarySpeed * DODGE.fireSpeedMultiplier)
      : ordinarySpeed;
  b.state = pass ? "friendly-pass" : "hostile-flight";
  b.holderId = null;
  if (snow) {
    d.throwSerial = (d.throwSerial ?? 0) + 1;
    b.throwId = d.throwSerial;
  } else b.throwId = Math.max(...d.balls.map(b => b.mode.throwId)) + 1;
  b.origin = origin;
  b.attackingTeam = pass ? null : p.team;
  b.releaseTick = s.tick;
  b.hitClaim = null;
  b.receivingTeam = pass ? p.team : p.team === 0 ? 1 : 0;
  b.passTarget = target?.id ?? null;
  b.passerId = p.id;
  s.possessionId = null;
  s.ball.vx = snowLaunch?.velocity.x ?? Math.round((v.x * speed) / 65536);
  s.ball.vy = snowLaunch?.velocity.y ?? Math.round((v.y * speed) / 65536);
  s.ball.z = snow ? height : (pass ? 5 : 12) * F;
  s.ball.vz = snow || pass ? 0 : 38 * F;
  s.ball.rz = 0;
  s.ball.lastTouch = p.id;
  s.ball.passFrom = pass ? p.id : null;
  s.ball.passTarget = target?.id ?? null;
  s.ball.passTeam = pass ? p.team : null;
  s.ball.passTick = s.tick;
  if (!snow) a.collectAfter = s.tick + 18;
  p.charging = false;
  p.chargeTicks = 0;
  recordStat(s, p, pass ? "passes" : "shots");
  ballEvent(s, pass ? "dodge-pass" : "dodge-throw", p, {
    heading: h,
    charge,
    origin,
    throwId: b.throwId,
    powered: b.powered,
    fireReturn: b.fireReturn,
    ...(snow ? { low: height === SNOWBALL_DUCK_HEIGHT, z: height } : {}),
  });
  if (snowLaunch) {
    b.lastX = p.x;
    b.lastY = p.y;
    s.ball.rx = s.ball.ry = 0;
    snowTeamMuzzle(s, p, snowLaunch.muzzle, height);
  }
}
function input(s: State, p: Player, c: CommandFrame, bot: boolean, map?: CompiledSnowballMap) {
  const d = s.dodge!;
  const a = d.athletes[p.id];
  const snow = !!map;
  const wasDucking = a.ducking;
  const chargeTicks = p.chargeTicks;
  let fake = false;
  let abandonsCharge = false;
  if (c.cancel) c = { cancel: true };
  if (!living(s, p)) {
    p.vx = p.vy = 0;
    return;
  }
  // A primary action requires a fresh press even after the athlete receives a ball.
  const pressed = !!c.strikePressed && !a.primaryHeld;
  if ((!c.strikeHeld && !c.strikePressed) || (snow && c.strikeReleased)) {
    a.primaryHeld = false;
    a.needsRelease = false;
  } else if (c.strikeHeld || c.strikePressed) a.primaryHeld = true;
  if (s.tick < a.downUntil) {
    p.vx = p.vy = 0;
    return;
  }
  const x = c.moveX ?? 0, y = c.moveY ?? 0;
  const moving = snow ? x * x + y * y > SNOWBALL_DEAD_ZONE ** 2 : !!(x || y);
  if (!p.traverse && (!snow || !a.pendingThrow)) {
    if (c.aim !== undefined) p.heading = ((Math.round(c.aim) % 256) + 256) % 256;
    else if (moving && (!snow || !p.slideTicks)) p.heading = aimHeading(x, y);
  }
  const held =
    d.ball.state === "held" && d.ball.holderId === p.id;
  if (c.cancel) {
    // Neutral input clears held actions. A committed release is already on the court timeline.
    if (snow) clearSnowTeamInput(s, p, true);
    else {
      p.charging = false;
      p.chargeTicks = 0;
      a.pendingThrow = null;
    }
  }
  if (snow && (c.slide || c.skid || c.jump) && !c.cancel && !a.pendingThrow && canSnowballDive(p, s.tick)) {
    p.motionOrigin = c.origin ? { ...c.origin } : undefined;
    const crossing = c.slide && (d.subphase === "live" || d.subphase === "sudden-death") &&
      snowballTraversal(p, x, y, map);
    if (crossing) {
      clearSnowTeamInput(s, p);
      a.primaryHeld = !c.strikeReleased && !!(c.strikeHeld || c.strikePressed);
      startSnowballTraversal(p, s.tick, crossing);
    } else {
      startSnowballMove(p, s.tick, moving ? aimHeading(x, y) : p.heading, c, moving);
      ballEvent(s, "slide", p, { origin: c.origin });
    }
  } else if (!snow && c.slide && !p.slideTicks && !p.slideRecovery && s.tick >= p.slideReady && !p.staggerTicks) {
    p.motionOrigin = c.origin ? { ...c.origin } : undefined;
    p.slideTicks = DODGE.diveTicks;
    p.slideReady = s.tick + DODGE.diveReuse;
    p.slideHeading = p.heading;
    a.catchKind = held ? null : "dive";
    a.catchStart = s.tick;
    a.catchOrigin = c.origin;
    a.catchReady = s.tick + DODGE.diveTicks + DODGE.diveRecovery;
    p.charging = false;
    p.chargeTicks = 0;
    a.pendingThrow = null;
    if (held) {
      dead(s, p.team, p.x, p.y);
      s.ball.vx = s.ball.vy = 0;
      a.collectAfter = s.tick + DODGE.diveTicks + DODGE.diveRecovery;
    }
    ballEvent(s, "slide", p, { origin: c.origin });
  }
  if (
    !snow && c.dash &&
    !p.dashCooldown &&
    !p.slideTicks &&
    !p.slideRecovery &&
    !p.staggerTicks
  ) {
    p.motionOrigin = c.origin ? { ...c.origin } : undefined;
    ballEvent(s, "dash", p, { origin: c.origin });
    p.dashTicks = 10;
    p.dashCooldown = 66;
    p.dashHeading = p.heading;
  }
  if (snow) {
    a.ducking = !!c.duckHeld && !p.slideTicks && !p.slideRecovery && !p.staggerTicks;
    if (a.ducking && !wasDucking && s.tick < p.actionReady) event(s, "snowball-fake-interrupt", p);
    const interrupted = c.cancel || moving || a.ducking ||
      p.slideTicks || p.slideRecovery || p.staggerTicks;
    if (interrupted) a.packUntil = 0;
    else if (!held && !a.packUntil && (pressed || c.pack) && s.dodge!.subphase !== "settling") {
      a.packUntil = s.tick + SNOWBALL_GATHER_TICKS;
      p.rx = p.ry = 0;
      event(s, "snowball-gather", p, { origin: c.origin });
    }
  }
  const combo = snow && snowballComboOpen(p);
  if ((combo || (!p.slideTicks && !p.slideRecovery)) && !p.staggerTicks && !a.pendingThrow) {
    if (!snow && !occupied(s, p.id) && pressed && s.tick >= a.catchReady) {
      a.catchKind = "standing";
      a.catchStart = s.tick;
      a.catchOrigin = c.origin;
      a.catchReady =
        s.tick + DODGE.catchTell + DODGE.catchActive + DODGE.catchRecovery;
      ballEvent(s, "dodge-catch-ready", p, { origin: c.origin });
    } else if (held && !a.needsRelease && d.subphase !== "settling") {
      if (c.pass && !snow) release(s, p, true, p.heading, 0, c.origin);
      else if (snow && p.charging && (c.strikePressed || (!c.strikeHeld && !c.strikeReleased))) {
        abandonsCharge = true;
        fake = !combo && (d.subphase === "live" || d.subphase === "sudden-death") &&
          !wasDucking && !a.ducking && !a.packUntil && isSnowballFakeCommand(c);
        // Keep the live charge until contact has had a chance to interrupt the fake.
        if (!fake) abandonSnowballCharge(p, s.tick);
      } else {
        if (pressed && (!snow || s.tick >= p.actionReady)) {
          p.charging = true;
          p.chargeTicks = 0;
          p.chargeOrigin = c.origin;
        }
        if (p.charging) {
          if (snow ? !pressed && (!a.ducking || (c.strikeReleased && !wasDucking)) : c.strikeHeld)
            p.chargeTicks = Math.min(combo ? SNOWBALL_COMBO_CAP : snow ? SNOWBALL_CHARGE_TICKS : DODGE.chargeTicks, p.chargeTicks + 1);
          if (c.strikeReleased || (!snow && !c.strikeHeld)) {
            a.pendingThrow = {
              releaseTick: s.tick + (snow ? SNOWBALL_THROW_TICKS :
                s.tick <= a.passAssistUntil ? DODGE.assistedTell : DODGE.throwTell),
              heading: p.heading,
              charge: p.chargeTicks,
              ...(snow ? { height: combo ? snowballComboHeight(p) :
                a.ducking ? SNOWBALL_DUCK_HEIGHT : SNOWBALL_STANDING_HEIGHT } : {}),
              ...((c.origin ?? p.chargeOrigin)
                ? { origin: c.origin ?? p.chargeOrigin }
                : {}),
            };
            p.charging = false;
            if (snow) delete p.chargeOrigin;
          }
        }
      }
    }
  }
  if (p.traverse) return false;
  if (!snow) releasePendingThrow(s, p);
  const n = moving ? normalized(x, y) : { x: 0, y: 0 };
  const actionScale = p.charging || a.pendingThrow ? 0.7 : 1;
  let speed = snow ? snowballGroundSpeed(p, {
    sprintHeld: c.sprintHeld, bot, ducking: a.ducking, packing: !!a.packUntil,
    chargeTicks: p.charging || abandonsCharge ? chargeTicks : undefined, throwing: !!a.pendingThrow,
  }) : actionScale * 96 * F;
  let v = n;
  if (!snow && p.staggerTicks) speed *= 0.35;
  if (!snow && p.dashTicks) {
    v = headingVector(p.dashHeading);
    v = { x: v.x / 65536, y: v.y / 65536 };
    speed = 192 * F;
  }
  if (p.slideTicks) {
    v = headingVector(p.slideHeading);
    v = { x: v.x / 65536, y: v.y / 65536 };
    speed = snow ? snowballMoveSpeed(p) : (120 + (180 * p.slideTicks) / 18) * F;
  } else if (map) speed *= snowballUphillScale(p, n, map);
  else if (p.slideRecovery) speed *= 0.4;
  p.vx = Math.round(v.x * speed);
  p.vy = Math.round(v.y * speed);
  return fake;
}
function releasePendingThrow(s: State, p: Player) {
  const a = s.dodge!.athletes[p.id];
  const shot = a.pendingThrow;
  if (!shot || s.tick < shot.releaseTick) return;
  a.pendingThrow = null;
  release(s, p, false, shot.heading, shot.charge, shot.origin, shot.height);
}

interface Path {
  player: Player;
  x: number;
  y: number;
  dx: number;
  dy: number;
}
function boundMovement(p: Player, x: number, y: number, map: CompiledSnowballMap | undefined) {
  if (!map) {
    clampDodgePlayer(p);
    return;
  }
  Object.assign(p, moveSnowballBody({ x, y }, { x: p.x - x, y: p.y - y }, map));
}
function movement(s: State, sub: number, map?: CompiledSnowballMap, botCommands?: Map<string, SnowballCommand>): Path[] {
  const paths: Path[] = [];
  for (const p of s.players) {
    if (!living(s, p)) continue;
    const x = p.x,
      y = p.y;
    if (map && p.traverse) {
      moveSnowballTraversal(p, sub + 1, 4, map);
      paths.push({ player: p, x, y, dx: 0, dy: p.y - y });
      continue;
    }
    p.rx += p.vx;
    p.ry += p.vy;
    const dx = Math.trunc(p.rx / 240),
      dy = Math.trunc(p.ry / 240);
    p.rx -= dx * 240;
    p.ry -= dy * 240;
    const waypoint = map?.routing === "modular" && !p.slideTicks && botCommands?.get(p.id)?.waypoint;
    if (waypoint) {
      // Stop on the fixed-point approach mark even when a substep would overshoot it.
      const remainingX = waypoint.x - x, remainingY = waypoint.y - y;
      p.x += Math.max(Math.min(0, remainingX), Math.min(Math.max(0, remainingX), dx));
      p.y += Math.max(Math.min(0, remainingY), Math.min(Math.max(0, remainingY), dy));
    } else {
      p.x += dx;
      p.y += dy;
    }
    boundMovement(p, x, y, map);
    paths.push({ player: p, x, y, dx: p.x - x, dy: p.y - y });
    p.distance += Math.round(length(p.x - x, p.y - y));
  }
  // Resolve all bodies that share space on this court.
  for (let i = 0; i < paths.length; i++)
    for (let j = i + 1; j < paths.length; j++) {
      const p = paths[i].player,
        q = paths[j].player;
      if (!map && p.team !== q.team) continue;
      const dx = q.x - p.x, dy = q.y - p.y, r = 14 * F;
      // Positions and radius are fixed-point integers. Only overlapping
      // pairs need a normalized separation vector.
      if (dx * dx + dy * dy >= r * r) continue;
      const n = length(dx, dy);
      const nx = n ? dx / n : 0,
        ny = n ? dy / n : 1;
      const immobile = (player: Player) => {
        const a = s.dodge!.athletes[player.id];
        return s.tick < a.downUntil || (map && (!!player.traverse || !!player.staggerTicks));
      };
      const pDown = immobile(p), qDown = immobile(q);
      if (pDown && qDown) continue;
      const push = pDown || qDown ? r - n : (r - n) / 2;
      const pushX = Math.round(nx * push), pushY = Math.round(ny * push);
      if (!pDown) pushPlayer(p, q, -pushX, -pushY, r, map);
      if (!qDown) pushPlayer(q, p, pushX, pushY, r, map);
    }
  for (const path of paths) {
    path.dx = path.player.x - path.x;
    path.dy = path.player.y - path.y;
  }
  return paths;
}
function pushPlayer(p: Player, other: Player, dx: number, dy: number, radius: number, map: CompiledSnowballMap | undefined) {
  const { x, y } = p;
  p.x += dx;
  p.y += dy;
  const wantedX = p.x, wantedY = p.y;
  boundMovement(p, x, y, map);
  if (!map || !other.traverse || (p.x === wantedX && p.y === wantedY) ||
    (p.x - other.x) ** 2 + (p.y - other.y) ** 2 >= radius ** 2) return;
  // If a crosser pins a runner against the bank, try the free direction
  // along the face. Keep the correction within an ordinary body push.
  const side = Math.sign(x - other.x) || 1;
  for (const sign of [side, -side]) {
    const targetX = other.x + sign * radius;
    if (Math.abs(targetX - x) > radius || targetX === x) continue;
    const next = moveSnowballBody(p, { x: targetX - p.x, y: 0 }, map);
    if ((next.x - other.x) ** 2 + (next.y - other.y) ** 2 >= radius ** 2) {
      Object.assign(p, next);
      break;
    }
  }
}
function ding(s: State, p: Player) {
  const d = s.dodge!,
    a = d.athletes[p.id];
  if (d.ball.hitClaim !== null) return;
  d.ball.hitClaim = p.id;
  const damaged = !p.immunityTicks;
  if (damaged) {
    const fireReturn = d.ball.fireReturn;
    a.lives--;
    a.fireReturnUntil = 0;
    p.immunityTicks = snowTeams(s) ? SNOWBALL_IMMUNITY_TICKS : DODGE.immunity;
    p.staggerTicks = snowTeams(s) ? SNOWBALL_RECOVERY_TICKS : 12;
    if (snowTeams(s)) {
      a.packUntil = 0;
      a.ducking = false;
      delete p.chargeOrigin;
      if (!p.traverse) p.vx = p.vy = p.rx = p.ry = 0;
    } else a.collectAfter = s.tick + DODGE.collectionLockout;
    p.charging = false;
    p.chargeTicks = 0;
    a.pendingThrow = null;
    if (!p.traverse) {
      if (snowTeams(s)) stopSnowballMove(p, resolveSnowballMap(s.snowballMap));
      else p.slideTicks = p.slideRecovery = 0;
    }
    a.catchKind = null;
    if (fireReturn && a.lives) {
      a.downUntil = s.tick + DODGE_DOWN_TICKS;
      a.downHeading = aimHeading(s.ball.vx, s.ball.vy);
      p.dashTicks = 0;
      p.vx = p.vy = p.rx = p.ry = 0;
    }
    ballEvent(s, "dodge-ding", p, {
      lives: a.lives,
      throwId: d.ball.throwId,
      origin: d.ball.origin,
      fireReturn,
    });
    if (!a.lives) {
      clearSnowballSightings(s, p.id);
      p.vx = p.vy = 0;
      if (snowTeams(s)) {
        const map = resolveSnowballMap(s.snowballMap);
        stopSnowballTraversal(p, map);
        if (map === YARD_MAP) {
          p.x = (p.team === 0 ? -1 : 1) * (158 + rosterSlot(s, p) * 22) * F;
          p.y = (p.team === 0 ? -75 : 75) * F;
        }
      } else p.y = (rosterSlot(s, p) % 2 ? 86 : -86) * F;
      ballEvent(s, "dodge-out", p);
    }
  }
  if (snowTeams(s)) {
    dead(s, p.team);
    s.ball.vx = s.ball.vy = 0;
  } else {
    dead(s, p.team, p.x + (p.team === 0 ? -10 : 10) * F, p.y);
    s.ball.vx = (p.team === 0 ? -28 : 28) * F;
    s.ball.vy = 0;
  }
  if (damaged && d.subphase === "sudden-death")
    finishRound(s, p.team === 0 ? 1 : 0);
}
function advanceSnowTeamProtection(s: State) {
  for (const p of s.players) p.immunityTicks = Math.max(0, p.immunityTicks - 1);
}
function ballStep(s: State, paths: Path[], sub: number) {
  const d = s.dodge!,
    db = d.ball,
    b = s.ball;
  if (db.state === "held") {
    const p = s.players.find((p) => p.id === db.holderId);
    if (p && living(s, p)) socket(s, p);
    else dead(s, db.receivingTeam);
    return;
  }
  const map = snowTeams(s) ? resolveSnowballMap(s.snowballMap) : undefined;
  const snow = !!map;
  if (db.state === "reset") {
    if (s.tick - db.releaseTick < RESET_TICKS) return;
    db.state = "dead-loose";
  }
  b.rx += b.vx;
  b.ry += b.vy;
  const stepX = Math.trunc(b.rx / 240), stepY = Math.trunc(b.ry / 240);
  b.rx -= stepX * 240;
  b.ry -= stepY * 240;
  // Sweep from the body through the muzzle on the first substep so an enemy
  // standing inside the muzzle offset can intercept the throw.
  const firstStep = snow && sub === 0 && s.tick === db.releaseTick + 1;
  const muzzle = { x: b.x, y: b.y };
  const start = firstStep ? { x: db.lastX, y: db.lastY } : muzzle;
  const end = { x: b.x + stepX, y: b.y + stepY };
  const dx = end.x - start.x, dy = end.y - start.y;
  const age = s.tick - db.releaseTick;
  const flight = snow ? snowballFlightTicks(b.z, snowballChargeFromSpeed(b.vx, b.vy, 1)) : 0;
  const before = snow ? snowballHeightAt(b.z, flight, age - 1 + sub / 4) : b.z;
  const after = snow ? snowballHeightAt(b.z, flight, age - 1 + (sub + 1) / 4) : b.z;
  const muzzleFraction = firstStep ? snowballMuzzleShare(start, muzzle, end) : 0;
  b.x = start.x;
  b.y = start.y;
  const
    contacts: {
      t: number;
      priority: number;
      p?: Player;
      coverId?: string;
      shelterPoint?: { x: number; y: number };
      kind: "catch" | "body" | "receive" | "wall" | "floor" | "cover";
    }[] = [];
  const verticalDelta =
    !snow && db.state === "hostile-flight" ? Math.trunc((b.rz + b.vz) / 240) : 0;
  if (
    db.state === "hostile-flight" &&
    verticalDelta < 0 &&
    b.z + verticalDelta <= DODGE.ballRadius
  ) {
    const t = Math.max(
      0,
      Math.ceil(((DODGE.ballRadius - b.z) * 65536) / verticalDelta),
    );
    contacts.push({ t, priority: 0, kind: "floor" });
  }
  const heightAt = (t: number) => snow
    ? snowballContactHeight(start, muzzle, end, before, after, t, firstStep)
    : b.z + Math.round((verticalDelta * t) / 65536);
  const { x: wallX, y: wallY } = DODGE_BALL_BOUNDS;
  if (map) {
    const t = snowballStepBoundary(start, muzzle, end, firstStep, SNOW_SHOT_RADIUS, map);
    if (t !== Infinity) contacts.push({ t, priority: 0, kind: "wall" });
  } else {
    for (const [pos, speed, limit] of [
      [b.x, dx, wallX],
      [b.y, dy, wallY],
    ]) {
      if (speed && Math.abs(pos + speed) >= limit) {
        const edge = speed > 0 ? limit : -limit;
        const t = Math.ceil(((edge - pos) * 65536) / speed);
        if (t >= 0 && t <= 65536) contacts.push({ t, priority: 0, kind: "wall" });
      }
    }
  }
  if (db.state === "hostile-flight" || db.state === "friendly-pass")
    for (const path of paths) {
      const p = path.player,
        a = d.athletes[p.id];
      if (!living(s,p)) continue;
      if (db.state === "hostile-flight" && (snow ? p.id === db.passerId : p.team === db.attackingTeam))
        continue;
      if (
        db.state === "friendly-pass" &&
        (p.id !== db.passTarget || p.team !== db.receivingTeam)
      )
        continue;
      const relative = { x: dx - path.dx, y: dy - path.dy };
      if (db.state === "friendly-pass") {
        if (
          !occupied(s, p.id) &&
          !p.slideTicks &&
          !p.slideRecovery &&
          !p.staggerTicks &&
          s.tick >= a.downUntil &&
          s.tick >= a.collectAfter
        ) {
          const t = circleSweepCircle({ ...start, radius: 5 * F }, relative, {
            x: path.x,
            y: path.y,
            radius: 10 * F,
          });
          if (t !== null) contacts.push({ t, priority: 1, p, kind: "receive" });
        }
        continue;
      }
      if (!snowTeams(s) && !db.fireReturn && catchActive(s, p)) {
        const queryBallRadius =
          a.catchKind === "dive" ? 9 * F : DODGE.ballRadius;
        const radius =
          (a.catchKind === "dive" ? DODGE.diveReach : DODGE.catchReach) -
          queryBallRadius;
        const t = circleSweepCircle(
          { ...start, radius: queryBallRadius },
          relative,
          { x: path.x, y: path.y, radius },
        );
        if (t !== null) {
          const x = start.x + Math.round((dx * t) / 65536),
            y = start.y + Math.round((dy * t) / 65536);
          const pose = {
            ...p,
            x: path.x + Math.round((path.dx * t) / 65536),
            y: path.y + Math.round((path.dy * t) / 65536),
          };
          if (
            heightAt(t) <= 24 * F &&
            facesBall(pose, x, y, a.catchKind === "dive")
          )
            contacts.push({ t, priority: 1, p, kind: "catch" });
        }
      }
      const shot = { ...start, radius: snow ? SNOW_SHOT_RADIUS : DODGE.ballRadius };
      const body = { x: path.x, y: path.y, radius: DODGE.bodyRadius };
      const entry = circleSweepCircle(shot, relative, body);
      if (entry === null || (!snow && heightAt(entry) > 22 * F)) continue;
      const point = { x: start.x + Math.round(dx * entry / 65536), y: start.y + Math.round(dy * entry / 65536) };
      const shelter = map && a.ducking && b.z > SNOWBALL_DUCK_HEIGHT
        ? snowballShelterContact(point, { x: b.vx, y: b.vy }, length(point.x - db.lastX, point.y - db.lastY), undefined, map)
        : null;
      if (shelter) {
        contacts.push({ t: entry, priority: 1, coverId: shelter.id, shelterPoint: shelter.point, kind: "cover" });
      } else {
        const t = snow ? snowballBodyTime(entry, shot, relative, body, b.z, before, after, muzzleFraction,
          snowballBodyPosture(p, 0, a.ducking), sub, 4) : entry;
        if (t !== null) contacts.push({ t, priority: 2, p, kind: "body" });
      }
    }
  if (map) {
    const cover = snowballStepCover(start, muzzle, end, before, after, firstStep, map);
    if (cover) contacts.push({ t: cover.time, priority: 0, coverId: cover.id, kind: "cover" });
  }
  const contactKey = (c: typeof contacts[number]) => c.coverId ?? c.p?.id ?? c.kind;
  contacts.sort((a, b) => {
    const lhs = contactKey(a), rhs = contactKey(b);
    return a.t - b.t || a.priority - b.priority || (lhs < rhs ? -1 : lhs > rhs ? 1 : 0);
  });
  const contact = contacts[0];
  if (contact) {
    if (map && contact.kind === "wall") {
      Object.assign(b, clampSnowballPoint(snowballPointAt(start, { x: dx, y: dy }, contact.t), SNOW_SHOT_RADIUS, false, map));
    } else if (contact.kind === "cover") {
      const t = Math.max(0, contact.t - 1);
      b.x += Math.trunc((dx * t) / 65536);
      b.y += Math.trunc((dy * t) / 65536);
    } else {
      b.x += Math.round((dx * contact.t) / 65536);
      b.y += Math.round((dy * contact.t) / 65536);
    }
    if (snow) {
      const point = contact.kind === "wall" ? { x: b.x, y: b.y } : contact.shelterPoint ?? {
        x: start.x + Math.round(dx * contact.t / 65536),
        y: start.y + Math.round(dy * contact.t / 65536),
      };
      snowTeamSplat(s, point, contact.shelterPoint ? SNOWBALL_DUCK_HEIGHT : heightAt(contact.t),
        contact.kind, contact.coverId,
        contact.p?.immunityTicks || contact.p?.team === db.attackingTeam ? undefined : contact.p);
    }
    if (contact.kind === "catch" || contact.kind === "receive") {
      const p = contact.p!,
        passer = db.passerId,
        diving = d.athletes[contact.p!.id].catchKind === "dive";
      if (db.hitClaim !== null) return;
      db.hitClaim = p.id;
      hold(s, p, contact.kind === "catch");
      if (contact.kind === "receive") {
        d.athletes[p.id].passAssistUntil = s.tick + DODGE.assistTicks;
        ballEvent(s, "pass-complete", p, { passerId: passer });
      } else {
        // A ding in an earlier substep sets immunity before the end-of-tick decay.
        if (s.phase === "play" && p.immunityTicks !== DODGE.immunity)
          d.athletes[p.id].fireReturnUntil = s.tick + DODGE.fireReturnTicks;
        ballEvent(s, "dodge-catch", p, {
          throwId: db.throwId,
          diving,
          origin: d.athletes[p.id].catchOrigin,
        });
      }
    } else if (contact.kind === "body") {
      if (snow && contact.p!.team === db.attackingTeam) dead(s, db.receivingTeam);
      else ding(s, contact.p!);
    } else if (contact.kind === "cover") {
      dead(s, db.receivingTeam);
      b.vx = b.vy = 0;
    } else if (contact.kind === "floor") {
      dead(s, landingTeam(s, b.x));
      b.vx = Math.round(b.vx * 0.35);
      b.vy = Math.round(b.vy * 0.35);
    } else if (snow) {
      dead(s, db.receivingTeam);
    } else {
      if (db.state !== "dead-loose")
        dead(s, landingTeam(s, b.x));
      if (Math.abs(b.x) >= wallX - 1) b.vx = -Math.round(b.vx * 0.45);
      if (Math.abs(b.y) >= wallY - 1) b.vy = -Math.round(b.vy * 0.45);
      b.x = Math.max(-wallX, Math.min(wallX, b.x));
      b.y = Math.max(-wallY, Math.min(wallY, b.y));
    }
  } else {
    b.x += dx;
    b.y += dy;
  }
  if (snow && db.state === "hostile-flight" && sub === 3 && age >= flight) {
    snowTeamSplat(s, { x: b.x, y: b.y }, 0, "floor");
    dead(s, db.receivingTeam);
  } else if (!snow && db.state === "hostile-flight") {
    b.rz += b.vz;
    const dz = Math.trunc(b.rz / 240);
    b.rz -= dz * 240;
    b.z += dz;
    b.vz -= Math.round((150 * F) / 240);
    if (b.z <= DODGE.ballRadius) {
      dead(s, landingTeam(s, b.x));
      b.vx = Math.round(b.vx * 0.35);
      b.vy = Math.round(b.vy * 0.35);
    }
  } else if (db.state === "friendly-pass") {
    if (!s.players.some((p) => p.id === db.passTarget && living(s, p))) {
      dead(s, db.receivingTeam);
    }
  }
  if (!snowTeams(s) && db.state === "dead-loose") {
    b.z = b.vz = b.rz = 0;
    const side = landingTeam(s, b.x);
    const candidates = s.players
      .filter(
        (p) =>
          living(s, p) &&
          !occupied(s, p.id) &&
          s.phase === "play" &&
          p.team === side &&
          !p.slideTicks &&
          !p.staggerTicks &&
          s.tick >= d.athletes[p.id].downUntil &&
          s.tick >= d.athletes[p.id].collectAfter &&
          length(p.x - b.x, p.y - b.y) <= 17 * F,
      )
      .sort(
        (a, b) =>
          length(a.x - s.ball.x, a.y - s.ball.y) -
            length(b.x - s.ball.x, b.y - s.ball.y) ||
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
    if (candidates.length) hold(s, candidates[0]);
  }
}
/** A throw and side-local roster slot identify one immutable bot decision.
 * Separate seeded owners keep this independent of tick cadence and other bots.
 * Mirroring the court preserves response delay/choice and reverses aim error. */
export function dodgeAIResponse(seed: number, throwId: number, slot: number) {
  const owner = new DeterministicRandom([
    {
      owner: "cryptball",
      name: "dodge-response",
      seed: deriveRandomSeed(seed, `dodge.throw-${throwId}.slot-${slot}`),
    },
  ]);
  return {
    catch: owner.drawInteger("cryptball", "dodge-response", 100) < 55,
    reactionTicks: 10 + owner.drawInteger("cryptball", "dodge-response", 10),
    aimError: owner.drawInteger("cryptball", "dodge-response", 11) - 5,
    dive: owner.drawInteger("cryptball", "dodge-response", 5) === 0,
  };
}
function fireDodgeTarget(p: Player, ball: DodgeBall["physical"], distance = 32 * F, map?: CompiledSnowballMap) {
  const sideways = normalized(-ball.vy, ball.vx);
  const minX = p.team === 0 ? -159 * F : DODGE.halfStrip;
  const maxX = p.team === 0 ? -DODGE.halfStrip : 159 * F;
  const target = (sign: number) => {
    const x = p.x + sign * sideways.x * distance;
    const y = p.y + sign * sideways.y * distance;
    return map ? clampSnowballPoint({ x: Math.round(x), y: Math.round(y) }, SNOW_BODY_RADIUS, false, map) : {
      x: Math.max(minX, Math.min(maxX, x)),
      y: Math.max(-89 * F, Math.min(89 * F, y)),
    };
  };
  const a = target(1), b = target(-1);
  // Prefer room to move laterally, breaking ties toward the wider side of the flight path.
  const aRoom = (a.x - p.x) * sideways.x + (a.y - p.y) * sideways.y;
  const bRoom = (p.x - b.x) * sideways.x + (p.y - b.y) * sideways.y;
  const offset = (p.x - ball.x) * sideways.x + (p.y - ball.y) * sideways.y;
  const preferA = aRoom > bRoom ||
    (aRoom === bRoom && (offset > 0 || (offset === 0 && sideways.y > 0)));
  return preferA ? a : b;
}
function snowTeamThreat(s: State, p: Player, map: CompiledSnowballMap) {
  let best: { ball: DodgeBall; ticks: number; shelter: boolean } | undefined;
  for (const ball of s.dodge!.balls) {
    if (ball.mode.state !== "hostile-flight" || ball.mode.attackingTeam === p.team) continue;
    const { releaseTick, lastX, lastY } = ball.mode;
    const flight = teamSnowballFlight(ball.physical, s.tick - 1 - releaseTick, { x: lastX, y: lastY });
    const threat = snowballThreat(flight, p, 16, 18 * F, s.dodge!.athletes[p.id].ducking, map);
    if (!threat || p.immunityTicks > threat.ticks) continue;
    if (!best || threat.ticks < best.ticks) best = { ball, ...threat };
  }
  return best;
}
function snowTeamAI(s: State, humans: Map<string, CommandFrame>) {
  const map = resolveSnowballMap(s.snowballMap);
  const modular = map.routing === "modular";
  const d = s.dodge!;
  const out = new Map<string, SnowballCommand>();
  const teams = ([0, 1] as const).map(team => s.players
    .filter(p => p.team === team && living(s, p))
    .sort((p, q) => rosterSlot(s, p) - rosterSlot(s, q)));
  for (const p of s.players) {
    const a = d.athletes[p.id];
    if (humans.has(p.id) || !a.lives || s.tick < a.downUntil) continue;
    const rivals = teams[1 - p.team];
    const trial = s.snowballConcealment;
    const targets = trial ? observeSnowballOpponents(s, p, rivals, map) : rivals;
    if (p.traverse) continue;
    const slot = rosterSlot(s, p);
    const held = occupied(s, p.id);
    const preferred = slot % Math.max(1, targets.length);
    const charge = slot % 2 ? SNOWBALL_CHARGE_TICKS : 10 + slot * 3;
    // Concealment cannot use the match-wide serial, which includes unseen throws.
    // Refresh the error every two seconds, anchoring it during a continuous windup.
    const aimTick = p.charging ? s.tick - p.chargeTicks - 1 : s.tick;
    const aimKey = trial ? Math.floor(aimTick / (2 * RULES.hz)) : d.throwSerial ?? 0;
    const attack = dodgeAIResponse(d.aiSeed, aimKey, slot);
    const heading = (q: Player) =>
      (aimHeading(q.x - p.x, q.y - p.y) + (p.team === 0 ? attack.aimError : -attack.aimError) + 256) % 256;
    // The attack branch stands to release. Shelter commands hold the charge.
    const allies = held ? teams[p.team].filter(q => q !== p)
      .map(q => ({ ...q, ducking: d.athletes[q.id].ducking })) : [];
    const inRange = (q: Player) => length(q.x - p.x, q.y - p.y) < 178 * F &&
      snowballAttack(p, q, heading(q), Math.max(charge, p.chargeTicks), SNOWBALL_STANDING_HEIGHT,
        !!d.athletes[q.id].ducking, true, allies, map);
    // Cycle through the opposing roster from this seat to spread initial pressure.
    const roster = targets.slice(preferred).concat(targets.slice(0, preferred));
    const open = held ? roster.find(q => !q.immunityTicks && inRange(q)) ?? roster.find(inRange) : undefined;
    const opponent = open ?? roster.find(q => !q.immunityTicks) ?? roster[0];
    const chase = opponent ?? lastSeenSnowballOpponent(s, p);
    let destination: { x: number; y: number } = p;
    if (held && !open) {
      destination = chase ?? (trial && d.subphase !== "settling"
        ? snowballSearchGoal(map, s.tick, p.team * 4 + slot) : p);
    }
    const c: SnowballCommand = { aim: opponent ? heading(opponent) : p.heading };
    const threat = snowTeamThreat(s, p, map);
    // A threatening trajectory is actionable even when its thrower is hidden.
    // D bases the reaction delay on the flight's age and the observer's seat.
    const response = threat && dodgeAIResponse(d.aiSeed,
      trial ? threat.ball.mode.releaseTick : threat.ball.mode.throwId, slot);
    if (threat && response &&
      (a.aiThrowId === threat.ball.mode.throwId || s.tick - threat.ball.mode.releaseTick >= response.reactionTicks)) {
      a.aiThrowId = threat.ball.mode.throwId;
      if (threat.shelter) {
        c.duckHeld = true;
        destination = p;
      } else {
        c.slide = !a.pendingThrow && canSnowballDive(p, s.tick);
        destination = fireDodgeTarget(p, threat.ball.physical, c.slide ? SNOWBALL_DIVE_DISTANCE : undefined, map);
      }
      if (p.charging) c.strikeHeld = true;
    } else if (p.charging && !open) {
      c.cancel = true;
    } else if (held && open && !a.needsRelease && !a.pendingThrow && d.subphase !== "settling") {
      if (p.charging) {
        c.strikeHeld = p.chargeTicks + 1 < charge;
        c.strikeReleased = !c.strikeHeld;
      } else if (!a.primaryHeld && !p.staggerTicks && !p.slideTicks && !p.slideRecovery && s.tick >= p.actionReady) {
        c.strikePressed = c.strikeHeld = true;
      }
    }
    if (!held && !threat && !a.packUntil && !p.slideTicks &&
      !p.slideRecovery && !p.staggerTicks && d.subphase !== "settling") c.pack = true;
    // An empty hand is a chance to break contact before stopping to pack.
    // Only spend the dive if the landing buys real space from the closest rival.
    if (c.pack && targets.length && canSnowballDive(p, s.tick)) {
      const range = (q: Player, y = p.y) => length(q.x - p.x, q.y - y);
      const nearest = targets.reduce((a, b) => range(a) <= range(b) ? a : b);
      const moveY = Math.sign(p.y - nearest.y);
      const path = snowballTraversal(p, 0, moveY, map);
      const distance = range(nearest);
      if (path && distance < 155 * F && targets.every(q => range(q, path.endY) > distance + 10 * F)) {
        out.set(p.id, { moveY, slide: true });
        continue;
      }
    }
    const canRouteVault = !a.pendingThrow && !threat && !c.cancel && d.subphase !== "settling";
    const steering: SnowballCommand | null | undefined = canRouteVault
      ? modular
        ? snowballModularBotSteering(p, destination, s.tick, map)
        : snowballTraversalShortcut(p, destination, s.tick, map)
      : undefined;
    if (steering?.slide) {
      out.set(p.id, { ...c, ...steering });
      continue;
    }
    const routeWaypoint = steering?.waypoint ?? routeSnowball(p, destination, map);
    const waypoint = map.openings.some(door => door.id === "lodge/west-door") && canRouteVault && held && chase &&
      !open && !p.slideTicks && !p.slideRecovery && !p.staggerTicks
      ? lodgeTeamWaypoint(p, routeWaypoint, chase, teams[p.team], targets, map, from => {
        if (!opponent) return false;
        const aim = aimHeading(opponent.x - from.x, opponent.y - from.y);
        const direction = (aim + (p.team === 0 ? attack.aimError : -attack.aimError) + 256) % 256;
        return length(opponent.x - from.x, opponent.y - from.y) < 178 * F &&
          snowballAttack(from, opponent, direction, charge, SNOWBALL_STANDING_HEIGHT,
            !!d.athletes[opponent.id].ducking, true, allies, map);
      })
      : routeWaypoint;
    const n = normalized(waypoint.x - p.x, waypoint.y - p.y);
    const cutoff = modular ? 0 : 3 * F;
    c.moveX = Math.abs(waypoint.x - p.x) > cutoff ? n.x : 0;
    c.moveY = Math.abs(waypoint.y - p.y) > cutoff ? n.y : 0;
    if (modular && !c.cancel) c.waypoint = waypoint;
    if (c.slide && threat) {
      // A route around cover can turn back toward the shot. Commit only if
      // the actual launch heading has a clear, predominantly lateral escape.
      const vector = headingVector(aimHeading(c.moveX, c.moveY));
      const dx = Math.round(vector.x * SNOWBALL_DIVE_DISTANCE / 65536);
      const dy = Math.round(vector.y * SNOWBALL_DIVE_DISTANCE / 65536);
      const { vx, vy } = threat.ball.physical;
      c.slide = c.moveX * c.moveX + c.moveY * c.moveY > SNOWBALL_DEAD_ZONE ** 2 &&
        Math.abs(dx * vy - dy * vx) > Math.abs(dx * vx + dy * vy) &&
        snowballContains({ x: p.x + dx, y: p.y + dy }, SNOW_BODY_RADIUS, false, map) &&
        !coverContact(p, { x: dx, y: dy }, 0, SNOW_BODY_RADIUS, 0, map);
      if (c.slide) delete c.strikeHeld;
    }
    out.set(p.id, c);
  }
  return out;
}
export function dodgeAI(
  s: State,
  humans: Map<string, CommandFrame>,
): Map<string, SnowballCommand> {
  if (snowTeams(s)) return s.dodge!.humanOnly ? new Map() : snowTeamAI(s, humans);
  const out = new Map<string, CommandFrame>(),
    d = s.dodge!;
  for (const p of s.players) {
    if (humans.has(p.id) || !living(s, p) || s.tick < d.athletes[p.id].downUntil) continue;
    const selected = d.balls.filter(b => !b.retired).sort((a,b) => {
      const rank = (b: DodgeBall) => b.mode.holderId === p.id ? -1e9 :
        b.mode.state === "hostile-flight" && b.mode.attackingTeam !== p.team ? -1e8 + length(b.physical.x-p.x,b.physical.y-p.y) :
        (b.mode.passTarget === p.id ||
          (b.mode.state === "dead-loose" && (b.physical.x < 0 ? 0 : 1) === p.team)) ?
          length(b.physical.x-p.x,b.physical.y-p.y) : 1e9;
      return rank(a)-rank(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    })[0];
    bind(s, selected);
    const db = d.ball;
    const a = d.athletes[p.id],
      holder = db.holderId === p.id,
      slot = rosterSlot(s, p),
      response = dodgeAIResponse(d.aiSeed, db.throwId, slot);
    const side = p.team === 0 ? -1 : 1;
    let x = side * 76 * F,
      y = (slot ? 37 : -37) * F;
    let c: CommandFrame = {};
    if (holder) {
      const targets = s.players
        .filter((q) => q.team !== p.team && living(s, q))
        .sort(
          (a, b) =>
            length(a.x - p.x, a.y - p.y) - length(b.x - p.x, b.y - p.y) ||
            (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        );
      const target = targets[(db.throwId + Number(p.id.slice(-1))) % Math.max(1, targets.length)];
      x = p.team === 0 ? -42 * F : 42 * F;
      y = (slot ? 1 : -1) * 28 * F;
      c.aim = target
        ? (aimHeading(target.x - p.x, target.y - p.y) +
            (p.team === 0 ? response.aimError : -response.aimError) +
            256) %
          256
        : p.heading;
      const wait = s.tick - db.releaseTick;
      if (wait > 18 && !a.needsRelease && !a.pendingThrow) {
        if (!p.charging) c.strikePressed = true;
        // A lone opponent must still face deliberate powered-shot pressure.
        const duel = s.players.filter(q => living(s, q)).length === 2;
        const chargeTarget = duel && db.throwId % 3 !== 1 ? DODGE.chargeTicks : 14 + (db.throwId % 17);
        c.strikeHeld = p.chargeTicks < chargeTarget;
        if (p.charging && !c.strikeHeld) c.strikeReleased = true;
        const mate = s.players.find(
          (q) => q.team === p.team && q.id !== p.id && living(s, q),
        );
        if (
          mate &&
          !occupied(s, mate.id) &&
          !p.charging &&
          db.throwId % 4 === 1 &&
          d.possessionDeadline - s.tick > 90 &&
          s.tick >= a.fireReturnUntil &&
          s.tick > a.passAssistUntil
        ) {
          c = { pass: true, aim: c.aim };
        }
      }
    } else if (
      db.state === "dead-loose" ||
      db.state === "reset" ||
      (db.state === "friendly-pass" && db.passTarget === p.id)
    ) {
      if (p.team === landingTeam(s, s.ball.x) || db.passTarget === p.id) {
        const mates = s.players
          .filter((q) => q.team === p.team && living(s, q) && !occupied(s, q.id))
          .sort(
            (a, b) =>
              length(a.x - s.ball.x, a.y - s.ball.y) -
              length(b.x - s.ball.x, b.y - s.ball.y),
          );
        if (mates[0] === p || db.passTarget === p.id) {
          x = s.ball.x;
          y = s.ball.y;
        }
      }
    } else if (db.state === "hostile-flight" && p.team !== db.attackingTeam && !db.fireReturn) {
      c.aim = aimHeading(s.ball.x - p.x, s.ball.y - p.y);
      const dist = length(s.ball.x - p.x, s.ball.y - p.y);
      // One deliberate response per live throw, after a bounded reaction delay.
      // Global athlete IDs cannot skew one side's observation clock.
      if (
        response.catch &&
        a.aiThrowId !== db.throwId &&
        s.tick - db.releaseTick >= response.reactionTicks &&
        dist <
          DODGE.catchReach + Math.round(length(s.ball.vx, s.ball.vy) / 10) &&
        s.tick >= a.catchReady
      ) {
        a.aiThrowId = db.throwId;
        if (!db.powered && dist < 38 * F && s.tick >= p.slideReady && response.dive)
          c.slide = true;
        else {
          c.strikePressed = true;
          c.strikeHeld = true;
        }
      }
      if (dist < 45 * F && s.tick < a.catchReady && !catchActive(s, p)) {
        y = p.y + (s.ball.vy >= 0 ? -30 : 30) * F;
        c.dash = !p.dashCooldown;
      }
    }
    const threat = d.balls.filter(b => !b.retired && b.mode.state === "hostile-flight" && b.mode.attackingTeam !== p.team)
      .sort((a,b) => length(a.physical.x-p.x,a.physical.y-p.y)-length(b.physical.x-p.x,b.physical.y-p.y))[0];
    if (threat?.mode.fireReturn &&
        s.tick - threat.mode.releaseTick >= dodgeAIResponse(d.aiSeed, threat.mode.throwId, slot).reactionTicks &&
        length(threat.physical.x - p.x, threat.physical.y - p.y) < 55 * F) {
      ({ x, y } = fireDodgeTarget(p, threat.physical));
      if (!holder) {
        c.aim = aimHeading(x - p.x, y - p.y);
        c.dash = !p.dashCooldown && (x !== p.x || y !== p.y);
      }
    } else if (holder && threat && !threat.mode.fireReturn && s.tick-threat.mode.releaseTick >= response.reactionTicks && length(threat.physical.x-p.x,threat.physical.y-p.y)<55*F) {
      y=p.y+(threat.physical.vy >= 0 ? -30 : 30)*F;
      c.dash = !p.dashCooldown;
    }
    // Route around a teammate instead of pushing indefinitely into their body.
    const blocker = s.players.find(q => q.id !== p.id && q.team === p.team && living(s,q) &&
      length(q.x-p.x,q.y-p.y) < 22*F && (q.x-p.x)*(x-p.x)+(q.y-p.y)*(y-p.y)>0);
    if (blocker) {
      const lane = slot % 2 ? 1 : -1;
      y = Math.max(-78*F, Math.min(78*F, blocker.y + lane * 26 * F));
    }
    const n = normalized(x - p.x, y - p.y);
    c.moveX = Math.abs(x - p.x) > 3 * F ? n.x : 0;
    c.moveY = Math.abs(y - p.y) > 3 * F ? n.y : 0;
    out.set(p.id, c);
  }
  primary(s);
  return out;
}
export function stepDodge(
  s: State,
  humans: Map<string, CommandFrame>,
  _rng: DeterministicRandom,
) {
  const d = s.dodge!;
  const snow = snowTeams(s);
  const map = snow ? resolveSnowballMap(s.snowballMap) : undefined;
  if (snow) {
    advanceSnowTeamProtection(s);
    for (const p of s.players) p.staggerTicks = Math.max(0, p.staggerTicks - 1);
  }
  const botCommands = d.humanOnly ? undefined : dodgeAI(s, humans);
  let fakes: Map<Player, CommandFrame> | undefined;
  for (const p of s.players) {
    const a = d.athletes[p.id];
    if (s.tick >= a.fireReturnUntil) a.fireReturnUntil = 0;
    if (a.downUntil && s.tick >= a.downUntil) {
      a.downUntil = 0;
      a.downHeading = 0;
    }
    const b = d.balls.find(b => !b.retired && b.mode.holderId === p.id) ?? d.balls[0];
    if (b) bind(s, b);
    const human = humans.get(p.id);
    const c = human ?? botCommands?.get(p.id) ?? {};
    if (input(s, p, c, !human, map)) (fakes ??= new Map()).set(p, c);
    if (b) save(s, b);
  }
  for (let sub = 0; sub < 4 && s.phase === "play"; sub++) {
    const paths = movement(s, sub, map, botCommands);
    for (const b of d.balls) {
      if (s.phase !== "play") break;
      if (b.retired || (snow && b.mode.state === "dead-loose")) continue;
      bind(s, b);
      ballStep(s, paths, sub);
      save(s, b);
    }
  }
  if (snow) {
    d.balls = d.balls.filter(b => b.mode.state === "hostile-flight" ||
      (b.mode.state === "held" && d.athletes[b.mode.holderId!].lives));
  }
  // A final hit can follow the held ball's last substep or end sudden death.
  for (const b of d.balls) {
    if (!b.mode.holderId || d.athletes[b.mode.holderId].lives) continue;
    bind(s, b);
    dead(s, b.mode.receivingTeam);
    save(s, b);
  }
  primary(s);
  for (const p of s.players) {
    if (snow) {
      if (advanceSnowballDive(p)) ballEvent(s, "slide-recover", p);
      if (p.charging && p.slideTicks && !snowballComboOpen(p)) {
        p.charging = false;
        p.chargeTicks = 0;
        delete p.chargeOrigin;
      }
    } else if (p.slideTicks) {
      p.slideTicks--;
      if (!p.slideTicks) {
        p.slideRecovery = DODGE.diveRecovery + 1;
        ballEvent(s, "slide-recover", p);
      }
    }
    if (!snow) p.slideRecovery = Math.max(0, p.slideRecovery - 1);
    p.dashTicks = Math.max(0, p.dashTicks - 1);
    p.dashCooldown = Math.max(0, p.dashCooldown - 1);
    if (!snow) {
      p.staggerTicks = Math.max(0, p.staggerTicks - 1);
      p.immunityTicks = Math.max(0, p.immunityTicks - 1);
    }
    if (d.athletes[p.id].catchKind && s.tick >= d.athletes[p.id].catchReady)
      d.athletes[p.id].catchKind = null;
  }
  if (s.phase !== "play") return;
  const westAlive = s.players.some(p => p.team === 0 && living(s, p));
  const eastAlive = s.players.some(p => p.team === 1 && living(s, p));
  if (!westAlive || !eastAlive) {
    finishRound(s, snow && !westAlive && !eastAlive ? "draw" : westAlive ? 0 : 1);
    return;
  }
  if (snow) {
    if (fakes) for (const p of fakes.keys()) {
      if (p.charging && occupied(s, p.id)) abandonSnowballCharge(p, s.tick);
      else fakes.delete(p);
    }
    for (const record of d.balls) {
      if (record.mode.state !== "held") continue;
      const holder = s.players.find(p => p.id === record.mode.holderId)!;
      bind(s, record);
      releasePendingThrow(s, holder);
      // A landing, recovery or hit may change stance after the last movement substep.
      if (record.mode.state === "held" && s.ball.z !== snowTeamHeldHeight(holder, d.athletes[holder.id].ducking))
        socket(s, holder);
      save(s, record);
    }
    d.balls = d.balls.filter(record => record.mode.state !== "dead-loose");
    for (const p of s.players) {
      const until = d.athletes[p.id].packUntil;
      if (until && s.tick >= until) {
        d.athletes[p.id].packUntil = 0;
        if (packSnowball(s, p)) event(s, "snowball-ready", p);
      }
    }
    primary(s);
  }
  if (!snow) {
    for (const record of d.balls) {
      if (record.retired) continue;
      bind(s,record);
      const b = d.ball;
      if (b.state === "dead-loose") {
        const speed = length(s.ball.vx, s.ball.vy),
          next = Math.max(0, speed - (48 * F) / 60);
        if (speed) {
          s.ball.vx = Math.round((s.ball.vx * next) / speed);
          s.ball.vy = Math.round((s.ball.vy * next) / speed);
        }
        const unreachable =
          Math.abs(s.ball.x) < DODGE.halfStrip - 17 * F ||
          length(s.ball.x - b.lastX, s.ball.y - b.lastY) < F / 4;
        b.unreachableTicks = unreachable ? b.unreachableTicks + 1 : 0;
        b.lastX = s.ball.x;
        b.lastY = s.ball.y;
        if (b.unreachableTicks >= DODGE.stuckTicks) {
          const side = landingTeam(s, s.ball.x);
          restart(s, side, true);
          ballEvent(s, "dodge-reset", undefined, { team: side });
        }
      }
      if (
        d.possessionTeam !== null &&
        s.tick >= d.possessionDeadline - DODGE.warningTicks &&
        b.state !== "hostile-flight"
      ) {
        if (!d.transferAt) {
          d.transferAt = d.possessionDeadline;
          ballEvent(s, "dodge-possession-warning", undefined, {
            team: d.possessionTeam,
          });
        }
        if (s.tick >= d.transferAt) restart(s, d.possessionTeam === 0 ? 1 : 0);
      }
      save(s,record);
    }
    const oneEach = ([0,1] as const).every(team => s.players.filter(p => p.team === team && living(s,p)).length === 1);
    if (oneEach && d.balls.filter(b => !b.retired).length > 1) {
      const retire = d.balls.find(b => !b.retired && (b.mode.state === "dead-loose" || b.mode.state === "reset"));
      if (retire) { retire.retired = true; bind(s,retire); ballEvent(s,"dodge-ball-retired"); }
    }
  }
  if (!snow) primary(s);
  if (s.mode !== "practice") advanceDodgeClock(s);
  if (s.phase === "play" && fakes) {
    for (const [p, c] of fakes) event(s, "snowball-fake", p, { heading: p.heading, origin: c.origin });
  }
}

function advanceDodgeClock(s: State) {
  const d = s.dodge!;
  const snow = snowTeams(s);
  const hostile = () => d.balls.some(b => !b.retired && b.mode.state === "hostile-flight");
  if (d.subphase === "live") {
    s.remainingTicks = Math.max(0, s.remainingTicks - 1);
    if (!s.remainingTicks) {
      d.subphase = "settling";
      d.settleTicks = hostile() ? DODGE.settleTicks : 0;
      if (snow) for (const p of s.players) {
        p.charging = false;
        p.chargeTicks = 0;
        d.athletes[p.id].pendingThrow = null;
        d.athletes[p.id].packUntil = 0;
      }
    }
  }
  if (d.subphase === "settling") {
    if (hostile() && d.settleTicks > 0) d.settleTicks--;
    else {
      if (snow) d.balls = d.balls.filter(b => b.mode.state === "held");
      else for (const record of d.balls) if (record.mode.state === "hostile-flight") { bind(s,record); dead(s, record.mode.receivingTeam); save(s,record); }
      primary(s);
      const winner = compare(s);
      if (winner !== null) finishRound(s, winner);
      else {
        d.subphase = "sudden-death";
        d.suddenDeathTicks = DODGE.suddenDeathTicks;
        s.overtime = true;
        ballEvent(s, "overtime");
      }
    }
  } else if (d.subphase === "sudden-death") {
    d.suddenDeathTicks--;
    s.remainingTicks = d.suddenDeathTicks;
    if (!d.suddenDeathTicks) finishRound(s, "draw");
  }
}

/** Strict bounded mode state, including lifecycle consistency and legal restores. */
function validateSingleDodgeState(s: State, legacyClearing = false, map?: CompiledSnowballMap) {
  const d = s.dodge;
  if (!usesDodgeRules(s.sportId)) {
    if (d !== null) throw Error("Dodge state belongs to Crypt Dodge");
    return;
  }
  const snow = !!map;
  const integer = (n: unknown, min: number, max: number) => {
    if (!Number.isSafeInteger(n) || (n as number) < min || (n as number) > max)
      throw Error("Invalid Dodge integer");
  };
  const keys = (v: object, k: string, optional: string[] = []) => {
    if (
      !v ||
      typeof v !== "object" ||
      Array.isArray(v) ||
      Object.keys(v)
        .filter((key) => !optional.includes(key))
        .sort()
        .join(",") !== k.split(",").sort().join(",")
    )
      throw Error("Invalid Dodge fields");
  };
  const origin = (o: CommandOrigin | undefined) => {
    if (
      o !== undefined &&
      (!o ||
        Object.keys(o).sort().join(",") !==
          "epoch,generation,participantId,seq" ||
        !Number.isSafeInteger(o.epoch) ||
        o.epoch < 0 ||
        !Number.isSafeInteger(o.generation) ||
        o.generation < 0 ||
        !Number.isSafeInteger(o.seq) ||
        o.seq < 0 ||
        typeof o.participantId !== "string" ||
        !o.participantId ||
        o.participantId.length > 96)
    )
      throw Error("Invalid Dodge origin");
  };
  if (
    !d ||
    d.kind !== "crypt-dodge" ||
    !["countdown", "live", "settling", "sudden-death", "round-end"].includes(
      d.subphase,
    ) ||
    ![0, 1].includes(d.openingTeam) ||
    ![0, 1, "draw", null].includes(d.roundWinner) ||
    ![0, 1, null].includes(d.possessionTeam)
  )
    throw Error("Invalid Dodge state");
  keys(
    d,
    "kind,aiSeed,subphase,round,openingTeam,roundWinner,drawnRounds,suddenDeathTicks,settleTicks,athletes,balls,ball,possessionTeam,possessionDeadline,transferAt" +
      (snow ? ",throwSerial" : "") + (snow && d.humanOnly === true ? ",humanOnly" : ""),
  );
  integer(d.aiSeed, 0, 4294967295);
  integer(d.round, 1, 10000);
  integer(d.drawnRounds, 0, 10000);
  integer(d.suddenDeathTicks, 0, 1800);
  integer(d.settleTicks, 0, 120);
  integer(d.possessionDeadline, 0, 10000100);
  integer(d.transferAt, 0, 10000100);
  if (snow) {
    integer(d.throwSerial, 0, 8 * s.tick);
    if (d.possessionTeam !== null || d.possessionDeadline !== 0 || d.transferAt !== 0)
      throw Error("Snowball has no possession clock");
  }
  keys(d.athletes, s.players.map((p) => p.id).join(","));
  for (const p of s.players) {
    const a = d.athletes[p.id];
    keys(
      a,
      "lives,aiThrowId,catchStart,catchKind,catchReady,primaryHeld,needsRelease,collectAfter,passAssistUntil,fireReturnUntil,downUntil,downHeading,pendingThrow" + (snow ? ",packUntil,ducking" : ""),
      ["catchOrigin"],
    );
    origin(a.catchOrigin);
    integer(a.lives, 0, 3);
    integer(a.aiThrowId, -1, snow ? d.throwSerial! : Math.max(...d.balls.map(b => b.mode.throwId)));
    if (map) {
      integer(a.packUntil, 0, s.tick + SNOWBALL_GATHER_TICKS);
      integer(p.immunityTicks, 0, SNOWBALL_IMMUNITY_TICKS);
      integer(p.staggerTicks, 0, SNOWBALL_RECOVERY_TICKS);
      const held = occupied(s, p.id);
      if (
        typeof a.ducking !== "boolean" || p.dashTicks || p.dashCooldown ||
        !validSnowballTraversal(p, map) || !validSnowballDiveTiming(p, s.tick, map) ||
        ((p.slideTicks || p.slideRecovery) && (s.phase !== "play" || !a.lives || (!p.traverse && p.staggerTicks))) ||
        (p.staggerTicks && !p.traverse && (p.vx || p.vy)) ||
        (a.ducking && (!a.lives || p.slideTicks || p.slideRecovery || p.staggerTicks)) ||
        a.collectAfter !== 0 || a.passAssistUntil !== 0 ||
        a.catchKind !== null || a.catchStart !== -1 || a.catchReady !== 0 || a.catchOrigin !== undefined ||
        a.needsRelease || a.fireReturnUntil || a.downUntil || a.downHeading ||
        (a.packUntil && (a.packUntil <= s.tick || !a.lives || held ||
          a.ducking || p.slideTicks || p.slideRecovery || p.staggerTicks || p.vx || p.vy ||
          (d.subphase !== "live" && d.subphase !== "sudden-death"))) ||
        ((a.pendingThrow || p.charging) && (!held || p.traverse || p.slideRecovery || p.staggerTicks ||
          d.subphase === "settling" || d.subphase === "round-end")) ||
        (p.charging && (a.pendingThrow !== null ||
          (p.slideTicks && (!snowballComboOpen(p) || p.chargeTicks > SNOWBALL_COMBO_CAP))))
      ) throw Error("Invalid Snowball athlete supply");
    }
    integer(a.catchStart, -1, s.tick);
    integer(a.catchReady, 0, 10000100);
    integer(a.collectAfter, 0, 10000100);
    integer(a.passAssistUntil, 0, 10000100);
    integer(a.fireReturnUntil, 0, s.tick + DODGE.fireReturnTicks);
    integer(a.downUntil, 0, s.tick + DODGE_DOWN_TICKS);
    integer(a.downHeading, 0, 255);
    if (
      (a.fireReturnUntil && (a.fireReturnUntil <= s.tick || !a.lives || !occupied(s, p.id))) ||
      (a.downUntil && (a.downUntil <= s.tick || !a.lives || a.fireReturnUntil))
    ) {
      throw Error("Invalid Dodge recovery state");
    }
    if (
      ![null, "standing", "dive"].includes(a.catchKind) ||
      typeof a.primaryHeld !== "boolean" ||
      typeof a.needsRelease !== "boolean"
    )
      throw Error("Invalid Dodge catch");
    if (map) {
      if (p.traverse ? !snowballContains(p, SNOW_BODY_RADIUS, false, map) : !snowballCanStandInMap(p, map))
        throw Error("Invalid Snowball athlete position");
    } else {
      if (p.team === 0 ? p.x > -DODGE.halfStrip : p.x < DODGE.halfStrip)
        throw Error("Dodge athlete crossed center");
      if (Math.abs(p.x) > 159 * F || Math.abs(p.y) > 89 * F)
        throw Error("Dodge athlete outside court");
    }
    if (a.pendingThrow) {
      keys(a.pendingThrow, snow ? "releaseTick,heading,charge,height" : "releaseTick,heading,charge", ["origin"]);
      integer(a.pendingThrow.releaseTick, s.tick, 10000100);
      integer(a.pendingThrow.heading, 0, 255);
      integer(a.pendingThrow.charge, 0, 30);
      if (snow) {
        const elapsed = s.tick + SNOWBALL_THROW_TICKS - a.pendingThrow.releaseTick;
        if (elapsed < 0 || elapsed >= SNOWBALL_THROW_TICKS || (p.slideTicks
          ? !validSnowballComboTell(p, elapsed, a.pendingThrow.height, a.pendingThrow.charge)
          : a.pendingThrow.height !== SNOWBALL_DUCK_HEIGHT && a.pendingThrow.height !== SNOWBALL_STANDING_HEIGHT))
          throw Error("Invalid Snowball release timing or height");
      }
      origin(a.pendingThrow.origin);
    }
  }
  if (s.specials.some((t) => t.active)) throw Error("Dodge specials disabled");
  if (s.score.some((n) => n > 2)) throw Error("Invalid Dodge rounds");
  if (snow) return;
  const b = d.ball;
  keys(
    b,
    "powered,fireReturn,state,holderId,attackingTeam,throwId,releaseTick,hitClaim,receivingTeam,passTarget,passerId,unreachableTicks,lastX,lastY",
    ["origin"],
  );
  origin(b.origin);
  if (
    ![
      "held",
      "friendly-pass",
      "hostile-flight",
      "dead-loose",
      "reset",
    ].includes(b.state) ||
    ![0, 1, null].includes(b.attackingTeam) ||
    ![0, 1].includes(b.receivingTeam)
  )
    throw Error("Invalid Dodge ball");
  for (const id of [b.holderId, b.hitClaim, b.passTarget, b.passerId])
    if (id !== null && !s.players.some((p) => p.id === id))
      throw Error("Invalid Dodge reference");
  integer(b.throwId, 0, 10000000);
  integer(b.releaseTick, 0, s.tick);
  integer(b.unreachableTicks, 0, 90);
  integer(b.lastX, -200000, 200000);
  integer(b.lastY, -200000, 200000);
  if (
    (b.state === "held") !== (b.holderId !== null) ||
    s.possessionId !== b.holderId ||
    (b.state === "hostile-flight") !== (b.attackingTeam !== null) ||
    (b.fireReturn && (b.state !== "hostile-flight" || d.subphase === "round-end"))
  )
    throw Error("Invalid Dodge ball lifecycle");
  if (
    b.holderId &&
    (!d.athletes[b.holderId].lives ||
      s.ball.lastTouch !== b.holderId ||
      s.ball.vx ||
      s.ball.vy ||
      s.ball.vz ||
      s.players.find((p) => p.id === b.holderId)!.team !== d.possessionTeam ||
      d.possessionTeam !== b.receivingTeam)
  )
    throw Error("Invalid Dodge holder");
  if (map) {
    if (!snowTeamBallInBounds(s.ball, legacyClearing && b.state === "held", map))
      throw Error("Dodge ball outside court");
  } else {
    const heldOverhang = b.state === "held" ? 12 * F : 0;
    if (Math.abs(s.ball.x) > DODGE_BALL_BOUNDS.x + heldOverhang ||
        Math.abs(s.ball.y) > DODGE_BALL_BOUNDS.y + heldOverhang)
      throw Error("Dodge ball outside court");
  }
  if (
    b.state === "friendly-pass" &&
    (!b.passTarget ||
      !b.passerId ||
      s.players.find((p) => p.id === b.passTarget)!.team !== b.receivingTeam ||
      s.players.find((p) => p.id === b.passerId)!.team !== b.receivingTeam ||
      b.passTarget === b.passerId)
  )
    throw Error("Invalid Dodge pass");
}

export function validateDodgeState(s: State, legacyClearing = false) {
  const d = s.dodge;
  if (!usesDodgeRules(s.sportId)) return validateSingleDodgeState(s);
  if (snowTeams(s)) return validateSnowTeamState(s, legacyClearing);
  if (!d || !Array.isArray(d.balls) || d.balls.length !== 2) throw Error("Invalid Dodge balls");
  if (JSON.stringify(d.ball) !== JSON.stringify(d.balls[0].mode) || JSON.stringify(s.ball) !== JSON.stringify(d.balls[0].physical) || s.possessionId !== d.balls[0].mode.holderId || d.possessionTeam !== d.balls[0].possessionTeam || d.possessionDeadline !== d.balls[0].possessionDeadline || d.transferAt !== d.balls[0].transferAt) throw Error("Invalid Dodge primary alias");
  const holders = new Set<string>();
  const maxSpeed = Math.round(DODGE.chargedSpeed * DODGE.fireSpeedMultiplier);
  for (const [i,b] of d.balls.entries()) {
    if (!b || Object.keys(b).sort().join(",") !== "id,mode,physical,possessionDeadline,possessionTeam,retired,transferAt" || b.id !== `dodge-${i}` || typeof b.retired !== "boolean" || typeof b.mode?.powered !== "boolean" || typeof b.mode.fireReturn !== "boolean") throw Error("Invalid Dodge ball identity");
    if (b.retired && !["dead-loose","reset"].includes(b.mode.state)) throw Error("Retired live Dodge ball");
    if (b.mode.holderId) { if (holders.has(b.mode.holderId)) throw Error("Duplicate Dodge holder"); holders.add(b.mode.holderId); }
    if (!b.physical || Object.keys(b.physical).sort().join(",") !== Object.keys(d.balls[0].physical).sort().join(",") || Object.values(b.physical).some(v => typeof v === "number" && (!Number.isSafeInteger(v) || Math.abs(v) > 100000000))) throw Error("Invalid Dodge physics");
    for (const key of ["x","y","z","vx","vy","vz","rx","ry","rz","dragCarry","passTick","bankBonusRemaining","powerExpires"] as const) {
      if (!Number.isSafeInteger(b.physical[key])) throw Error("Invalid Dodge physics number");
    }
    for (const key of ["lastTouch","passFrom","passTarget"] as const) {
      if (b.physical[key] !== null && !s.players.some(p => p.id === b.physical[key])) throw Error("Invalid Dodge physical reference");
    }
    for (const key of ["passTeam","powerTeam"] as const) if (![null,0,1].includes(b.physical[key])) throw Error("Invalid Dodge physical team");
    if (b.physical.z < 0 || b.physical.z > 36*F || Math.abs(b.physical.vx) > maxSpeed || Math.abs(b.physical.vy) > maxSpeed) throw Error("Invalid Dodge flight bounds");
    const candidate = { ...s, dodge: { ...d } };
    bind(candidate,b); validateSingleDodgeState(candidate);
  }
  if (d.balls.every(b => b.retired)) throw Error("No active Dodge ball");
  primary(s);
}

function sameKeys(a: object, b: object, optional?: string) {
  return a && typeof a === "object" && !Array.isArray(a) &&
    Object.keys(a).filter(key => key !== optional).sort().join(",") === Object.keys(b).sort().join(",");
}

function validateSnowTeamPrimary(s: State, d: CryptDodgeState) {
  const sameValues = (a: object, b: object) =>
    b && sameKeys(a, b) && Object.entries(b).every(([key, value]) =>
      JSON.stringify((a as Record<string, unknown>)[key]) === JSON.stringify(value));
  const main = d.balls[0] ?? snowRecord("");
  if (!sameValues(d.ball, main.mode) || !sameValues(s.ball, main.physical) ||
    s.possessionId !== main.mode.holderId) throw Error("Invalid Snowball primary alias");
}

function validateSnowTeamState(s: State, legacyClearing: boolean) {
  const map = resolveSnowballMap(s.snowballMap);
  if (!map.teams[s.players.length / 2]) throw Error("Unsupported Snowball roster for map");
  const d = s.dodge;
  if (!d || !Array.isArray(d.balls) || d.balls.length > SNOW_TEAM_BALL_LIMIT)
    throw Error("Invalid Snowball pool");
  const inactive = snowRecord("");
  const holders = new Set<string>();
  const throws = new Set<number>();
  const players = new Map(s.players.map(p => [p.id, p]));
  let slot = -1;
  for (const record of d.balls) {
    if (!sameKeys(record, inactive) || typeof record.id !== "string" ||
      record.id !== `dodge-${snowBallSlot(record)}` || !Number.isInteger(snowBallSlot(record)) ||
      snowBallSlot(record) <= slot || snowBallSlot(record) >= SNOW_TEAM_BALL_LIMIT ||
      record.retired !== false || record.possessionTeam !== null ||
      record.possessionDeadline !== 0 || record.transferAt !== 0)
      throw Error("Invalid Snowball record identity");
    slot = snowBallSlot(record);
    const { mode: b, physical: ball } = record;
    if (!sameKeys(b, inactive.mode, "origin") || !sameKeys(ball, inactive.physical) ||
      ![0, 1].includes(b.receivingTeam) ||
      !Number.isSafeInteger(b.throwId) || b.throwId < 0 || b.throwId > d.throwSerial! ||
      !Number.isSafeInteger(b.releaseTick) || b.releaseTick < 0 || b.releaseTick > s.tick ||
      b.powered !== false || b.fireReturn !== false ||
      b.passTarget !== null || b.unreachableTicks !== 0 ||
      !Number.isSafeInteger(b.lastX) || !Number.isSafeInteger(b.lastY) ||
      ball.lastTouch === null || !players.has(ball.lastTouch))
      throw Error("Invalid Snowball record fields");
    if (b.origin !== undefined &&
      (!b.origin || Object.keys(b.origin).sort().join(",") !== "epoch,generation,participantId,seq" ||
        [b.origin.epoch, b.origin.generation, b.origin.seq].some(n => !Number.isSafeInteger(n) || n < 0) ||
        typeof b.origin.participantId !== "string" || !b.origin.participantId || b.origin.participantId.length > 96))
      throw Error("Invalid Snowball throw origin");
    if (b.throwId) {
      if (throws.has(b.throwId)) throw Error("Duplicate Snowball throw");
      throws.add(b.throwId);
    }
    // Heading lookup and integer velocity rounding can add two fixed-point units.
    const maxSpeed = DODGE.chargedSpeed + 2;
    if (![ball.vx, ball.vy].every(n => Number.isSafeInteger(n) && Math.abs(n) <= maxSpeed))
      throw Error("Invalid Snowball physics");
    const charge = snowballChargeFromSpeed(ball.vx, ball.vy, 1);
    const duration = snowballFlightTicks(ball.z, charge);
    const lift = b.state === "hostile-flight" ? snowballHeightAt(ball.z, duration, s.tick - b.releaseTick) : ball.z;
    if (
      ball.passTick !== b.releaseTick || ball.passFrom !== null || ball.passTarget !== null ||
      ball.passTeam !== null || ball.dragCarry !== 0 || ball.powerTeam !== null ||
      ball.powerActionKey !== null || ball.bankBonusRemaining !== 0 || ball.powerExpires !== 0 ||
      [ball.x, ball.y, ball.z, ball.vz, ball.rx, ball.ry, ball.rz].some(n => !Number.isSafeInteger(n)) ||
      !snowTeamBallInBounds(ball, legacyClearing && b.state === "held", map) || ball.vz !== 0 || ball.rz !== 0 ||
      ball.vx * ball.vx + ball.vy * ball.vy > maxSpeed * maxSpeed ||
      Math.abs(ball.rx) >= 240 || Math.abs(ball.ry) >= 240 ||
      map.blockers.some(({ height, rect }) => lift <= height &&
        circleOverlapsRect({ x: ball.x, y: ball.y, radius: SNOW_SHOT_RADIUS - 1 }, rect))
    ) throw Error("Invalid Snowball physics");
    if (b.state === "held") {
      const holder = b.holderId && players.get(b.holderId);
      if (!holder || !d.athletes[holder.id]?.lives || holders.has(holder.id) ||
        b.receivingTeam !== holder.team || ball.lastTouch !== holder.id ||
        b.attackingTeam !== null || ball.vx || ball.vy || ball.vz || ball.rx || ball.ry || ball.rz ||
        (holder.snowMove === "jump" || holder.snowMove === "hop"
          ? ball.z !== snowTeamHeldHeight(holder)
          : ![4 * F, SNOWBALL_DUCK_HEIGHT, SNOWBALL_STANDING_HEIGHT].includes(ball.z)) ||
        (holder.traverse && ball.z !== SNOWBALL_STANDING_HEIGHT) ||
        (b.throwId || b.passerId !== null || b.hitClaim !== null || b.releaseTick !== 0 || b.origin !== undefined || b.lastX || b.lastY))
        throw Error("Invalid Snowball holder");
      if (holder.traverse) {
        const direction = headingVector(holder.heading);
        const target = clampSnowballPoint({
          x: holder.x + Math.round(direction.x * 11 * F / 65536),
          y: holder.y + Math.round(direction.y * 11 * F / 65536),
        }, SNOW_SHOT_RADIUS, false, map);
        const hand = snowTeamSocketPoint(holder, target, SNOWBALL_STANDING_HEIGHT, map);
        if (ball.x !== hand.x || ball.y !== hand.y) throw Error("Invalid Snowball traversal socket");
      }
      holders.add(holder.id);
    } else if (b.state !== "hostile-flight" || b.throwId < 1 || b.holderId !== null ||
      b.hitClaim !== null || !b.passerId || b.passerId !== ball.lastTouch ||
      b.attackingTeam !== players.get(b.passerId)?.team || b.receivingTeam === b.attackingTeam ||
      !validSnowballRelease(ball.z, charge) ||
      !snowballCanStandInMap({ x: b.lastX, y: b.lastY }, map) ||
      (s.tick === b.releaseTick && (!validSnowballLaunch(players.get(b.passerId)!, ball.z, charge) ||
        length(ball.x - b.lastX, ball.y - b.lastY) > 11 * F + 1 ||
        snowTeamBallLine({ x: b.lastX, y: b.lastY }, ball, ball.z, map))) ||
      charge < 0 || charge > SNOWBALL_CHARGE_TICKS ||
      Math.abs(length(ball.vx, ball.vy) - snowballSpeed(charge)) > 2 ||
      s.tick - b.releaseTick >= duration ||
      d.subphase === "countdown" || d.subphase === "round-end") {
      throw Error("Invalid Snowball flight");
    }
  }
  validateSnowTeamPrimary(s, d);
  validateSingleDodgeState(s, legacyClearing, map);
  primary(s);
}
