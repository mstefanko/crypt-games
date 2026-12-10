import { FIXED as F } from "../../rules";
import { coverContact, type Point } from "../snowball/geometry";
import { SNOW_BODY_RADIUS, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH } from "../snowball/spec";
import type { Team } from "../../contract";
import { DODGE } from "./spec";

const formation = [
  { x: 202, y: -59 }, { x: 198, y: -21 },
  { x: 210, y: 15 }, { x: 174, y: 57 },
] as const;

export function snowTeamSpawn(team: Team, slot: number) {
  const { x, y } = formation[slot];
  return team === 0 ? { x: -x, y } : { x, y: -y };
}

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
