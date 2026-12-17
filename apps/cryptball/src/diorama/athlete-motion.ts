import { snowballTraversalAction } from "../snowball-map-view";
import { Vector3 } from "three";
import { DEPTH_SCALE } from "@onepage/game-runtime-three";
import type { SnowballSkin } from "../../protocol";
import type { Player, SportId } from "../contract";
import { SNOWBALL_COIL_START } from "../animation";
import { projectCourt, unprojectCourt } from "../projection";
import { isSnowballSport } from "../../sim/sports-spec";
import { SNOWBALL_THROW_TICKS, snowballDodgePhase } from "../../sim/modes/snowball/spec";
import { sampleKneelingGather, sampleOverhand } from "./snowball-throw-gather";
import { snowballFall, snowballRecoil, snowballVictory } from "./snowball-reactions";
import { sampleSnowballTravel } from "./snowball-travel";
import type { CourtActor } from "./types";
import { sampleWinterJog, winterJogPhase } from "./winter-jog";

/** Pose coordinates in the athlete's own rig space. The hands are solved
 * relative to the chest, and the independently aimed feet to the footprint. */
type Limb = readonly [number, number, number];
type Gesture = {
  hip: number; pitch: number; twist: number; left: Limb; right: Limb;
  roll?: number; leftElbow?: Limb; rightElbow?: Limb;
};
const rest: Gesture = { hip: 22, pitch: .095, twist: -.19, left: [-12, .5, 5], right: [13, -1, -1] };
const cradle: Gesture = { hip: 22, pitch: .08, twist: .06, left: [-4, 10, 11], right: [5, 11, 12] };
const coil: Gesture = { hip: 20, pitch: -.18, twist: .7, left: [-9, 12, 13], right: [13, 24, -7] };
const loose: Gesture = { hip: 21, pitch: .24, twist: -.44, left: [-13, 6, 3], right: [4, 23, 21] };
const low: Gesture = { hip: 11, pitch: .38, twist: .05, left: [-9, 8, 11], right: [7, 9, 11] };
const flattened: Gesture = { hip: 7, pitch: 1.29, twist: -.09, left: [-10, 17, 6], right: [8, 23, 5] };
const fallen: Gesture = { hip: 5, pitch: -1.36, twist: .36, left: [-15, 13, 1], right: [15, 11, 2] };
const lunge: Gesture = { hip: 15, pitch: .44, twist: .16, left: [-16, 12, 0], right: [10, 17, 16] };
const receive: Gesture = { hip: 18, pitch: .14, twist: 0, left: [-7, 16, 16], right: [7, 16, 16] };
const cheer: Gesture = { hip: 23, pitch: -.05, twist: 0, left: [-15, 36, 2], right: [16, 33, 4] };

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const blendLimb = (a: Limb, b: Limb, t: number): Limb => [
  mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t),
];
const elbowBase = { left: [-2.15, -1.8, -3.6] as Limb, right: [2.15, -1.8, -3.6] as Limb };
const blend = (a: Gesture, b: Gesture, t: number): Gesture => ({
  hip: mix(a.hip, b.hip, t), pitch: mix(a.pitch, b.pitch, t), twist: mix(a.twist, b.twist, t),
  left: blendLimb(a.left, b.left, t), right: blendLimb(a.right, b.right, t),
  roll: a.roll !== undefined || b.roll !== undefined ? mix(a.roll ?? 0, b.roll ?? 0, t) : undefined,
  leftElbow: a.leftElbow || b.leftElbow ? blendLimb(a.leftElbow ?? elbowBase.left, b.leftElbow ?? elbowBase.left, t) : undefined,
  rightElbow: a.rightElbow || b.rightElbow ? blendLimb(a.rightElbow ?? elbowBase.right, b.rightElbow ?? elbowBase.right, t) : undefined,
});
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => { const t = clamp(x); return t * t * (3 - 2 * t); };
const peak = (phase: number, contact: number) => phase < contact ? smooth(phase / contact) : smooth((1 - phase) / (1 - contact));
const throwGesture = (phase: number, tell = .35) =>
  phase < tell ? blend(coil, loose, smooth(phase / tell)) : blend(loose, rest, smooth((phase - tell) / (1 - tell)));

