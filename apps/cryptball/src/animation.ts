import { YARD_MAP } from "../sim/modes/snowball/maps";
import { observedSnowballMap, snowballTraversalAction } from "./snowball-map-view";
import { isSnowballSport, usesDodgeRules } from "../sim/sports-spec";
import type { Player, Observation, CryptballEvent, SportId } from "./contract";
import { TUNING } from "../sim/spec";
import { FIXED, RULES } from "../sim/rules";
import { projectCourt } from "./projection";
import { HOCKEY } from "../sim/modes/cryptcheck/spec";
import { DODGE } from "../sim/modes/crypt-dodge/spec";
import { teamPackProgress } from "./new-mode-presentation";
import { snowballChargeFromSpeed } from "../sim/modes/snowball/flight";
import { snowballMoveDuration, snowballMoveRecovery, snowballTraversalTicks } from "../sim/modes/snowball/movement";
import { snowballSoleLift } from "../sim/modes/snowball/body-height";
import {
  SNOW_BODY_RADIUS,
  SNOWBALL_APEX_HEIGHT, SNOWBALL_CHARGE_TICKS, SNOWBALL_DUCK_HEIGHT, SNOWBALL_DIVE_RECOVERY_TICKS,
  SNOWBALL_DIVE_REUSE_TICKS, SNOWBALL_DIVE_TICKS, SNOWBALL_JUMP_HEIGHT,
  SNOWBALL_RECOVERY_TICKS, SNOWBALL_THROW_TICKS,
  snowballDodgePhase,
} from "../sim/modes/snowball/spec";
const headings = ["E", "SE", "S", "SW", "W", "NW", "N", "NE"];

/** Simulation-timed 3D motion. Classic still samples the clip and phase. */
export type WinterMotion =
  | { kind: "gather"; progress: number }
  | { kind: "charge"; ticks: number }
  | { kind: "commit"; elapsed: number; charge: number }
  | { kind: "release"; age: number; duration: number }
  | { kind: "fake"; age: number };

