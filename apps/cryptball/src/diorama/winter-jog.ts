import { DEPTH_SCALE } from "@onepage/game-runtime-three";
import type { Vector3 } from "three";
import { SNOWBALL_RUN_CYCLE_DISTANCE } from "../animation";
import type { SportId } from "../contract";
import { projectCourt, unprojectCourt } from "../projection";
import type { CourtActor } from "./types";
import { JOG_CURVES } from "./winter-jog-data";

const cycleDistance = SNOWBALL_RUN_CYCLE_DISTANCE / 256;
const plantDuration = .25;
const footHeight = 2.3;
// The winter rig scales its local horizontal coordinates before projecting.
export const WINTER_RIG_SCALE = .82;
const turn = 2 * Math.PI;
const wrap = (value: number, period: number) => ((value % period) + period) % period;
const mix = (from: number, to: number, t: number) => from + (to - from) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);

export function winterJogPhase(distance: number) {
  return wrap(distance, SNOWBALL_RUN_CYCLE_DISTANCE) / SNOWBALL_RUN_CYCLE_DISTANCE;
}

function swingValue(curve: readonly number[], channel: number, phase: number) {
  const intervals = (curve.length - 1) / 3 - 1;
  const index = phase * intervals;
  const frame = Math.min(Math.floor(index), intervals - 1);
  const offset = 1 + 3 * frame + channel;
  return mix(curve[offset]!, curve[offset + 3]!, index - frame) / 100;
}

/** Samples aim-relative boots, then converts them into the rig's turned hip frame. */
export function sampleWinterJog(
  left: Vector3, right: Vector3, actor: CourtActor, sport: SportId, aimYaw: number,
  stride: number, vx: number, vy: number, reduced: boolean,
) {
  const speed = Math.hypot(vx, vy);
  const dx = vx / speed;
  const dy = vy / speed;
  const origin = unprojectCourt(actor.x, actor.y, sport, actor.snowballMap);
  const ahead = projectCourt(origin.x + dx, origin.y + dy, sport, actor.snowballMap);
  const travelYaw = Math.atan2(ahead.x - actor.x, (ahead.y - actor.y) * DEPTH_SCALE);
  // The pelvis gives slightly toward either side and returns to aim on a backpedal.
  const stepYaw = .22 * Math.sin(travelYaw - aimYaw);
  const legYaw = aimYaw + stepYaw;
  const sin = Math.sin(legYaw), cos = Math.cos(legYaw);
  const aim = actor.heading * Math.PI / 128;
  const aimX = Math.cos(aim), aimY = Math.sin(aim);
  const direction = wrap(aim - Math.atan2(dy, dx), turn) * 8 / turn;
  const sector = Math.floor(direction) % 8;
  const blend = smooth(direction - Math.floor(direction));
  const from = JOG_CURVES[sector]!;
  const to = JOG_CURVES[(sector + 1) % 8]!;

  function foot(target: Vector3, side: 0 | 1) {
    // Run prints use the same 0 and .5 phase boundaries. The right foot
    // has the same clock half a cycle later, regardless of travel direction.
    const phase = wrap(stride - side * .5, 1);
    const a = from[side], b = to[side];
    let along = plantDuration / 2 - phase;
    let across = mix(a[0], b[0], blend) * .14;
    let lift = 0;
    if (phase > plantDuration) {
      const swing = (phase - plantDuration) / (1 - plantDuration);
      const progress = smooth(swing);
      const weight = (4 * swing * (1 - swing)) ** 2;
      const sampledProgress = mix(swingValue(a, 0, swing), swingValue(b, 0, swing), blend);
      // Match the planted velocity at both ends of the swing. The donor
      // advances the boot at a different point in a strafe and a backpedal.
      along += progress + (sampledProgress - progress) * .14 * weight;
      across += mix(swingValue(a, 1, swing), swingValue(b, 1, swing), blend) * 19 * weight;
      lift = mix(swingValue(a, 2, swing), swingValue(b, 2, swing), blend) *
        Math.min(1, 10 * swing, 10 * (1 - swing)) * (reduced ? 8 : 17);
    }

    // Project the contact at its actual court depth. A contact advances
    // backward in rig space by exactly the distance the root moved forward.
    const offset = along * cycleDistance;
    const contactX = origin.x + dx * offset, contactY = origin.y + dy * offset;
    const point = projectCourt(contactX, contactY, sport, actor.snowballMap);
    // Orient the offsets at the contact itself so they also stay fixed
    // through the trapezoid's perspective skew during a straight plant.
    const travel = projectCourt(contactX + dx, contactY + dy, sport, actor.snowballMap);
    const facing = projectCourt(contactX + aimX, contactY + aimY, sport, actor.snowballMap);
    const acrossYaw = Math.atan2(travel.x - point.x, (travel.y - point.y) * DEPTH_SCALE);
    const spreadYaw = Math.atan2(facing.x - point.x, (facing.y - point.y) * DEPTH_SCALE);
    const spread = side ? 4.6 : -4.6;
    const x = (point.x - actor.x) / WINTER_RIG_SCALE + across * Math.cos(acrossYaw) + spread * Math.cos(spreadYaw);
    const z = (point.y - actor.y) * DEPTH_SCALE / WINTER_RIG_SCALE - across * Math.sin(acrossYaw) - spread * Math.sin(spreadYaw);
    // Inverse rotation here cancels the rig's subsequent step-frame rotation.
    target.set(cos * x - sin * z, footHeight + lift, sin * x + cos * z);
  }

  foot(left, 0);
  foot(right, 1);
  // The donor's crossover step is too long for the short Alpine legs.
  // Transfer the correction between swinging boots, never the planted one.
  // This keeps a lateral shuffle clear of the other knee and inside a split.
  const gap = right.x - left.x;
  const correction = Math.max(5.5, Math.min(21, gap)) - gap;
  if (correction) {
    const t = wrap(stride, 1);
    const freeLeft = t < .5 ? smooth(Math.max(0, (t - plantDuration) / (.5 - plantDuration)))
      : 1 - smooth(Math.max(0, (t - .5 - plantDuration) / (.5 - plantDuration)));
    left.x -= correction * freeLeft;
    right.x += correction * (1 - freeLeft);
  }
  return stepYaw;
}