export interface AthleteMotion {
  hip: number;
  pitch: number;
  twist: number;
  left: Vector3;
  right: Vector3;
  /** Offset from the shoulder-to-wrist midpoint in procedural chest space. */
  leftElbow?: Limb;
  rightElbow?: Limb;
  /** Alpine Chest Z rotation in radians. */
  roll?: number;
  leftFoot: Vector3;
  rightFoot: Vector3;
  leftKnee?: Limb;
  rightKnee?: Limb;
  scarf: number;
  headTilt: number;
  blink: boolean;
  exert: boolean;
  hockeySweep: number;
  yaw: number;
  stepYaw: number;
}

export function createAthleteMotion(): AthleteMotion {
  return {
    ...rest, left: new Vector3(), right: new Vector3(), leftFoot: new Vector3(), rightFoot: new Vector3(),
    scarf: 0, headTilt: 0, blink: false, exert: false, hockeySweep: 0, yaw: 0, stepYaw: 0,
  };
}

// Resting silhouettes use the same joints as the action clips. Keep all
// ball contacts, aim and special poses under the clip solver's control.
// Lead boot advance, trailing boot setback and weight shift during the idle.
const footwork: Record<SnowballSkin, readonly [number, number, number]> = {
  knight: [8, 5, 1], keeper: [7.5, 1, -.5], groundskeeper: [3, 2, 0], cowboy: [2, 7, 1.3],
  pilot: [7, 6, -.6], gentleman: [6, 4, 0], witch: [8, 3, 1.2], captain: [2, 6, -1.2],
};

const stances: Record<SnowballSkin, Gesture & { spread: number }> = {
  knight:        { hip: 20, pitch: .10, twist: .24, spread: 8.4, left: [-12, 2, 7], right: [11, 4, -3] },
  keeper:        { hip: 19, pitch: .19, twist: .11, spread: 7.3, left: [-12, 6, 7], right: [12, 1, 2] },
  groundskeeper: { hip: 19, pitch: .16, twist: -.12, spread: 9, left: [-13, 0, 4], right: [9, 5, 7] },
  cowboy:        { hip: 21, pitch: .04, twist: .38, spread: 8.2, left: [-12, 0, 4], right: [8, 5, 4] },
  pilot:         { hip: 20, pitch: .18, twist: .26, spread: 7.9, left: [-11, 5, 9], right: [11, 0, -4] },
  gentleman:     { hip: 22, pitch: .01, twist: .26, spread: 6.4, left: [-11, 0, 2], right: [3, 13, 9] },
  witch:         { hip: 21, pitch: .04, twist: .31, spread: 7.1, left: [-11, 9, 9], right: [8, 3, 5] },
  captain:       { hip: 21, pitch: .06, twist: -.34, spread: 8.4, left: [-8, 5, 4], right: [12, 0, 4] },
};

