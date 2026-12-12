import { isSnowballSport } from "../sim/sports-spec";
import { COURT } from "../sim/spec";
import type { SportId } from "./contract";
import { SNOW_HALF_LENGTH, SNOW_HALF_WIDTH } from "../sim/modes/snowball/spec";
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

export function projectCourt(u: number, v: number, sport?: SportId) {
  const winter = sport !== undefined && isSnowballSport(sport);
  const view = winter ? SNOW_VIEW : VIEW;
  const halfLength = winter ? SNOW_HALF_LENGTH : COURT.halfLength;
  const halfWidth = winter ? SNOW_HALF_WIDTH : COURT.halfWidth;
  const t = (v + halfWidth) / (2 * halfWidth);
  const left = view.farLeft + t * (view.nearLeft - view.farLeft);
  const right = view.farRight + t * (view.nearRight - view.farRight);
  return {
    x: left + ((u + halfLength) / (2 * halfLength)) * (right - left),
    y: view.farY + t * (view.nearY - view.farY),
  };
}
export function unprojectCourt(x: number, y: number, sport?: SportId) {
  const winter = sport !== undefined && isSnowballSport(sport);
  const view = winter ? SNOW_VIEW : VIEW;
  const halfLength = winter ? SNOW_HALF_LENGTH : COURT.halfLength;
  const t = (y - view.farY) / (view.nearY - view.farY);
  const left = view.farLeft + t * (view.nearLeft - view.farLeft);
  const right = view.farRight + t * (view.nearRight - view.farRight);
  return {
    x: ((x - left) / (right - left)) * 2 * halfLength - halfLength,
    y: (2 * t - 1) * (winter ? SNOW_HALF_WIDTH : COURT.halfWidth),
  };
}
export function screenVectorToWorld(x: number, y: number, sport?: SportId) {
  const center = projectCourt(0, 0, sport);
  const p = unprojectCourt(center.x + x, center.y + y, sport);
  const n = Math.hypot(p.x, p.y);
  return n ? { x: p.x / n, y: p.y / n } : { x: 0, y: 0 };
}