interface AnimationPose {
  clip: string;
  phase: number;
  instance: string;
  lift?: number;
  winterMotion?: WinterMotion;
}
/** Source camera directions are selected from screen facing, never raw world axes. */
export function spriteHeading(heading: number, sport?: SportId, map = YARD_MAP): string {
  const a = (heading * Math.PI) / 128,
    p = projectCourt(Math.cos(a), Math.sin(a), sport, map),
    o = projectCourt(0, 0, sport, map);
  return headings[
    (Math.round((Math.atan2(p.y - o.y, p.x - o.x) * 4) / Math.PI) + 8) % 8
  ];
}
/** The rendered stick follows the physical carry pocket and committed contacts. */
export function athleteHeading(p: Player, s: Observation, contact?: CryptballEvent): number {
  if (isSnowballSport(s.sportId)) {
    if (p.traverse) return p.slideHeading;
    const winter = s.snowball?.athletes[p.id];
    const pending = s.dodge?.athletes[p.id]?.pendingThrow;
    if (winter?.phase === "throw") return winter.heading;
    if (pending) return pending.heading;
    if (snowballDodgePhase(p)) {
      const release = movingSnowballRelease(p, s, contact);
      if (typeof release?.heading === "number") return release.heading;
      return p.slideTicks && (p.charging || p.snowMove === "hop") ? p.heading : p.slideHeading;
    }
  }
  const dodger = usesDodgeRules(s.sportId) ? s.dodge?.athletes[p.id] : undefined;
  if (dodger?.lives && dodger.downUntil > s.tick) return dodger.downHeading;
  const prepared = s.dodge?.athletes[p.id]?.pendingThrow;
  if (prepared) return prepared.heading;
  const skater = s.sportId === "cryptcheck" ? s.hockey?.skaters[p.id] : undefined;
  if (skater?.downTicks) return skater.downHeading;
  if (skater?.check) return skater.check.heading;
  if (p.slideTicks > 0) return p.slideHeading;
  if (p.action) {
    // During preparation the real pocket is still catching up with aim. Contact
    // and follow-through use the locked action heading, matching swept physics.
    if (s.sportId === "cryptcheck" && s.possessionId === p.id && skater && p.action.elapsed < p.action.timing.tell)
      return skater.carryHeading;
    return p.action.heading ?? p.heading;
  }
  if (s.sportId === "cryptcheck" && s.possessionId === p.id && skater) return skater.carryHeading;
  return p.heading;
}
export function athleteAnimation(
  p: Player,
  s: Observation,
  contact?: CryptballEvent,
  reducedMotion = false,
): AnimationPose {
  switch (s.sportId) {
    case "snowball-teams":
    case "snowball": return snowballAnimation(p, s, contact, reducedMotion);
    case "crypt-dodge": return dodgeAnimation(p, s, contact);
    case "crypt-guardian": return dodgeAnimation(p, s, contact);
    case "cryptcheck": return hockeyAnimation(p, s, contact);
    case "cryptkick":
    case "rift-volley": return sportAnimation(p, s, contact);
    case "cryptball": break;
    default: {
      const unreachable: never = s.sportId;
      throw Error(`Missing athlete animation policy: ${unreachable}`);
    }
  }
  let clip = "idle",
    phase = (s.tick % 120) / 120,
    instance = "idle";
  if (p.staggerTicks > 0) {
    clip = "recoil";
    const t = (10 - p.staggerTicks) / 10;
    phase = (t < 0.5 ? t * 2 : (1 - t) * 2) * 0.9;
    instance = "recoil";
  } else if (s.phase === "goal" && s.ball.lastTouch === p.id) {
    clip = "celebrate";
    phase = (s.tick % 40) / 40;
    instance = "celebrate";
  } else if (p.action) {
    clip =
      p.action.kind === "pass"
        ? "pass"
        : (p.action.charge ?? 0) >= 24
          ? "power"
          : "strike";
    const a = p.action,
      t = a.elapsed;
    phase =
      t < a.timing.tell
        ? (t / a.timing.tell) * 0.375
        : t < a.timing.tell + a.timing.active
          ? 0.375 + ((t - a.timing.tell) / a.timing.active) * 0.375
          : 0.75 +
            ((t - a.timing.tell - a.timing.active) / a.timing.recover) * 0.249;
    instance = `attack:${a.id}`;
  } else if (p.charging) {
    clip = p.chargeTicks >= 24 ? "power" : "strike";
    phase = 0.17;
    instance = "charge";
  } else if (p.slideTicks > 0) {
    const duration = p.role === "keeper" ? TUNING.diveTicks : TUNING.slideTicks;
    const elapsed = duration - p.slideTicks;
    clip = p.role === "keeper" ? "keeper-dive" : elapsed < 3 ? "slide-launch" : "slide";
    phase = elapsed / duration;
    instance = `${clip}:${s.tick - elapsed}`;
  } else if (p.slideRecovery > 0) {
    clip = "slide-recover";
    phase = 1 - p.slideRecovery / TUNING.slideRecovery;
    instance = "slide-recover";
  } else if (p.dashTicks > 0 || Math.hypot(p.vx, p.vy) > 256) {
    clip = p.role === "keeper" ? "keeper-shuffle" : "sprint";
    phase = (p.distance / (256 * 48)) % 1;
    instance = "walk";
  }
  return { clip, phase, instance };
}