function action(actor: CourtActor, sport: SportId, phase: number, held: boolean, player?: Player): Gesture {
  const idle = held ? cradle : rest;
  // The Classic crossing reuses gather, duck and run. Reaching both hands
  // onto the obstacle would put a held ball down on the snow. Keep it tucked
  // in the right arm while the left plants, then return to the carry socket.
  if (held && player?.traverse && isSnowballSport(sport)) {
    if (actor.clip === "gather") return cradle;
    const tuck = smooth(Math.min(actor.lift / 12, player.slideTicks / 6));
    return blend(singleHandCarry, { ...cradle, hip: 18, pitch: .18, right: [12, 14, 9] }, tuck);
  }
  if (player?.traverse && actor.lift > 2) {
    if (snowballTraversalAction(player.traverse.id, actor.snowballMap) === "climb") {
      const step = Math.sin(phase * Math.PI * 2);
      return { hip: 16, twist: step * .15, pitch: .24, left: [-8, 23 + 8 * step, 12], right: [8, 23 - 8 * step, 12] };
    }
    return { hip: 11, twist: .26, pitch: .58, left: [-9, 6, 17], right: [9, 5, 17] };
  }
  switch (actor.clip) {
    case "carry": case "carry-run": return cradle;
    case "gather": {
      const packing = phase >= .32;
      const kneel = blend(low, cradle, packing ? smooth((phase - .7) / .3) : 0);
      const squeeze = packing ? Math.sin(phase * Math.PI * 9) * 1.4 : 0;
      return { ...kneel, left: [-3.6 + squeeze, packing ? 8 : 1, 12], right: [3.6 - squeeze, packing ? 8 : 1, 12] };
    }
    case "throw-windup": return blend(coil, cradle, .24);
    case "throw-coil": return coil;
    case "throw-release": case "charged-release": return loose;
    case "low-release": return { ...loose, hip: 11, pitch: .54, right: [5, 12, 21] };
    case "throw-follow": case "charged-follow": return blend(loose, idle, .2 + .8 * smooth(phase));
    case "low-follow": return blend({ ...loose, hip: 11, pitch: .5, right: [1, 7, 16] }, low, smooth(phase));
    case "pass-release": return { ...receive, twist: -.18, right: [3, 13, 21] };
    case "duck": return blend(idle, low, smooth(phase));
    case "jump": return blend(idle, low, .55);
    case "jump-coil": return { ...coil, hip: 17, left: [-13, 16, 9], right: held ? coil.right : [12, 23, 7] };
    case "jump-release": return { ...loose, hip: 17, pitch: .07, right: [4, 28, 19] };
    case "dive-launch": return lunge;
    case "keeper-dive": case "dive": return blend(lunge, flattened, .55 + .45 * peak(phase, .37));
    case "dive-extend": return held ? { ...flattened, right: [8, 18, 0] } : flattened;
    case "dive-release": return { ...flattened, right: [4, 26, -1] };
    case "dive-land": return blend(flattened, low, .25);
    case "dive-kneel": return blend(flattened, low, .78);
    case "slide-glide": case "slide": return { ...low, pitch: -.35, hip: 8, left: [-13, 6, 8], right: held ? [6, 12, 12] : [13, 7, 8] };
    case "slide-release": return { ...low, pitch: -.1, twist: -.35, hip: 8, right: [4, 21, 21] };
    case "slide-launch": return blend(lunge, low, .55);
    case "slide-recover": case "dive-recover": case "recover": return blend(low, idle, smooth(phase));
    case "knockdown": return fallen;
    case "knockdown-fall": return blend({ ...rest, pitch: -.35 }, fallen, smooth(phase));
    case "get-up": return phase < .5 ? blend(fallen, low, smooth(phase * 2)) : blend(low, idle, smooth(phase * 2 - 1));
    case "hit-recoil": case "recoil": {
      const amount = .4 + .6 * (1 - smooth(phase));
      return blend(idle, { hip: 18, pitch: -.46, twist: .28, left: [-16, 19, 6], right: [14, 22, 4] }, amount);
    }
    case "catch-ready": return receive;
    case "catch-contact": return blend(receive, cradle, .62 + .38 * smooth(phase));
    case "celebrate": case "victory": return blend(cheer, { ...cheer, left: [-19, 22, 7], right: [11, 38, 7] }, .5 + .5 * Math.sin(phase * Math.PI * 2));
    case "dig": return { ...low, hip: 13, pitch: .49, left: [-2, 7, 21], right: [2, 7, 21] };
    case "set": return blend(receive, { ...cheer, left: [-6, 36, 12], right: [6, 36, 12] }, .4 + .6 * peak(phase, .33));
    case "spike": return blend(throwGesture(phase), { ...loose, pitch: .32, right: [5, 35, 14] }, peak(phase, .4));
    case "receive": return sport === "cryptcheck" ? blend(rest, low, .28) : receive;
    case "kick": case "trap": return blend(rest, { hip: 20, pitch: -.25, twist: -.3, left: [-14, 9, 10], right: [15, 12, -7] }, .45 + .5 * peak(phase, .4));
    case "strike": case "power": case "pass":
      return sport === "cryptball" ? throwGesture(phase, .42) : blend(rest, lunge, .5 * peak(phase, .36));
    case "shoulder": return blend({ ...low, twist: .53, pitch: .57, hip: 16 }, rest, smooth(phase));
    case "poke": return blend(lunge, low, .3);
    case "slap-hold": return { ...coil, hip: 17, pitch: .25 };
    case "slap": case "wrist": return blend(low, lunge, .3 + .5 * peak(phase, .5));
    case "stop": return { ...low, hip: 16, pitch: -.14, twist: .4 };
    case "skate": case "stickhandle": case "burst": case "glide": return { ...rest, hip: 19, pitch: .27 };
    default: return idle;
  }
}

