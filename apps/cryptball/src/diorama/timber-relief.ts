import { isHighlandMap } from "../../sim/modes/snowball/maps/types";
import { artPoint, DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import type { Matrix4, Vector3 } from "three";
import type { CompiledSnowballMap } from "../../sim/modes/snowball/maps";
import { timberGround } from "../../sim/modes/snowball/terrain";
import { unprojectCourt } from "../projection";
import { tint } from "./winter-mesh";

export type GroundLift = (x: number, y: number) => number;

const artLifts = new WeakMap<CompiledSnowballMap, GroundLift>();

export function timberArtLift(map?: CompiledSnowballMap): GroundLift | undefined {
  if (!map || !isHighlandMap(map.identity.id)) return;
  let lift = artLifts.get(map);
  if (!lift) {
    lift = (x, y) => {
      const world = unprojectCourt(x, y, "snowball", map);
      return timberGround(world.x, world.y);
    };
    artLifts.set(map, lift);
  }
  return lift;
}

export function slopeSnow(color: number, x: number, y: number) {
  const dx = (timberGround(x + 1, y) - timberGround(x - 1, y)) / 2;
  const dy = (timberGround(x, y + 1) - timberGround(x, y - 1)) / 2;
  const facing = .65 * dx + .95 * dy;
  return facing < 0 ? tint(color, 0x627da8, Math.min(.48, -facing * 1.6))
    : tint(color, 0xffeee9, Math.min(.38, facing * 1.6));
}

/** Fit a ground mark to the local slope while preserving its horizontal footprint. */
export function groundMark(matrix: Matrix4, point: Vector3, x: number, y: number, lift: number, ground?: GroundLift) {
  matrix.setPosition(artPoint(x, y, lift + (ground?.(x, y) ?? 0), point));
  if (!ground) return;
  const dx = (ground(x + 1, y) - ground(x - 1, y)) * LIFT_SCALE / 2;
  const dz = (ground(x, y + 1) - ground(x, y - 1)) * LIFT_SCALE / (2 * DEPTH_SCALE);
  const e = matrix.elements;
  e[1] += e[0] * dx + e[2] * dz;
  e[5] += e[4] * dx + e[6] * dz;
  e[9] += e[8] * dx + e[10] * dz;
}