/** Key poses follow semantic action phases. Contact cues also survive action recovery. */
function sportAnimation(p: Player, s: Observation, contact?: CryptballEvent) {
  const volley = s.sportId === "rift-volley";
  const age = contact ? s.tick - contact.tick : 99;
  const recent = age >= 0 && age < 18;
  let clip = "idle", phase = (s.tick % 120) / 120, instance = "idle", lift = 0;
  const digContact = volley && recent && contact?.type === "volley-contact" && contact.kind === "dig";
  // A confirmed forearm contact is visible immediately, even on the launch tick.
  if (digContact && age < 7) {
    clip = "dig";
    phase = 0;
    instance = `contact:${contact?.tick}`;
  } else if (p.slideTicks > 0) {
    clip = volley ? "dive" : "slide";
    phase = Math.max(digContact ? 2 / 3 : 0, 1 - p.slideTicks / TUNING.slideTicks);
    instance = `slide:${s.tick + p.slideTicks}`;
  } else if (p.slideRecovery > 0 || p.staggerTicks > 0) {
    clip = volley ? "dive-recover" : "slide-recover";
    phase = 1 - (p.slideRecovery || p.staggerTicks) / TUNING.slideRecovery;
    instance = "recover";
  } else if (volley && recent && contact?.type === "volley-contact") {
    const kind = contact.kind;
    clip = kind === "set" ? "set" : kind === "dig" ? "dig"
      : kind === "attack" && typeof contact.height === "number" && contact.height < 20 * 256 ? "receive" : "spike";
    // The event is the authoritative contact instant: start at the contact pose.
    phase = clip === "dig" ? 1 / 3 + (age - 7) / 11 * 2 / 3
      : age < 7 ? (clip === "spike" ? .4 : .3) : .72 + (age - 7) / 40;
    lift = clip === "spike" && age < 10 ? Math.sin((age + 4) / 14 * Math.PI) * 8 : 0;
    instance = `contact:${contact?.tick}`;
  } else if (p.action) {
    const a = p.action, t = a.elapsed, activeEnd = a.timing.tell + a.timing.active;
    clip = volley ? a.kind === "pass" ? "set" : "spike" : a.kind === "pass" ? "pass" : "kick";
    phase = t < a.timing.tell ? t / a.timing.tell * .333
      : t < activeEnd ? .334 + (t - a.timing.tell) / a.timing.active * .331
      : .667 + (t - activeEnd) / a.timing.recover * .332;
    if (volley && a.kind === "strike" && t < activeEnd) lift = Math.sin(Math.min(1, t / activeEnd) * Math.PI) * 8;
    instance = `action:${a.id}`;
  } else if (p.charging) {
    clip = volley ? "jump" : "kick";
    phase = 0;
    instance = "charge";
  } else if (!volley && recent && contact?.type === "trap") {
    clip = "trap"; phase = age / 18; instance = `trap:${contact?.tick}`;
  } else if (volley && s.volley?.lastContactId === p.id && s.tick - s.volley.contactTick < 10) {
    clip = "receive"; phase = (s.tick - s.volley.contactTick) / 10; instance = `receive:${s.volley.contactTick}`;
  } else if (p.dashTicks > 0 || Math.hypot(p.vx, p.vy) > 256) {
    clip = "run"; phase = (p.distance / (256 * 48)) % 1; instance = "run";
  }
  return {clip, phase, instance, lift};
}

/** Generated stick-bearing poses follow authority phases, including held windups.
 * A contact receipt pins the actual contact pose even after prediction recovery. */