// Match the cradle ball center while the right hand owns the socket.
const singleHandCarry: Gesture = { ...cradle, right: [1.6, 10.7, 11.2] };

// Carry owns the first three ticks. Start the load at that last carry sample
// so the right-hand socket eases away from the cradle and reaches full coil at ten.
function chargeLoad(ticks: number) {
  const start = SNOWBALL_COIL_START - 1;
  return smooth((ticks - start) / (10 - start));
}

function loadedThrow(frame: number): Gesture {
  const source = sampleOverhand(frame);
  return {
    hip: coil.hip, pitch: mix(coil.pitch * .5, source.pitch, .65),
    twist: source.twist * .55, roll: -.09 + source.roll * .65,
    left: blendLimb(coil.left, source.left, .55),
    right: [mix(coil.right[0], source.right[0], .5), source.right[1] + 2.2, coil.right[2]],
    leftElbow: blendLimb(elbowBase.left, source.leftElbow, .8),
    rightElbow: blendLimb(elbowBase.right, source.rightElbow, .85),
  };
}

const gatherStandingHip = sampleKneelingGather(0).hip;
const gatherKneelingHip = sampleKneelingGather(.3).hip;

function overhandFollow(contact: Gesture, settle: Gesture, age: number, duration: number, travel: boolean): Gesture {
  const progress = clamp(age / Math.max(1, duration - 1));
  const falloff = smooth(progress);
  const source = sampleOverhand(11 + 7 * progress);
  const amount = (travel ? .32 : .58) * Math.sin(Math.PI * progress);
  return blend({
    ...contact,
    pitch: contact.pitch + (source.pitch - contact.pitch) * amount * (travel ? .35 : .8),
    twist: mix(contact.twist, source.twist * .42, amount * (travel ? .65 : 1)),
    roll: mix(.23, source.roll * .22, amount),
    left: blendLimb(contact.left, source.left, .38 + amount * .4),
    right: blendLimb(contact.right, [source.right[0], source.right[1], 16 + source.right[2] * .28], amount),
    leftElbow: blendLimb(elbowBase.left, source.leftElbow, .65),
    rightElbow: blendLimb(elbowBase.right, source.rightElbow, .75),
  }, settle, falloff);
}

function gatherGesture(progress: number, reduced: boolean): Gesture {
  const source = sampleKneelingGather(progress);
  const kneel = clamp((source.hip - gatherStandingHip) / (gatherKneelingHip - gatherStandingHip));
  const reach = smooth(progress / .3);
  const packing = smooth((progress - .3) / .16);
  const rise = smooth((progress - 2 / 3) * 3);
  const squeeze = reduced ? 0 : .6 * Math.sin((progress - .3) * Math.PI * 13) * packing * (1 - rise);
  const hands = blend(rest, {
    hip: 22 - 12 * kneel,
    pitch: .11 + .52 * kneel + .15 * (source.pitch - .08),
    twist: .05 - .12 * kneel, roll: .08 * kneel,
    left: [-4.4 + packing * .8 + squeeze, 1 + packing * 6, 13],
    right: [4.4 - packing * .8 - squeeze, 1 + packing * 6, 13],
    leftElbow: blendLimb(elbowBase.left, source.leftElbow, .6),
    rightElbow: blendLimb(elbowBase.right, source.rightElbow, .6),
  }, reach);
  return blend(hands, cradle, rise);
}

