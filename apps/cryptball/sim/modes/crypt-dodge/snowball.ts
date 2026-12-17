import { coverContact, type Point } from "../snowball/geometry";
import { YARD_MAP, type CompiledSnowballMap } from "../snowball/maps";
import { SNOW_SHOT_RADIUS } from "../snowball/spec";
import { FIXED as F } from "../../rules";
import type { Team } from "../../contract";

/** Legacy Yard-only preview positions in game units for fixtures and HUD tests. */
export function snowTeamSpawn(team: Team, rank: number, sideCount = 4) {
  const { x, y } = (YARD_MAP.teams[sideCount] ?? YARD_MAP.teams[4]!)[team][rank];
  return { x: x / F, y: y / F };
}

export function snowTeamBallLine(start: Point, end: Point, height: number, map: CompiledSnowballMap = YARD_MAP) {
  return coverContact(start, { x: end.x - start.x, y: end.y - start.y },
    height, SNOW_SHOT_RADIUS, height, map);
}
