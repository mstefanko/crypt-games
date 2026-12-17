import { expect, it } from "vitest";
import { FIXED as F } from "../sim/rules";
import { compileSnowballMap, getSnowballMap, resolveSnowballMap, type MapPoint } from "../sim/modes/snowball/maps";
import { TIMBER_PASS_SITES, timberPassDocument } from "../sim/modes/snowball/maps/timber-pass";
import { routeSnowballModular, snowballNavigationStats } from "../sim/modes/snowball/navigation";
import {
  NAVIGATION_BODY, navigationContains, navigationSweepClear, openingApproachReach, snowballClearingLimits,
} from "../sim/modes/snowball/navigation-geometry";

const map = getSnowballMap("timber-pass");
const limits = snowballClearingLimits(map.bounds, NAVIGATION_BODY);
const sites = TIMBER_PASS_SITES.map(({ x, y }) => ({ x: x * F, y: y * F }));

function canStand(point: MapPoint) {
  return navigationContains(limits, point) && navigationSweepClear(point, point, map.blockers);
}

function routeReaches(start: MapPoint, goal: MapPoint) {
  let current = start;
  for (let i = 0; i < 96; i++) {
    if (current.x === goal.x && current.y === goal.y) return true;
    const { waypoint } = routeSnowballModular(current, goal, map);
    if (current === waypoint || !canStand(waypoint) || !navigationSweepClear(current, waypoint, map.blockers)) return false;
    current = waypoint;
  }
  return false;
}

it("round-trips the fixed Timber Pass output through trusted resolution", () => {
  expect(map.identity).toEqual({
    schemaVersion: 1, catalogueVersion: 3, id: "timber-pass", revision: 1,
    digest: "9d663eae0cf97d3fa89cc9e8cdf75cd5d1a55d675ed7df0a235ef294bb8ba62a",
  });
  expect(getSnowballMap("timber-pass")).toBe(map);
  expect(resolveSnowballMap({ ...map.identity })).toBe(map);
  expect(() => resolveSnowballMap({ ...map.identity, revision: 2 })).toThrow("Incompatible Snowball map identity");
  expect(compileSnowballMap(timberPassDocument()).canonicalDocument).toBe(map.canonicalDocument);
  expect(compileSnowballMap(JSON.parse(map.canonicalDocument))).toEqual(map);
  expect(map.bounds).toMatchObject({ halfLength: 480 * F, halfWidth: 270 * F });
  expect(snowballNavigationStats(map)?.rasterCells).toBe(2304);
});

it("reserves legal starts, two escape directions and standing cover in every formation", () => {
  const walks = [[36, 0], [-36, 0], [0, 36], [0, -36]] as const;
  const cover = map.blockers.filter(blocker => blocker.height >= 34 * F);

  function checkFormation(formation: readonly MapPoint[], count: number) {
    expect(formation).toHaveLength(count);
    for (const [i, start] of formation.entries()) {
      expect(canStand(start)).toBe(true);
      expect(formation.slice(0, i).every(p => Math.hypot(p.x - start.x, p.y - start.y) >= 2 * NAVIGATION_BODY)).toBe(true);
      const escapes = walks.map(([x, y]) => ({ x: start.x + x * F, y: start.y + y * F }))
        .filter(goal => canStand(goal) && navigationSweepClear(start, goal, map.blockers));
      expect(escapes.length).toBeGreaterThanOrEqual(2);
      expect(cover.some(({ rect }) => Math.hypot(
        Math.max(rect.x - start.x, start.x - rect.x - rect.width, 0),
        Math.max(rect.y - start.y, start.y - rect.y - rect.height, 0),
      ) <= 60 * F)).toBe(true);
    }
  }

  for (const count of [2, 3, 4, 5, 6, 7, 8]) checkFormation(map.royale[count]!, count);
  for (const count of [2, 3, 4]) {
    const [left, right] = map.teams[count]!;
    expect(left.every(({ x }) => x < 0)).toBe(true);
    expect(right.every(({ x }) => x > 0)).toBe(true);
    checkFormation([...left, ...right], 2 * count);
  }
});

it("routes each start to every public district site and connects both Lodge doors", () => {
  expect(sites.filter(p => p.y < -90 * F)).toHaveLength(4);
  expect(sites.filter(p => p.y > 90 * F)).toHaveLength(4);
  expect(sites.every(canStand)).toBe(true);
  for (const [i, site] of sites.entries()) {
    const next = sites[(i + 1) % sites.length];
    expect(routeReaches(site, next)).toBe(true);
    expect(routeReaches(next, site)).toBe(true);
  }

  const starts = new Map([
    ...Object.values(map.royale).flatMap(formation => formation ?? []),
    ...Object.values(map.teams).flatMap(formation => formation?.flat() ?? []),
  ].map(point => [`${point.x},${point.y}`, point] as const));
  for (const start of starts.values()) {
    for (const site of sites) expect(routeReaches(start, site)).toBe(true);
  }

  expect(map.openings.map(({ id }) => id)).toEqual(["lodge/south-door", "lodge/west-door"]);
  const indoors = { x: -65 * F, y: -12 * F };
  expect(canStand(indoors)).toBe(true);
  for (const { center, outward, depth } of map.openings) {
    const reach = openingApproachReach(depth);
    const approach = { x: center.x + outward.x * reach, y: center.y + outward.y * reach };
    const team = outward.x < 0 ? 0 : 1;
    expect(routeReaches(map.teams[2]![team][0], approach)).toBe(true);
    expect(routeReaches(approach, indoors)).toBe(true);
    expect(routeReaches(indoors, approach)).toBe(true);
  }
});