function winterGesture(actor: CourtActor, sport: SportId, pose: Gesture, reduced: boolean, held: boolean, player?: Player): Gesture {
  const motion = actor.winterMotion;
  if (!motion || !isSnowballSport(sport)) return pose;
  const travel = !!player && !!snowballDodgePhase(player);
  const poseFor = (clip: string, phase = 0) => action({ ...actor, clip }, sport, phase, held, player);
  switch (motion.kind) {
    case "gather": return gatherGesture(motion.progress, reduced);
    case "charge": {
      if (actor.clip === "carry") return pose;
      const load = chargeLoad(motion.ticks);
      return blend(singleHandCarry, loadedThrow(5 + 3 * load), load);
    }
    case "commit": {
      const { elapsed, charge } = motion;
      const lowThrow = actor.clip === "duck" && !travel;
      const load = chargeLoad(charge);
      const time = clamp(elapsed / SNOWBALL_THROW_TICKS);
      const strike = smooth((elapsed - 2) / (SNOWBALL_THROW_TICKS - 2));
      if (travel || lowThrow) {
        const target = travel ? poseFor(player?.snowMove === "slide" ? "slide-release"
          : player?.snowMove ? "jump-release" : "dive-release") : poseFor("low-release");
        const source = sampleOverhand(8 + 2 * strike);
        const ready = { ...pose, leftElbow: source.leftElbow, rightElbow: source.rightElbow };
        return blend(ready, target, strike * (reduced ? .35 : .74));
      }
      const loaded = blend(singleHandCarry, loadedThrow(5 + 3 * Math.max(load, time)), Math.max(load, smooth(time * 2)));
      // The ball leaves at the 11-unit launch point. Reaching all the way
      // to the extended follow-through while still holding it makes the
      // first flight frame jump back towards the thrower.
      const delivery: Gesture = { ...loose, right: [4.6, 7.5, 8] };
      if (reduced) return blend(loaded, delivery, strike);
      const source = sampleOverhand(8 + 2 * strike);
      const arc = blend(loaded, delivery, strike);
      return {
        ...arc,
        left: blendLimb(arc.left, source.left, strike * .35),
        right: [arc.right[0], mix(arc.right[1], source.right[1] + 4, strike * (1 - strike)), arc.right[2]],
        rightElbow: blendLimb(arc.rightElbow ?? elbowBase.right, source.rightElbow, strike * .7),
        roll: mix(loaded.roll ?? 0, source.roll * .6, strike),
      };
    }
    case "release": {
      const { age, duration } = motion;
      const clip = actor.clip;
      const lowThrow = clip.startsWith("low-");
      const contact = travel || clip.endsWith("-release") ? pose : lowThrow ? poseFor("low-release") : loose;
      const travelIdle = player?.snowMove === "slide" ? "slide-glide" : player?.snowMove ? "jump-coil" : "dive-extend";
      const settle = travel ? poseFor(travelIdle) : lowThrow ? low : held ? cradle : rest;
      if (reduced) return pose;
      return overhandFollow(contact, settle, age, duration, travel);
    }
    case "fake": {
      if (!held) return pose;
      if (reduced) return loose;
      const age = motion.age;
      if (age >= 6) return cradle;
      if (age < 3) return overhandFollow(loose, loose, age, 6, false);
      const tell = overhandFollow(loose, loose, 2, 6, false);
      return blend(tell, singleHandCarry, smooth((age - 2) / 3));
    }
  }
}

/** Use the local projection derivative: the trapezoid skews headings near both sidelines. */
export function courtYaw(actor: CourtActor, sport: SportId, x: number, y: number) {
  const origin = unprojectCourt(actor.x, actor.y, sport, actor.snowballMap);
  const ahead = projectCourt(origin.x + x, origin.y + y, sport, actor.snowballMap);
  return Math.atan2(ahead.x - actor.x, (ahead.y - actor.y) * DEPTH_SCALE);
}

