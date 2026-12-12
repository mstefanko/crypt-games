import { coverContact, type Point } from "../snowball/geometry";
import { SNOW_SHOT_RADIUS } from "../snowball/spec";
import type { Team } from "../../contract";

const formations = {
  2: [{ x: 198, y: -30 }, { x: 198, y: 30 }],
  3: [{ x: 202, y: -53 }, { x: 198, y: 0 }, { x: 202, y: 53 }],
  4: [
    { x: 202, y: -59 }, { x: 198, y: -21 },
    { x: 210, y: 15 }, { x: 174, y: 57 },
  ],
};

export function snowTeamSpawn(team: Team, rank: number, sideCount = 4) {
  const side = sideCount === 2 ? formations[2] : sideCount === 3 ? formations[3] : formations[4];
  const { x, y } = side[rank];
  return team === 0 ? { x: -x, y } : { x, y: 0 - y };
}

export function snowTeamBallLine(start: Point, end: Point, height: number) {
  return coverContact(start, { x: end.x - start.x, y: end.y - start.y },
    height, SNOW_SHOT_RADIUS);
}
