import { Vector3 } from "three";
import { DEPTH_SCALE } from "@onepage/game-runtime-three";
import type { Player, SportId } from "../contract";
import { projectCourt, unprojectCourt } from "../projection";
import { isSnowballSport } from "../../sim/sports-spec";
import type { CourtActor } from "./types";

/** Pose coordinates in the miniature's own rig space. The hands are solved
 * relative to the chest, and the independently aimed feet to the footprint. */
type Limb = readonly [number, number, number];
type Gesture = { hip: number; pitch: number; twist: number; left: Limb; right: Limb };
const rest: Gesture = { hip: 22, pitch: .04, twist: 0, left: [-12, 2, 3], right: [12, 2, 3] };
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
const blend = (a: Gesture, b: Gesture, t: number): Gesture => ({
  hip: mix(a.hip, b.hip, t), pitch: mix(a.pitch, b.pitch, t), twist: mix(a.twist, b.twist, t),
  left: blendLimb(a.left, b.left, t), right: blendLimb(a.right, b.right, t),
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
  leftFoot: Vector3;
  rightFoot: Vector3;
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

function action(actor: CourtActor, sport: SportId, phase: number, held: boolean, player?: Player): Gesture {
  const idle = held ? cradle : rest;
  if (player?.traverse && actor.lift > 2) {
    if (player.traverse.id === "yard-shed") {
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

/** Use the local projection derivative: the trapezoid skews headings near both sidelines. */
export function courtYaw(actor: CourtActor, sport: SportId, x: number, y: number) {
  const origin = unprojectCourt(actor.x, actor.y, sport);
  const ahead = projectCourt(origin.x + x, origin.y + y, sport);
  return Math.atan2(ahead.x - actor.x, (ahead.y - actor.y) * DEPTH_SCALE);
}

const running = new Set(["run", "carry-run", "sprint", "keeper-shuffle", "glide", "burst", "skate", "stickhandle"]);
const mobileUpperBody = new Set([
  "carry", "throw-coil", "throw-windup", "throw-release", "charged-release", "pass-release",
  "throw-follow", "charged-follow", "catch-ready", "catch-contact",
]);
const groundedSlide = new Set(["slide", "slide-release", "slide-glide", "dive-extend", "dive-land", "dive-release", "knockdown"]);
export function sampleAthleteMotion(
  out: AthleteMotion, actor: CourtActor, sport: SportId, tick: number, reduced: boolean,
  held: boolean, player?: Player, won = false,
) {
  const clip = actor.clip;
  const phase = clamp(actor.phase);
  const moving = !!player && Math.hypot(player.vx, player.vy) > 256;
  const skating = sport === "cryptcheck";
  const separateFootwork = moving && mobileUpperBody.has(clip);
  const activeMotion = separateFootwork || running.has(clip) && (clip !== "stickhandle" || moving);
  const stride = player && (separateFootwork || skating && clip !== "burst") ? player.distance / (256 * (skating ? 37 : 48)) : phase;
  const cycle = stride * Math.PI * 2;
  const rate = activeMotion ? (reduced ? .6 : separateFootwork ? .76 : 1) : 0;
  const direction = actor.heading * Math.PI / 128;
  out.yaw = courtYaw(actor, sport, Math.cos(direction), Math.sin(direction));
  out.stepYaw = player && activeMotion && Math.abs(player.vx) + Math.abs(player.vy) > 120
    ? courtYaw(actor, sport, player.vx / 256, player.vy / 256) - out.yaw : 0;
  const pose = won && (clip === "idle" || clip === "carry")
    ? blend(cheer, rest, reduced ? .08 : .12 + .12 * Math.sin(tick * .25))
    : action(actor, sport, phase, held, player);
  const sway = reduced ? 0 : Math.sin(tick * .09 + actor.x * .061);
  const pump = Math.sin(cycle) * rate;
  out.hip = pose.hip + (reduced ? 0 : rate * Math.abs(Math.sin(cycle)) * 1.3 + sway * .38);
  out.twist = pose.twist + pump * .13;
  out.pitch = pose.pitch + rate * .11;
  out.scarf = (reduced ? 0 : sway * .16) + rate * .58;
  out.headTilt = -.27 - pose.pitch * (Math.abs(pose.pitch) > 1 ? .24 : .59) + sway * .045;
  out.left.set(...pose.left);
  out.right.set(...pose.right);
  if (activeMotion && !held && !skating) {
    out.left.z += pump * 7;
    out.right.z -= pump * 7;
    out.left.y += Math.max(0, pump) * 4;
    out.right.y += Math.max(0, -pump) * 4;
  }
  const lateral = skating ? 3 * rate * Math.abs(Math.sin(cycle)) : 0;
  const extension = skating ? 5 : 7;
  // During stance the planted boot moves back at a constant rate relative to
  // the advancing body. Lift applies only during its return swing.
  sampleFoot(out.leftFoot, stride, -4.6 - lateral, extension, rate, skating);
  sampleFoot(out.rightFoot, stride + .5, 4.6 + lateral, extension, rate, skating);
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
    const step = player.traverse.id === "yard-shed" ? Math.sin(cycle) : 0;
    out.leftFoot.set(-4.8, 4.5 + Math.max(0, step) * 5, 4 + step * 2);
    out.rightFoot.set(4.8, 4.5 + Math.max(0, -step) * 5, 4 - step * 2);
  }
  if (sport === "cryptkick" && (clip === "kick" || clip === "pass" || clip === "trap")) {
    const kick = clip === "trap" ? 7 * peak(phase, .3) : phase < .29 ? -8 * smooth(phase / .29) : 16 * peak((phase - .29) / .71, .18);
    out.rightFoot.z = kick;
    out.rightFoot.y += Math.abs(kick) * .31;
  }
  out.blink = !reduced && (Math.floor(tick + actor.x * .43) % 153 + 153) % 153 < 5;
  out.exert = clip.includes("release") || clip.includes("recoil") || clip === "power" || clip === "kick" || won;
  out.hockeySweep = clip === "slap-hold" ? -1 : clip === "slap" || clip === "wrist" || clip === "pass"
    ? phase < .33 ? -1 + 3 * phase : (phase - .33) * 1.3 : clip === "poke" ? .25 : 0;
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