function hockeyAnimation(p: Player, s: Observation, contact?: CryptballEvent) {
  const age = contact ? s.tick - contact.tick : 99;
  const skater = s.hockey?.skaters[p.id];
  let clip = "idle", phase = 0, instance = "hockey:idle";
  if (skater?.downTicks) {
    const remaining = skater.downTicks;
    ({clip, phase} = knockdownPose(remaining, HOCKEY));
    instance = `hockey:down:${s.tick + remaining}:${clip}`;
  } else if (skater?.check) {
    const check = skater.check, activeEnd = HOCKEY.checkTell + HOCKEY.checkActive;
    clip = "shoulder";
    phase = check.elapsed < activeEnd ? 0 : .5 + .499 * (check.elapsed - activeEnd) / HOCKEY.checkRecovery;
    instance = `hockey:check:${check.id}`;
  } else if (p.staggerTicks > 0) {
    clip = "recoil"; instance = "hockey:recoil";
  } else if (contact?.type === "puck-contact" && age >= 0 && age < 3) {
    clip = contact.kind === "slap" ? "slap" : contact.kind === "poke" ? "poke" : contact.kind === "pass" ? "pass" : "wrist";
    phase = clip === "slap" ? .5 : 1 / 3;
    instance = `hockey:contact:${contact.actionId ?? contact.tick}`;
  } else if (p.action) {
    const a = p.action, t = a.elapsed, end = a.timing.tell + a.timing.active;
    const slap = a.kind === "strike" && (a.charge ?? 0) >= 24;
    clip = a.kind === "pass" ? "pass" : slap ? "slap" : "wrist";
    const contactPhase = slap ? .5 : 1 / 3, recoveryPhase = slap ? .75 : 2 / 3;
    phase = t < a.timing.tell ? t / a.timing.tell * contactPhase
      : t < end ? contactPhase + (t - a.timing.tell) / a.timing.active * (recoveryPhase - contactPhase)
      : recoveryPhase + (t - end) / a.timing.recover * (.999 - recoveryPhase);
    instance = `hockey:action:${a.id}`;
  } else if (p.charging) {
    clip = p.chargeTicks >= 24 ? "slap-hold" : "wrist";
    instance = "hockey:charge";
  } else if (p.slideTicks > 0) {
    const elapsed = HOCKEY.pokeTell + HOCKEY.pokeActive - p.slideTicks;
    clip = "poke"; phase = elapsed < HOCKEY.pokeTell ? 0 : 1 / 3;
    instance = `hockey:poke:${s.tick + p.slideTicks}`;
  } else if (p.slideRecovery > 0) {
    clip = "recover"; phase = 1 - p.slideRecovery / HOCKEY.pokeRecovery; instance = "hockey:recover";
  } else if (contact?.type === "check" && age >= 0 && age < 6) {
    clip = "shoulder"; phase = age / 12; instance = `hockey:check:${contact?.tick}`;
  } else if (s.possessionId === p.id && !p.dashTicks) {
    clip = skater && skater.receiveUntil > s.tick ? "receive" : "stickhandle";
    phase = clip === "receive" ? 1 - (skater!.receiveUntil - s.tick) / HOCKEY.receiveTicks : (s.tick % 24) / 24;
    instance = `hockey:${clip}`;
  } else if (contact?.type === "ice-stop" && age >= 0 && age < 9) {
    clip = "stop"; phase = age / 18; instance = `hockey:stop:${contact?.tick}`;
  } else if (contact?.type === "skate-push" && age >= 0 && age < 12) {
    clip = "skate"; phase = age / 12; instance = `hockey:push:${contact?.tick}`;
  } else if (p.dashTicks > 0) {
    clip = "burst"; phase = p.distance / (256 * 28) % 1; instance = "hockey:burst";
  } else if (contact?.type === "trap" && age >= 0 && age < 10) {
    clip = "receive"; phase = age / 10; instance = `hockey:receive:${contact?.tick}`;
  } else if (Math.hypot(p.vx, p.vy) > 256) {
    clip = "glide"; instance = "hockey:glide";
  }
  return { clip, phase, instance, lift: 0 };
}

function knockdownPose(remaining: number, {downFall, downHold, downGetup}: {
  downFall: number; downHold: number; downGetup: number;
}) {
  if (remaining > downHold + downGetup)
    return {clip: "knockdown-fall", phase: (downFall + downHold + downGetup - remaining) / downFall};
  if (remaining > downGetup) return {clip: "knockdown", phase: 0};
  return {clip: "get-up", phase: 1 - remaining / downGetup};
}