const running = new Set(["run", "carry-run", "sprint", "keeper-shuffle", "glide", "burst", "skate", "stickhandle"]);
const mobileUpperBody = new Set([
  "carry", "throw-coil", "throw-windup", "throw-release", "charged-release", "pass-release",
  "throw-follow", "charged-follow", "catch-ready", "catch-contact",
]);
const winterRunning = new Set(["run", "carry-run", "sprint", "keeper-shuffle"]);
export function usesWinterJog(actor: CourtActor, player?: Player) {
  return actor.lift < .75 && !player?.traverse && !player?.slideTicks &&
    (winterRunning.has(actor.clip) || !!player && mobileUpperBody.has(actor.clip)) &&
    (!player || Math.hypot(player.vx, player.vy) > 256);
}
const groundedSlide = new Set(["slide", "slide-release", "slide-glide", "dive-extend", "dive-land", "dive-release", "knockdown"]);
const up = new Vector3(0, 1, 0);
const rightAxis = new Vector3(1, 0, 0);

export function sampleAthleteMotion(
  out: AthleteMotion, actor: CourtActor, sport: SportId, tick: number, reduced: boolean,
  held: boolean, player?: Player, won = false, skin = actor.skin,
) {
  const clip = actor.clip;
  const phase = clamp(actor.phase);
  const winter = isSnowballSport(sport);
  const moving = !!player && Math.hypot(player.vx, player.vy) > 256;
  const skating = sport === "cryptcheck";
  const separateFootwork = moving && mobileUpperBody.has(clip);
  const winterGround = isSnowballSport(sport) && actor.lift < .75 && !player?.traverse && !player?.slideTicks;
  const winterRun = winterGround && winterRunning.has(clip);
  const winterJog = isSnowballSport(sport) && usesWinterJog(actor, player);
  const activeMotion = separateFootwork || running.has(clip) &&
    (clip !== "stickhandle" || moving) && (!winterRun || winterJog);
  const stride = winterJog && player ? winterJogPhase(player.distance)
    : player && (separateFootwork || skating && clip !== "burst") ? player.distance / (256 * (skating ? 37 : 48)) : phase;
  const cycle = stride * Math.PI * 2;
  const rate = activeMotion ? (reduced ? .6 : separateFootwork ? .76 : 1) : 0;
  const direction = actor.heading * Math.PI / 128;
  out.yaw = courtYaw(actor, sport, Math.cos(direction), Math.sin(direction));
  out.stepYaw = winterJog
    ? sampleWinterJog(out.leftFoot, out.rightFoot, actor, sport, out.yaw, stride,
      player?.vx ?? Math.cos(direction), player?.vy ?? Math.sin(direction), reduced)
    : player && activeMotion && Math.abs(player.vx) + Math.abs(player.vy) > 120
      ? courtYaw(actor, sport, player.vx / 256, player.vy / 256) - out.yaw : 0;
  const ready = clip === "idle" || clip === "carry";
  const stance = ready && skin && !won && !activeMotion && !skating && !player?.traverse ? stances[skin] : undefined;
  const basePose = !winter && won && ready
    ? blend(cheer, rest, reduced ? .08 : .12 + .12 * Math.sin(tick * .25))
    : stance && !held && clip === "idle" ? stance : action(actor, sport, phase, held, player);
  const recoil = winter && clip === "hit-recoil";
  const reactionBase = held ? singleHandCarry : (skin ? stances[skin] : rest);
  const fall = winter && (clip === "knockdown-fall" || clip === "knockdown")
    ? snowballFall(snowballRecoil(reactionBase, 0, false, reduced), clip === "knockdown" ? 1 : phase, reduced)
    : undefined;
  const pose = fall?.pose
    ?? (winter && won && clip === "victory" ? snowballVictory(reactionBase, phase, held, reduced)
      : recoil ? snowballRecoil(reactionBase, phase, held, reduced)
      : won && ready ? basePose : winterGesture(actor, sport, basePose, reduced, held, player));
  out.leftElbow = pose.leftElbow;
  out.rightElbow = pose.rightElbow;
  out.roll = pose.roll;
  out.leftKnee = out.rightKnee = undefined;
  const sway = reduced || fall ? 0 : Math.sin(tick * .09 + actor.x * .061);
  // The distance cycle drives the legs through carries and windups without
  // adding a second movement to the hands or to the aiming torso.
  const bodyRate = winterJog && (separateFootwork || held) ? 0 : rate;
  const pump = -Math.cos(cycle) * bodyRate;
  const bounce = bodyRate * Math.abs(Math.sin(cycle)) * (winterJog ? .38 : 1.3);
  out.hip = pose.hip + 5 * smooth((pose.hip - 8) / 11) + (reduced ? 0 : bounce + sway * .38);
  out.twist = pose.twist + pump * .13;
  out.pitch = pose.pitch + bodyRate * .11;
  out.scarf = (reduced ? 0 : sway * .16) + rate * .58;
  out.headTilt = -.46 - pose.pitch * (Math.abs(pose.pitch) > 1 ? .24 : .59) + sway * .045;
  out.left.set(...pose.left);
  out.right.set(...pose.right);
  if (activeMotion && !separateFootwork && !held && !skating) {
    out.left.z += pump * 10;
    out.right.z -= pump * 10;
    out.left.y += Math.max(0, pump) * 4;
    out.right.y += Math.max(0, -pump) * 4;
  }
  const lateral = skating ? 3 * rate * Math.abs(Math.sin(cycle)) : 0;
  const extension = skating ? 7 : 10;
  if (!winterJog) {
    // During stance the planted boot moves back at a constant rate relative
    // to the advancing body. Lift applies only during its return swing.
    const spread = (stance?.spread ?? 7.3) + lateral;
    sampleFoot(out.leftFoot, stride, -spread, extension, rate, skating);
    sampleFoot(out.rightFoot, stride + .5, spread, extension, rate, skating);
    // Offset the support leg when stationary.
    out.leftFoot.z += (1 - rate) * (stance ? 5 : 3.8);
    out.rightFoot.z -= (1 - rate) * (stance ? 4 : 3.8);
  }
  if (stance && skin && isSnowballSport(sport) && clip === "idle" && !held) {
    const [lead, trail, shift] = footwork[skin];
    out.leftFoot.z += lead - 5;
    out.rightFoot.z -= trail - 4;
    out.leftFoot.x += shift;
    out.rightFoot.x += shift;
  }
  if (groundedSlide.has(clip)) {
    out.leftFoot.set(-5.8, 2.3, clip === "knockdown" ? 13 : -13);
    out.rightFoot.set(5.8, 2.7, clip.startsWith("slide") ? 13 : -16);
  }
  if (clip.startsWith("jump-") && actor.lift > 0) {
    out.leftFoot.y += 5;
    out.leftFoot.z += 4;
    out.rightFoot.z -= 6;
  }
  if (player?.traverse && actor.lift > 2) {
    const step = snowballTraversalAction(player.traverse.id, actor.snowballMap) === "climb" ? Math.sin(cycle) : 0;
    out.leftFoot.set(-4.8, 4.5 + Math.max(0, step) * 5, 4 + step * 2);
    out.rightFoot.set(4.8, 4.5 + Math.max(0, -step) * 5, 4 - step * 2);
  }
  if (winter && player && !won && !recoil && !fall) {
    const travel = sampleSnowballTravel(player, reduced, held, actor.snowballMap);
    if (travel) applyTravel(out, actor, sport, player, travel, held, reduced);
  }
  if (sport === "cryptkick" && (clip === "kick" || clip === "pass" || clip === "trap")) {
    const kick = clip === "trap" ? 7 * peak(phase, .3) : phase < .29 ? -8 * smooth(phase / .29) : 16 * peak((phase - .29) / .71, .18);
    out.rightFoot.z = kick;
    out.rightFoot.y += Math.abs(kick) * .31;
  }
  if (fall) {
    out.leftFoot.set(...fall.leftFoot);
    out.rightFoot.set(...fall.rightFoot);
  }
  out.blink = !reduced && !fall && (Math.floor(tick + actor.x * .43) % 153 + 153) % 153 < 5;
  out.exert = clip.includes("release") || clip.includes("recoil") || clip === "power" || clip === "kick" || won;
  out.hockeySweep = clip === "slap-hold" ? -1 : clip === "slap" || clip === "wrist" || clip === "pass"
    ? phase < .33 ? -1 + 3 * phase : (phase - .33) * 1.3 : clip === "poke" ? .25 : 0;
}

