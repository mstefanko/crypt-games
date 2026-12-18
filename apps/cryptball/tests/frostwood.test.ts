import { expect, it } from "vitest";
import { FIXED as F } from "../sim/rules";
import { createCryptballSession, getFrostwoodMap, getSnowballMap, resolveSnowballMap } from "../sim/session";
import { snowballSearchGoal } from "../sim/modes/snowball/ai";
import { compileSnowballMap, type CompiledSnowballMap, type MapPoint } from "../sim/modes/snowball/maps";
import { frostwoodDocument } from "../sim/modes/snowball/maps/frostwood";
import { TIMBER_PASS_SITES } from "../sim/modes/snowball/maps/timber-pass";
import { FROSTWOOD_SEEDS } from "../sim/modes/snowball/maps/types";
import { snowballUphillScale } from "../sim/modes/snowball/movement";
import { routeSnowballModular } from "../sim/modes/snowball/navigation";
import { navigationSweepClear, openingApproachReach } from "../sim/modes/snowball/navigation-geometry";

it("builds repeatable geometry and keeps a trusted reference for each public seed", () => {
  expect(FROSTWOOD_SEEDS).toEqual(Array.from({ length: 64 }, (_, i) => i + 1));
  const first = getFrostwoodMap(1);
  const seventh = getFrostwoodMap(7);
  expect(getSnowballMap("frostwood")).toBe(first);
  expect(first.cover).not.toEqual(seventh.cover);
  expect(first.identity.digest).toBe("b8322b713600dd632c3da83adf52b0654f02e20442283838fa40f55a3a8b7bff");
  expect(seventh.identity.digest).toBe("bbfa814ad449a8e6a26de1e0492f25801fae51cb62e29b26bfdcce9500ba5b70");
  for (const map of [first, seventh]) {
    expect(compileSnowballMap(frostwoodDocument(map.identity.revision))).toEqual(map);
    expect(resolveSnowballMap({ ...map.identity })).toBe(map);
  }
  for (const seed of [0, 65, 1.5, NaN, Infinity]) {
    expect(() => getFrostwoodMap(seed)).toThrow("Unsupported Frostwood seed");
    expect(() => resolveSnowballMap({ ...seventh.identity, revision: seed })).toThrow("Unsupported Frostwood seed");
  }
  expect(() => resolveSnowballMap({ ...seventh.identity, digest: first.identity.digest })).toThrow("Incompatible Snowball map identity");
  expect(() => resolveSnowballMap({ ...seventh.identity, extra: true })).toThrow("Incompatible Snowball map identity");
});

it.each(["snowball", "snowball-teams"] as const)("restores a concealed %s session on seed 7", sportId => {
  const snowballMap = getFrostwoodMap(7);
  const options = { sportId, snowballMap, snowballConcealment: true, seed: 41 };
  const room = createCryptballSession(options);
  room.step();
  const checkpoint = room.capture();
  const restored = createCryptballSession(options);
  restored.restore(structuredClone(checkpoint));
  room.step();
  restored.step();
  expect(restored.capture()).toEqual(room.capture());

  const otherSeed = createCryptballSession({ ...options, snowballMap: getFrostwoodMap(1) });
  const before = otherSeed.capture();
  expect(() => otherSeed.restore(checkpoint)).toThrow("Checkpoint Snowball map differs from the session map");
  expect(otherSeed.capture()).toEqual(before);
  expect(() => createCryptballSession({ ...options, snowballMap: { ...snowballMap } }))
    .toThrow("Unsupported Snowball map for sport");
});

function expectWalk(map: CompiledSnowballMap, start: MapPoint, goal: MapPoint) {
  let current = start;
  for (let step = 0; step < 96; step++) {
    if (current.x === goal.x && current.y === goal.y) return;
    const { waypoint } = routeSnowballModular(current, goal, map);
    expect(waypoint).not.toEqual(current);
    expect(navigationSweepClear(current, waypoint, map.blockers)).toBe(true);
    current = waypoint;
  }
  expect(current).toEqual(goal);
}

it("supports every formation size and routes patrols through both Lodge doors", () => {
  const map = getFrostwoodMap(7);
  for (let count = 2; count <= 8; count++) expect(map.royale[count]).toHaveLength(count);
  for (let count = 2; count <= 4; count++) {
    const [left, right] = map.teams[count]!;
    expect(left).toHaveLength(count);
    expect(right).toHaveLength(count);
  }

  const sites = TIMBER_PASS_SITES.map(({ x, y }) => ({ x: x * F, y: y * F }));
  const patrolStart = snowballSearchGoal(map, 0, 0);
  expect(patrolStart).toEqual(sites[1]);
  expectWalk(map, map.royale[8]![0], patrolStart);
  expectWalk(map, map.teams[4]![1][0], patrolStart);
  expect(map.openings.map(({ id }) => id)).toEqual(["lodge/south-door", "lodge/west-door"]);
  const lodgeSite = sites.at(-1)!;
  for (const { center, outward, depth } of map.openings) {
    const reach = openingApproachReach(depth);
    const approach = { x: center.x + outward.x * reach, y: center.y + outward.y * reach };
    expectWalk(map, approach, lodgeSite);
    expectWalk(map, lodgeSite, approach);
  }
});

it("uses the shared highland slope for movement", () => {
  const map = getFrostwoodMap(7);
  const point = { x: 240 * F, y: -155 * F };
  expect(snowballUphillScale(point, { x: 0, y: -1 }, map)).toBeLessThan(1);
  expect(snowballUphillScale(point, { x: 0, y: 1 }, map)).toBe(1);
});

it("uses the patrol timing for the current map when switching highlands", () => {
  const timber = getSnowballMap("timber-pass");
  const frostwood = getFrostwoodMap(7);
  const tick = 173;
  // Frostwood has already reached the second leg while Timber Pass
  // is still routing around cover on the first.
  const siteAt = (index: number) => ({ x: TIMBER_PASS_SITES[index].x * F, y: TIMBER_PASS_SITES[index].y * F });
  expect(snowballSearchGoal(timber, tick, 0)).toEqual(siteAt(1));
  expect(snowballSearchGoal(frostwood, tick, 0)).toEqual(siteAt(2));
  expect(snowballSearchGoal(timber, tick, 0)).toEqual(siteAt(1));
});