/** Release poses follow authority receipts while possession advances in the simulation. */
function dodgeAnimation(p: Player, s: Observation, contact?: CryptballEvent) {
  const d = s.dodge?.athletes[p.id], age = contact ? s.tick - (typeof contact.presentationTick === "number" ? contact.presentationTick : contact.tick) : 999;
  let clip = "idle", phase = 0, instance = "dodge:idle";
  if (usesDodgeRules(s.sportId) && d?.lives && d.downUntil > s.tick) {
    const pose = knockdownPose(d.downUntil - s.tick, DODGE);
    return {...pose, instance: `dodge:down:${d.downUntil}:${pose.clip}`, lift: 0};
  }
  if (p.staggerTicks > 0 || d?.lives === 0) { clip = "hit-recoil"; instance = "dodge:hit"; }
  else if (p.slideTicks || p.slideRecovery) { clip = p.slideTicks ? "dive" : "dive-recover"; phase = p.slideTicks ? 1 - p.slideTicks / 18 : 1 - p.slideRecovery / 15; instance = `dodge:dive:${s.tick + p.slideTicks}`; }
  else if (age >= 0 && age < 12 && ["dodge-catch", "guardian-catch"].includes(contact?.type ?? "")) { clip = "catch-contact"; instance = `dodge:catch:${contact?.tick}`; }
  else if (d?.pendingThrow || p.charging) {
    clip = "throw-windup";
    instance = "dodge:windup";
  }
  else if (age >= 0 && age < 16 && ["dodge-throw", "guardian-throw"].includes(contact?.type ?? "")) { clip = contact?.low ? "duck" : age < 4 ? "throw-release" : "throw-follow"; instance = `dodge:throw:${contact?.tick}`; }
  else if (age >= 0 && age < 10 && ["dodge-pass", "guardian-pass"].includes(contact?.type ?? "")) { clip = "pass-release"; instance = `dodge:pass:${contact?.tick}`; }
  else if (s.guardian?.athletes[p.id].catchUntil && s.guardian.athletes[p.id].catchUntil > s.tick) { clip = "catch-ready"; instance = `guardian:ready:${s.guardian.athletes[p.id].catchUntil}`; }
  else if (d?.catchKind && s.tick - d.catchStart < 32) { clip = s.tick - d.catchStart < 14 ? "catch-ready" : "catch-contact"; instance = `dodge:ready:${d.catchStart}`; }
  else if (s.dodge?.balls.some(ball => !ball.retired && ball.mode.holderId === p.id) || s.guardian?.orbs.some(orb=>orb.possessionId===p.id)) { clip = "carry"; instance = "dodge:carry"; }
  else if (p.dashTicks || Math.hypot(p.vx, p.vy) > 256) { clip = "run"; phase = p.distance / (256 * 48) % 1; instance = "dodge:run"; }
  return { clip, phase, instance, lift: 0 };
}

export const SNOWBALL_RUN_CYCLE_DISTANCE = 256 * 48;
export const SNOWBALL_COIL_START = 4;
const SNOWBALL_CHARGED_POSE_TICKS = SNOWBALL_CHARGE_TICKS / 2;

function winterPose(clip: string, phase = 0, start = 0, winterMotion?: WinterMotion): AnimationPose {
  const pose = { clip, phase, instance: `snowball:${clip}:${start}` };
  return winterMotion ? { ...pose, winterMotion } : pose;
}

export function snowballFakePose(age: number, tick: number, reducedMotion: boolean) {
  if (reducedMotion || age < 3) return winterPose("throw-release", 0, tick);
  return age < 6 ? winterPose("throw-windup", 0, tick) : winterPose("carry", 0, tick);
}

/** Use the admitted cue's visible age, including the first tell of a delayed receipt. */
export function snowballFakeDioramaPose(age: number, tick: number, reducedMotion: boolean): AnimationPose {
  const visibleTick = Math.floor(age);
  return { ...snowballFakePose(visibleTick, tick, reducedMotion), winterMotion: { kind: "fake", age: visibleTick } };
}

function contactAge(tick: number, contact: CryptballEvent) {
  return tick - (typeof contact.presentationTick === "number" ? contact.presentationTick : contact.tick);
}

