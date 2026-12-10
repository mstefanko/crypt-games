import { FIXED as F, length } from "../../rules";
import { coverContact, snowballCanStand, type Point } from "../snowball/geometry";
import { SNOW_BODY_RADIUS, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH } from "../snowball/spec";
import { DODGE } from "./spec";

export const SNOW_TEAM_SPAWNS = [
  { x: -205, y: -52 }, { x: -205, y: 52 },
  { x: -110, y: -65 }, { x: -106, y: 66 },
  { x: 205, y: -52 }, { x: 205, y: 52 },
  { x: 115, y: -66 }, { x: 115, y: 62 },
] as const;

export function clampSnowTeamPoint(p: Point, radius = SNOW_BODY_RADIUS) {
  const x = SNOW_HALF_LENGTH * F - radius;
  const y = SNOW_HALF_WIDTH * F - radius;
  return {
    x: Math.round(Math.max(-x, Math.min(x, p.x))),
    y: Math.round(Math.max(-y, Math.min(y, p.y))),
  };
}

export function snowTeamBallLine(start: Point, end: Point, height: number) {
  return coverContact(start, { x: end.x - start.x, y: end.y - start.y },
    height - DODGE.ballRadius, DODGE.ballRadius);
}

export function snowTeamCanPickUp(player: Point, ball: Point) {
  return !coverContact(player, { x: ball.x - player.x, y: ball.y - player.y },
    0, DODGE.ballRadius - 1);
}

export function snowTeamPickupPoint(player: Point, ball: Point) {
  const target = clampSnowTeamPoint(ball);
  if (snowballCanStand(target)) return target;

  // A ball can fit closer to a prop than an athlete can.
  const candidates = [
    [-1, 0], [1, 0], [0, -1], [0, 1],
    [-1, -1], [-1, 1], [1, -1], [1, 1],
  ].map(([x, y]) => clampSnowTeamPoint({ x: ball.x + x * 10 * F, y: ball.y + y * 10 * F }))
    .filter(p => snowballCanStand(p) && snowTeamCanPickUp(p, ball))
    .sort((a, b) => length(a.x - player.x, a.y - player.y) -
      length(b.x - player.x, b.y - player.y));
  return candidates[0] ?? target;
}