function applyTravel(
  out: AthleteMotion, actor: CourtActor, sport: SportId, player: Player,
  { pose, weight }: NonNullable<ReturnType<typeof sampleSnowballTravel>>, held: boolean, reduced: boolean,
) {
  const angle = player.slideHeading * Math.PI / 128;
  const yawDelta = courtYaw(actor, sport, Math.cos(angle), Math.sin(angle)) - out.yaw;
  const legYaw = Math.atan2(Math.sin(yawDelta), Math.cos(yawDelta));
  out.stepYaw = mix(out.stepYaw, Math.max(-.62, Math.min(.62, legYaw)), weight);
  const moveLeg = (foot: Vector3, { ankle, knee }: typeof pose.leftFoot): Limb => {
    foot.set(mix(foot.x, ankle[0], weight), mix(foot.y, ankle[1], weight), mix(foot.z, ankle[2], weight));
    return blendLimb([0, 0, 1], knee, weight * (reduced ? .48 : .82));
  };
  out.leftKnee = moveLeg(out.leftFoot, pose.leftFoot);
  out.rightKnee = moveLeg(out.rightFoot, pose.rightFoot);

  const motion = actor.winterMotion?.kind;
  if (motion === "commit" || motion === "release" || motion === "fake" || actor.clip.endsWith("-release")) return;

  const { pitch, twist, hip } = out;
  const bodyWeight = weight * (held && player.slideTicks ? .75 : 1);
  out.hip = mix(hip, pose.hip, bodyWeight);
  out.pitch = mix(pitch, pose.pitch, bodyWeight);
  out.twist = mix(twist, pose.twist, bodyWeight * (reduced ? .6 : 1));
  out.roll = mix(out.roll ?? 0, pose.roll, bodyWeight * (reduced ? .45 : 1));
  out.headTilt -= .59 * (out.pitch - pitch);

  // A holder's ball stays at the original socket in root space, even as
  // the torso drops or leans. Gather and carry share both wrists.
  const bothHands = actor.clip === "gather" || actor.clip === "carry" || actor.clip === "carry-run";
  const moveWrist = (wrist: Vector3, target: Limb, keepSocket: boolean) => {
    if (!keepSocket) {
      wrist.set(mix(wrist.x, target[0], weight), mix(wrist.y, target[1], weight), mix(wrist.z, target[2], weight));
      return;
    }
    const x = bothHands ? 0 : -1.1;
    const y = bothHands ? 2 : 1.8;
    const z = bothHands ? 3.9 : 4.2;
    wrist.set(wrist.x + x, wrist.y + y, wrist.z + z)
      .applyAxisAngle(rightAxis, pitch).applyAxisAngle(up, twist);
    wrist.y += hip - out.hip;
    wrist.applyAxisAngle(up, -out.twist).applyAxisAngle(rightAxis, -out.pitch);
    wrist.set(wrist.x - x, wrist.y - y, wrist.z - z);
  };
  moveWrist(out.left, pose.left, held && bothHands);
  moveWrist(out.right, pose.right, held);
}

function sampleFoot(out: Vector3, phase: number, x: number, reach: number, rate: number, skating: boolean) {
  const t = phase - Math.floor(phase);
  const balance = .58;
  const swing = Math.max(0, (t - balance) / (1 - balance));
  const fore = t < balance ? 1 - 2 * t / balance : 2 * smooth(swing) - 1;
  out.set(x, 2.3 + Math.sin(swing * Math.PI) * rate * (skating ? 1.2 : 4.2), fore * reach * rate);
}

export function athleteHasFullCharge(sport: SportId, player: Player | undefined, chargeTicks: number) {
  return !!player?.charging && player.chargeTicks >= chargeTicks &&
    (!isSnowballSport(sport) || !player.slideTicks && !player.slideRecovery);
}