function isMovingThrow(p: Player, contact: CryptballEvent, teams: boolean, map: typeof YARD_MAP | undefined) {
  const start = p.slideReady - SNOWBALL_DIVE_REUSE_TICKS;
  const launch = contact.tick - start;
  // Keep a stale release from becoming a crouched or standing gesture after
  // the move kind is cleared. The earliest ordinary launch is after recovery.
  const duration = snowballDodgePhase(p) ? snowballMoveDuration(p, map) : snowballMoveDuration({ snowMove: "slide" }, map);
  return contact.type === (teams ? "dodge-throw" : "snowball-throw") &&
    (contact.z === SNOWBALL_DUCK_HEIGHT || contact.z === SNOWBALL_JUMP_HEIGHT ||
      contact.z === SNOWBALL_APEX_HEIGHT || contact.low === true) &&
    start > 0 && launch >= SNOWBALL_THROW_TICKS && launch < duration;
}

function movingSnowballRelease(p: Player, s: Observation, contact?: CryptballEvent) {
  if (!contact || (contact.playerId && contact.playerId !== p.id) || p.staggerTicks ||
      !isMovingThrow(p, contact, s.sportId === "snowball-teams", observedSnowballMap(s))) return;
  const age = contactAge(s.tick, contact);
  // A delayed receipt may arrive during recovery. Keep its gesture on this move.
  if (age < 0 || age >= 4 || contact.tick > s.tick) return;
  if (!p.slideTicks && snowballMoveRecovery(p) - p.slideRecovery >= 3) return;
  const winter = s.snowball?.athletes[p.id];
  const pending = s.dodge?.athletes[p.id]?.pendingThrow;
  if (winter?.phase === "throw" && winter.actionEnd > contact.tick ||
      pending && pending.releaseTick > contact.tick) return;
  return contact;
}

function snowballReleasePose(contact: CryptballEvent, age: number, teams: boolean) {
  if (age < 0) return;
  if (contact.type === "dodge-pass" && teams)
    return age < 3 ? winterPose("pass-release", 0, contact.tick) : undefined;
  if (contact.type !== (teams ? "dodge-throw" : "snowball-throw")) return;
  const charge = typeof contact.charge === "number" ? contact.charge
    : !teams && typeof contact.vx === "number" && typeof contact.vy === "number"
      ? snowballChargeFromSpeed(contact.vx, contact.vy, RULES.hz) : 0;
  const low = contact.low === true || contact.z === SNOWBALL_DUCK_HEIGHT;
  const charged = charge >= SNOWBALL_CHARGED_POSE_TICKS;
  const releaseTicks = low ? 3 : charged ? 4 : 2;
  const followTicks = low ? 4 : charged ? 8 : 5;
  const duration = releaseTicks + followTicks;
  const motion = { kind: "release", age, duration } as const;
  if (age < releaseTicks)
    return winterPose(low ? "low-release" : charged ? "charged-release" : "throw-release", 0, contact.tick, motion);
  if (age < duration)
    return winterPose(low ? "low-follow" : charged ? "charged-follow" : "throw-follow",
      (age - releaseTicks) / followTicks, contact.tick, motion);
}

