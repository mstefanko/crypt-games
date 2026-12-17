import { describe, expect, it } from "vitest";
import { lodgeTeamWaypoint } from "../sim/modes/crypt-dodge/lodge-steering";
import { getSnowballMap } from "../sim/modes/snowball/maps";

const lodge = getSnowballMap("lantern-lodge");
const opening = lodge.openings.find(door => door.id === "lodge/south-door")!;
const blocker = opening.center;
// Isolate body steering so the reflected ring paths have equal clearance.
const map = { ...lodge, openings: [opening], blockers: [] };
const offset = (x: number, y: number) => ({ x: blocker.x + x, y: blocker.y + y });

describe("Lodge steering ring", () => {
  it.each([
    { x: -1, y: 0, detourX: -2048, detourY: 3547 },
    { x: 1, y: 0, detourX: 2048, detourY: 3547 },
    { x: 0, y: -1, detourX: 3547, detourY: -2048 },
    { x: 0, y: 1, detourX: 3547, detourY: 2048 },
    { x: -1, y: -1, detourX: -4096, detourY: 0 },
    { x: 1, y: -1, detourX: 4096, detourY: 0 },
    { x: -1, y: 1, detourX: 0, detourY: 4096 },
    { x: 1, y: 1, detourX: 0, detourY: 4096 },
  ])("resolves the symmetric approach ($x, $y) in ring order", ({ x, y, detourX, detourY }) => {
    const diagonal = x !== 0 && y !== 0;
    const startDistance = diagonal ? 3000 : 4600;
    const goalDistance = diagonal ? 7000 : 10000;
    const start = offset(x * startDistance, y * startDistance);
    const goal = offset(-x * goalDistance, -y * goalDistance);

    expect(lodgeTeamWaypoint(start, goal, goal, [start, blocker], [goal], map, () => false))
      .toEqual(offset(detourX, detourY));
  });
});
