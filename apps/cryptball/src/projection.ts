import { isHighlandMap } from "../sim/modes/snowball/maps/types";
import { isSnowballSport } from "../sim/sports-spec";
import { COURT } from "../sim/spec";
import type { SportId } from "./contract";
import { YARD_MAP, type CompiledSnowballMap } from "../sim/modes/snowball/maps";
import { timberGround } from "../sim/modes/snowball/terrain";
export { aimHeading } from "./rules";
/** Registered to arena-empty.png, resized from 1536×1024 to 640×400.
 * Far floor corners (292,338)/(1243,338), near (108,781)/(1430,781).
 * Project the indoor rectangle and the clipped winter clearing separately. */
export const VIEW = {
  width: 640,
  height: 400,
  originX: 320.25,
  farY: 132,
  nearY: 305,
  farLeft: 122,
  farRight: 518,
  nearLeft: 45,
  nearRight: 596,
} as const;

const SNOW_VIEW = {
  farY: 126,
  nearY: 316,
  farLeft: 112,
  farRight: 528,
  nearLeft: 31,
  nearRight: 609,
} as const;

const snowViews = new WeakMap<CompiledSnowballMap, Record<keyof typeof SNOW_VIEW, number>>();
function courtGeometry(sport: SportId | undefined, map: CompiledSnowballMap) {
  if (sport === undefined || !isSnowballSport(sport)) return { view: VIEW, halfLength: COURT.halfLength, halfWidth: COURT.halfWidth };
  const { halfLength, halfWidth } = map.bounds;
  let view = snowViews.get(map);
  if (!view) {
    const x = halfLength / YARD_MAP.bounds.halfLength;
    const y = halfWidth / YARD_MAP.bounds.halfWidth;
    view = map === YARD_MAP ? SNOW_VIEW : {
      farLeft: 320 + (SNOW_VIEW.farLeft - 320) * x,
      farRight: 320 + (SNOW_VIEW.farRight - 320) * x,
      nearLeft: 320 + (SNOW_VIEW.nearLeft - 320) * x,
      nearRight: 320 + (SNOW_VIEW.nearRight - 320) * x,
      farY: 221 + (SNOW_VIEW.farY - 221) * y,
      nearY: 221 + (SNOW_VIEW.nearY - 221) * y,
    };
    snowViews.set(map, view);
  }
  return { view, halfLength: halfLength / 256, halfWidth: halfWidth / 256 };
}

export function projectCourt(u: number, v: number, sport?: SportId, map = YARD_MAP) {
  const { view, halfLength, halfWidth } = courtGeometry(sport, map);
  const t = (v + halfWidth) / (2 * halfWidth);
  const left = view.farLeft + t * (view.nearLeft - view.farLeft);
  const right = view.farRight + t * (view.nearRight - view.farRight);
  return {
    x: left + ((u + halfLength) / (2 * halfLength)) * (right - left),
    y: view.farY + t * (view.nearY - view.farY),
  };
}

export function snowballGroundLift(x: number, y: number, map = YARD_MAP) {
  return isHighlandMap(map.identity.id) ? timberGround(x, y) : 0;
}

export function unprojectCourt(x: number, y: number, sport?: SportId, map = YARD_MAP) {
  const { view, halfLength, halfWidth } = courtGeometry(sport, map);
  const t = (y - view.farY) / (view.nearY - view.farY);
  const left = view.farLeft + t * (view.nearLeft - view.farLeft);
  const right = view.farRight + t * (view.nearRight - view.farRight);
  return {
    x: ((x - left) / (right - left)) * 2 * halfLength - halfLength,
    y: (2 * t - 1) * halfWidth,
  };
}
export function screenVectorToWorld(x: number, y: number, sport?: SportId, map = YARD_MAP) {
  const center = projectCourt(0, 0, sport, map);
  const p = unprojectCourt(center.x + x, center.y + y, sport, map);
  const n = Math.hypot(p.x, p.y);
  return n ? { x: p.x / n, y: p.y / n } : { x: 0, y: 0 };
}