function snowballAnimation(p: Player, s: Observation, contact: CryptballEvent | undefined, reducedMotion: boolean) {
  const a = s.snowball?.athletes[p.id];
  const d = s.dodge?.athletes[p.id];
  const pending = d?.pendingThrow;
  const actionEnd = pending?.releaseTick ?? (a?.phase === "throw" ? a.actionEnd : undefined);
  const charge = pending?.charge ?? a?.charge ?? 0;
  const commitment: WinterMotion | undefined = actionEnd === undefined ? undefined : {
    kind: "commit", elapsed: Math.max(0, Math.min(SNOWBALL_THROW_TICKS, SNOWBALL_THROW_TICKS - (actionEnd - s.tick))), charge,
  };
  if (!a && !d) return winterPose("idle");
  const teams = s.sportId === "snowball-teams";
  const ownContact = contact && (!contact.playerId || contact.playerId === p.id) ? contact : undefined;
  if (d?.lives === 0 || (a && a.eliminatedTick !== null)) {
    const out = ownContact?.type === (teams ? "dodge-out" : "snowball-eliminated") ? ownContact : undefined;
    const age = out ? contactAge(s.tick, out)
      : a?.eliminatedTick != null ? s.tick - a.eliminatedTick : SNOWBALL_RECOVERY_TICKS - p.staggerTicks;
    return age >= 0 && age < 6
      ? winterPose("knockdown-fall", age / 6, out?.tick ?? s.tick - age)
      : winterPose("knockdown");
  }
  // Show the hit recoil on landing. During travel the crossing owns the pose.
  if (p.traverse && (p.slideTicks || !p.staggerTicks)) return snowballCrossingPose(p, reducedMotion, observedSnowballMap(s));
  if (p.staggerTicks > 0) {
    const age = Math.max(0, SNOWBALL_RECOVERY_TICKS - p.staggerTicks);
    return winterPose("hit-recoil", age / SNOWBALL_RECOVERY_TICKS, s.tick - age);
  }
  if (snowballDodgePhase(p)) {
    const release = movingSnowballRelease(p, s, ownContact);
    const pose = snowballMovePose(p, !!commitment, release, observedSnowballMap(s));
    const winterMotion = release ? { kind: "release", age: contactAge(s.tick, release), duration: 4 } as const : commitment;
    return winterMotion ? { ...pose, winterMotion } : pose;
  }
  const packUntil = d?.packUntil ?? 0;
  if (packUntil > 0) {
    const progress = teamPackProgress(packUntil, s.tick);
    return winterPose("gather", progress, packUntil, { kind: "gather", progress });
  }
  if (a?.phase === "gather") {
    const progress = Math.min(1, Math.max(0, (s.tick - a.actionStart) / Math.max(1, a.actionEnd - a.actionStart)));
    return winterPose("gather", progress, a.actionStart, { kind: "gather", progress });
  }

  const held = teams
    ? s.dodge?.balls.some(ball => !ball.retired && ball.mode.holderId === p.id)
    : a?.phase === "ready" || a?.phase === "charge" || a?.phase === "throw";
  // A visible release can arrive while the predicted body is still committed.
  // A later commitment, charge or pickup owns the pose from then on.
  if (ownContact && !isMovingThrow(p, ownContact, teams, observedSnowballMap(s)) && (!held || (pending ? pending.releaseTick <= ownContact.tick
    : a?.phase === "throw" && a.actionEnd <= ownContact.tick))) {
    const release = snowballReleasePose(ownContact, contactAge(s.tick, ownContact), teams);
    if (release) return release;
  }
  if (pending || a?.phase === "throw") {
    const low = (pending?.height ?? a?.releaseHeight) === SNOWBALL_DUCK_HEIGHT;
    const start = pending?.releaseTick ?? a?.actionStart;
    return winterPose(low ? "duck" : charge >= SNOWBALL_CHARGED_POSE_TICKS ? "throw-coil" : "throw-windup",
      low ? 1 : 0, start, commitment);
  }
  if (a?.ducking || d?.ducking) return winterPose("duck", 1);
  if (p.charging || a?.phase === "charge")
    return winterPose(p.chargeTicks < SNOWBALL_COIL_START ? "carry" : "throw-coil", 0, a?.actionStart ?? s.tick - p.chargeTicks,
      { kind: "charge", ticks: p.chargeTicks });
  const moving = p.dashTicks || Math.hypot(p.vx, p.vy) > 256;
  return winterPose(moving ? held ? "carry-run" : "run" : held ? "carry" : "idle",
    moving ? (p.distance % SNOWBALL_RUN_CYCLE_DISTANCE) / SNOWBALL_RUN_CYCLE_DISTANCE : 0);
}

const rise = (progress: number) => {
  const t = Math.min(1, Math.max(0, progress));
  return t * t * (3 - 2 * t);
};

