import type { Player } from "../contract";
import { FIXED } from "../../sim/rules";
import { snowballMoveDuration, snowballMoveRecovery } from "../../sim/modes/snowball/movement";
import { YARD_MAP } from "../../sim/modes/snowball/maps";
import { snowballTraversalAction } from "../snowball-map-view";
import { TRAVEL_CURVES } from "./snowball-travel.generated";

type Point = readonly [number, number, number];
type Leg = { ankle: Point; knee: Point };
type TravelPose = {
  hip: number; pitch: number; twist: number; roll: number;
  leftFoot: Leg; rightFoot: Leg; left: Point; right: Point;
};
type TravelSample = { pose: TravelPose; weight: number };

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => { const t = clamp(x); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixPoint = (a: Point, b: Point, t: number): Point => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const mixLeg = (a: Leg, b: Leg, t: number): Leg => ({
  ankle: mixPoint(a.ankle, b.ankle, t), knee: mixPoint(a.knee, b.knee, t),
});

function mixPose(a: TravelPose, b: TravelPose, t: number): TravelPose {
  return {
    hip: mix(a.hip, b.hip, t), pitch: mix(a.pitch, b.pitch, t), twist: mix(a.twist, b.twist, t), roll: mix(a.roll, b.roll, t),
    leftFoot: mixLeg(a.leftFoot, b.leftFoot, t), rightFoot: mixLeg(a.rightFoot, b.rightFoot, t),
    left: mixPoint(a.left, b.left, t), right: mixPoint(a.right, b.right, t),
  };
}

const ready: TravelPose = {
  hip: 26, pitch: .095, twist: -.19, roll: 0, left: [-12, .5, 5], right: [13, -1, -1],
  leftFoot: { ankle: [-7.3, 2.3, 3.8], knee: [0, 0, 1] },
  rightFoot: { ankle: [7.3, 2.3, -3.8], knee: [0, 0, 1] },
};

function source(name: keyof typeof TRAVEL_CURVES, frame: number): TravelPose {
  const rows = TRAVEL_CURVES[name];
  const next = rows.findIndex(row => row[0] >= frame);
  const index = next < 0 ? rows.length - 1 : next;
  const b = rows[index]!;
  const a = rows[Math.max(0, index - 1)]!;
  const amount = a[0] === b[0] ? 0 : clamp((frame - a[0]) / (b[0] - a[0]));
  const value = (i: number) => mix(a[i]!, b[i]!, amount);
  const point = (i: number): Point => [value(i), value(i + 1), value(i + 2)];
  return {
    hip: value(1), pitch: value(2), twist: value(3), roll: value(4),
    leftFoot: { ankle: point(5), knee: point(8) },
    rightFoot: { ankle: point(11), knee: point(14) },
    left: point(17), right: point(20),
  };
}

function adaptLeg(leg: Leg, side: number, height: number, forward: number, reduced: boolean): Leg {
  const [x, y, z] = leg.ankle;
  return {
    ankle: [side * Math.max(4.8, side * x * .83 + 1.8), 2.3 + Math.max(0, y - height) * (reduced ? .32 : .48), z * forward],
    knee: leg.knee,
  };
}

function slide(spent: number, duration: number, recovery: number, reduced: boolean): TravelSample {
  const rise = duration - 3;
  const entering = spent < 4;
  const gliding = spent <= rise;
  const exit = clamp((spent - rise) / (3 + recovery));
  // Accelerate through the source hand plant, then play a complete loop. The
  // exit starts on the same frame as the loop ends and runs through recovery.
  const pose = entering ? source("slideStart", spent <= 2 ? spent * 3 : 6 + (spent - 2) * 9.5)
    : gliding ? source("slideLoop", reduced ? 0 : 60 * (spent - 4) / (rise - 4))
      : source("slideExit", 15 * exit);
  const leftFoot = adaptLeg(pose.leftFoot, -1, 0, .66, reduced);
  const rightFoot = adaptLeg(pose.rightFoot, 1, 0, .86, reduced);
  const hip = 8.8 + pose.hip * .65 + 1.7 * Math.sin(Math.PI * exit);
  const left = pose.left;
  return {
    weight: smooth(spent / 2),
    pose: {
      ...pose, hip, pitch: pose.pitch * .62, twist: pose.twist * .36, roll: pose.roll * .42,
      leftFoot, rightFoot, left: [left[0] * 1.25, left[1] - 3.5 - 3 * smooth((12 - pose.hip) / 9), left[2] - 3.2],
    },
  };
}

function jump(spent: number, duration: number, reduced: boolean): TravelSample {
  const approach = duration - 7;
  const landing = spent >= approach;
  // Start with the preload frame, then keep the tucked hold until descent.
  // Meet Jump_Land on its first frame at ground contact.
  const landProgress = smooth((spent - approach) / (duration - approach));
  const groundAge = Math.max(0, spent - duration);
  const landFrame = groundAge <= 2 ? groundAge * 2.75 : 5.5 + (groundAge - 2) * 5.4;
  const pose = spent < duration ? source("jumpStart", Math.min(12, Math.max(0, spent - 1) * 1.65))
    : source("jumpLand", landFrame);
  const land = landing && spent < duration ? source("jumpLand", 0) : pose;
  const foot = (side: number, leg: Leg, target: Leg) =>
    mixLeg(adaptLeg(leg, side, 0, .8, reduced), adaptLeg(target, side, 0, .8, reduced), landProgress);
  return {
    weight: smooth(spent / 1.5),
    pose: {
      ...pose,
      hip: 7 + mix(pose.hip, land.hip, landProgress) * .65,
      pitch: mix(pose.pitch, land.pitch, landProgress) * .75,
      twist: pose.twist * .4, roll: pose.roll * .48,
      leftFoot: foot(-1, pose.leftFoot, land.leftFoot),
      rightFoot: foot(1, pose.rightFoot, land.rightFoot),
    },
  };
}

function cross(player: Player, id: NonNullable<Player["traverse"]>["id"], spent: number, duration: number,
  reduced: boolean, held: boolean, map: typeof YARD_MAP): TravelSample {
  const land = () => {
    const sample = jump(Math.max(spent, duration), duration, reduced);
    const initialBend = 1 - smooth((spent - duration) / 4);
    sample.pose.hip -= 4 * initialBend;
    sample.pose.pitch += .25 * initialBend;
    return sample;
  };
  if (spent >= duration) return land();

  const climb = snowballTraversalAction(id, map) === "climb";
  const prop = map.cover.find(cover => cover.id === id)!;
  const origin = player.traverse!.startY / FIXED;
  const direction = origin < prop.y ? 1 : -1;
  const entry = prop.y - direction * prop.depth / 2;
  const fromEntry = (player.y / FIXED - entry) * direction;
  // Time the palm to the near edge and the passing knee to the top.
  const plantFrame = climb ? 6 : 5;
  const topFrame = climb ? 13 : 12;
  const endFrame = climb ? 20 : 22;
  const frame = fromEntry < 0 ? mix(0, plantFrame, clamp((player.y / FIXED - origin) * direction / Math.abs(origin - entry)))
    : fromEntry < prop.depth ? mix(plantFrame, topFrame, fromEntry / prop.depth)
      : mix(topFrame, endFrame, clamp((fromEntry - prop.depth) / 9));
  const fixed = source(climb ? "climb" : "vault", frame);
  const plant = smooth((frame - 1) / 4) * (1 - smooth((frame - topFrame) / 6));
  const tuck = smooth(frame / 5) * (1 - smooth((frame - topFrame) / (endFrame - topFrame)));
  const height = Math.max(0, fixed.hip - 25);
  // The root already follows the lifted court path. Keep only the local fold.
  const leftFoot = adaptLeg(fixed.leftFoot, -1, height, .6, reduced);
  const rightFoot = adaptLeg(fixed.rightFoot, 1, height, .6, reduced);
  const left = held && !climb ? fixed.right : fixed.left;
  const pose: TravelPose = {
    ...fixed, hip: 22 - (climb ? 4 : 7) * tuck,
    pitch: fixed.pitch * .63, twist: fixed.twist * (climb ? .19 : .44),
    roll: fixed.roll * (climb ? .19 : .36), leftFoot, rightFoot,
    left: [held && !climb ? -left[0] : left[0], left[1] * .7, mix(left[2], 17, plant)],
    right: [fixed.right[0], fixed.right[1] * .7, climb ? fixed.right[2] : mix(fixed.right[2], 17, plant)],
  };
  const landing = smooth((spent - duration + 4) / 4);
  return { weight: smooth(spent / 4), pose: landing ? mixPose(pose, land().pose, landing) : pose };
}

/** Move counters are the presentation clock, including during rollback and prediction. */
export function sampleSnowballTravel(player: Player, reduced: boolean, held: boolean, map = YARD_MAP): TravelSample | undefined {
  if (!player.slideTicks && !player.slideRecovery) return;
  const duration = snowballMoveDuration(player, map);
  const recovery = snowballMoveRecovery(player);
  const spent = player.slideTicks ? duration - player.slideTicks : duration + recovery - player.slideRecovery;
  const travel = player.traverse ? cross(player, player.traverse.id, spent, duration, reduced, held, map)
    : player.snowMove === "slide" ? slide(spent, duration, recovery, reduced)
      : player.snowMove ? jump(spent, duration, reduced) : undefined;
  const settle = smooth((spent - duration - recovery + 5) / 5);
  if (travel && settle) travel.pose = mixPose(travel.pose, ready, settle);
  return travel;
}