function snowballCrossingPose(p: Player, reducedMotion: boolean, map = YARD_MAP) {
  const { id, startY } = p.traverse!;
  const prop = map.cover.find(cover => cover.id === id)!;
  const climb = snowballTraversalAction(id, map) === "climb";
  const instance = `snowball:${id}:${p.slideReady - SNOWBALL_DIVE_REUSE_TICKS}`;
  if (!p.slideTicks)
    return { clip: "duck", phase: Math.max(0, (p.slideRecovery - 3) / 7), instance, lift: 0 };

  const direction = startY < prop.y * FIXED ? 1 : -1;
  const entry = prop.y - direction * prop.depth / 2;
  const approach = (entry - p.y / FIXED) * direction;
  const elapsed = snowballTraversalTicks(id, map) - p.slideTicks;
  const body = SNOW_BODY_RADIUS / FIXED;
  const ascent = rise((body + 4 - approach) / (climb ? body + 7 : body + 4));
  const descent = rise((prop.depth + approach + body + 2) / (body + 4));
  const plant = rise(elapsed / (climb ? 5 : 4));
  const lift = (prop.height + (climb ? 4 : 7)) * plant * ascent * descent;
  // Run in, reach for the lip, tuck over the vault or alternate feet up
  // the steps, then extend a boot and settle into a bent-knee landing.
  const [clip, phase]: [string, number] = approach > body + 3 ? ["run", reducedMotion ? 0 : elapsed * .18 % 1]
    : approach > 2 ? ["gather", .3]
    : approach > -prop.depth + 3 ? climb ? ["run", reducedMotion ? .35 : .15 + elapsed * .15 % .8] : ["duck", 1]
    : descent > .18 ? ["run", .59] : ["duck", .78];
  return { clip, phase, instance, lift };
}

export const SNOWBALL_DIVE_LAND_TICK = 13;

export function snowballDiveElapsed(p: Pick<Player, "slideTicks" | "slideRecovery">) {
  return p.slideTicks ? SNOWBALL_DIVE_TICKS - p.slideTicks
    : SNOWBALL_DIVE_TICKS + SNOWBALL_DIVE_RECOVERY_TICKS - p.slideRecovery;
}

/** Both winter modes sample the launch, flight, landing and kneeling poses. */
function snowballDivePose(p: Player) {
  const elapsed = snowballDiveElapsed(p);
  const clip = elapsed < 4 ? "dive-launch" : elapsed < SNOWBALL_DIVE_LAND_TICK ? "dive-extend"
    : elapsed < SNOWBALL_DIVE_TICKS + 3 ? "dive-land" : "dive-kneel";
  const lift = clip === "dive-extend" ? Math.round(4 * Math.sin(Math.PI * (elapsed - 3) / 10)) : 0;
  return { clip, phase: 0, instance: `snowball:dive:${p.slideReady - SNOWBALL_DIVE_REUSE_TICKS}`, lift };
}

function snowballMovePose(p: Player, committed: boolean, release: CryptballEvent | undefined, map = YARD_MAP) {
  const duration = snowballMoveDuration(p, map);
  const spent = p.slideTicks ? duration - p.slideTicks : duration;
  const recovery = snowballMoveRecovery(p) - p.slideRecovery;
  const start = p.slideReady - SNOWBALL_DIVE_REUSE_TICKS;
  if (!p.snowMove) {
    const dive = snowballDivePose(p);
    if (release) return { ...winterPose("dive-release", 0, release.tick), lift: dive.lift };
    if (committed || p.charging && spent >= 4) return { ...dive, clip: "dive-extend" };
    return dive;
  }
  if (p.snowMove === "slide") {
    if (release) return winterPose("slide-release", 0, release.tick);
    if (p.slideTicks) return winterPose(spent < 3 && !committed ? "dive-launch" : "slide-glide", 0, start);
    return winterPose(recovery < 3 ? "slide-glide" : recovery < 6 ? "dive-land" : "dive-kneel", 0, start);
  }
  if (!p.slideTicks) {
    if (release) return { ...winterPose("jump-release", 0, release.tick), lift: 0 };
    return { ...winterPose("duck", .6 * p.slideRecovery / snowballMoveRecovery(p), start), lift: 0 };
  }
  const lift = snowballSoleLift(p) / FIXED;
  const clip = release ? "jump-release" : spent < 3 && !committed ? "gather" : "jump-coil";
  return { ...winterPose(clip, clip === "gather" ? .28 : 0, release?.tick ?? start), lift };
}
