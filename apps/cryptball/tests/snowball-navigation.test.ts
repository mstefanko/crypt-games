import { describe, expect, it } from "vitest";
import { FIXED as F } from "../sim/rules";
import { createCryptballSession, createInitialState } from "../sim/session";
import { compileSnowballMap, getSnowballMap, type CompiledSnowballMap } from "../sim/modes/snowball/maps";
import { placement } from "../sim/modes/snowball/maps/catalogue";
import { moveSnowballBody, routeSnowball, snowballCanStandInMap, type Point } from "../sim/modes/snowball/geometry";
import { snowballModularBotSteering, snowballTraversal } from "../sim/modes/snowball/movement";
import { navigationSweepClear } from "../sim/modes/snowball/navigation-geometry";
import { routeSnowballModular, snowballNavigationStats, SNOWBALL_NAVIGATION_LIMITS } from "../sim/modes/snowball/navigation";
import { denseNavigationDocument, mark, navigationDocument, offGridDoor, verticalWall } from "../../../scripts/snowball-navigation/fixtures";

const point = (x: number, y: number): Point => ({ x: x * F, y: y * F });

function cabinApproach(turn: 0 | 1 | 2 | 3, birches: readonly [number, number][]) {
  const rotate = (x: number, y: number): [number, number] => [
    [x, -y, -x, y][turn], [y, x, -y, -x][turn],
  ];
  return navigationDocument([
    { ...placement("cabin", 0, 0, "lodge.shell.v1"), turn },
    ...birches.map(([x, y], i) => {
      const [worldX, worldY] = rotate(2 * x, 2 * y);
      return { ...placement(`birch-${i}`, worldX, worldY, "yard-birch"), turn };
    }),
  ], [mark(0, 0), mark(...rotate(0, -78))]);
}

function follow(map: CompiledSnowballMap, start: Point, goal: Point, max = 800) {
  const points = [start];
  let current = start;
  for (let i = 0; i < max; i++) {
    const next = routeSnowball(current, goal, map);
    if (next.x === current.x && next.y === current.y) break;
    expect(navigationSweepClear(current, next, map.blockers)).toBe(true);
    const dx = next.x - current.x, dy = next.y - current.y;
    const scale = Math.min(1, 1.6 * F / Math.hypot(dx, dy));
    current = moveSnowballBody(current, { x: Math.round(dx * scale), y: Math.round(dy * scale) }, map);
    expect(snowballCanStandInMap(current, map)).toBe(true);
    points.push(current);
  }
  return points;
}

describe("modular Snowball navigation", () => {
  it("reaches either side of the Lodge from the passage beside the stove", () => {
    const map = getSnowballMap("lantern-lodge");
    const start = { x: -31859, y: -2479 };
    const goals = [{ x: -17025, y: -13178 }, { x: -5335, y: 7027 }];
    for (const goal of goals) {
      expect(navigationSweepClear(start, goal, map.blockers)).toBe(false);
      expect(follow(map, start, goal).at(-1)).toEqual(goal);
      expect(follow(map, goal, start).at(-1)).toEqual(start);
    }
  });
  it("lets a loaded Lodge bot pursue and throw from the stalled position", () => {
    const map = getSnowballMap("lantern-lodge");
    const session = createCryptballSession({
      sportId: "snowball", seed: 218, snowballMap: map, snowballActiveIds: ["player-3", "player-6"],
    });
    const participants = session.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team }));
    session.setParticipants(participants);
    while (session.getPhase() === "ready") session.stepParticipants();
    for (let i = 0; i < 150; i++) session.stepParticipants();
    session.setParticipants(participants.slice(1));

    const checkpoint = session.capture();
    const start = { x: -31859, y: -2479 };
    Object.assign(checkpoint.state.players[0], start);
    Object.assign(checkpoint.state.players[1], { x: -17025, y: -13178 });
    session.restore(checkpoint);
    session.drainEvents();

    let threw = false;
    for (let i = 0; i < 120 && !threw; i++) {
      session.stepParticipants();
      threw = session.drainEvents().some(event => event.type === "snowball-throw" && event.playerId === "player-3");
    }
    expect(threw).toBe(true);
    expect(session.observe().players[0]).not.toMatchObject(start);
  });
  it("compiles 64 merged solids and guides seven pursuers through the 30-unit off-grid gap", () => {
    const map = compileSnowballMap(denseNavigationDocument);
    expect(map.blockers).toHaveLength(66);
    const stats = snowballNavigationStats(map)!;
    expect(stats.solids).toBe(64);
    expect(stats.rasterCells).toBeLessThanOrEqual(SNOWBALL_NAVIGATION_LIMITS.rasterCells);
    expect(stats.samples).toBeLessThanOrEqual(SNOWBALL_NAVIGATION_LIMITS.samples);
    expect(stats.edgeTests).toBeLessThanOrEqual(SNOWBALL_NAVIGATION_LIMITS.edgeTests);
    const [goal, ...starts] = map.royale[8]!;
    const reversed = compileSnowballMap({ ...denseNavigationDocument, placements: [...denseNavigationDocument.placements].reverse() });
    const trajectories = starts.map(start => follow(map, start, goal));
    expect(starts.map(start => follow(reversed, start, goal))).toEqual(trajectories);
    for (const path of trajectories) {
      expect(path.at(-1)).toEqual(goal);
      const threshold = path.find(({ x }) => x >= 5.5 * F)!;
      expect(threshold.y).toBeGreaterThan(-4.5 * F);
      expect(threshold.y).toBeLessThan(11.5 * F);
    }
    expect(() => compileSnowballMap({
      ...denseNavigationDocument,
      placements: [...denseNavigationDocument.placements, placement("extra-prop", 400, 180, "yard-birch")],
    })).toThrow("too many merged solids");
  });

  it.each([0, 1, 2, 3] as const)("routes through rotated cabin doors at turn %i", turn => {
    const map = compileSnowballMap(navigationDocument([
      { ...placement("lodge", 13, 9, "lodge.shell.v1"), turn },
    ], [mark(-150, 0), mark(150, 0)]));
    const indoor = point(6.5, 4.5);
    const outside = turn % 2 ? point(6.5, 109) : point(109, 4.5);
    expect(navigationSweepClear(outside, indoor, map.blockers)).toBe(false);
    expect(follow(map, outside, indoor).at(-1)).toEqual(indoor);
    expect(follow(map, indoor, outside).at(-1)).toEqual(outside);
  });

  it.each([0, 1, 2, 3] as const)("rejects a 16-unit approach on either side of a 36-unit door at turn %i", turn => {
    for (const y of [-33, -55, -62.5, -63, -66]) {
      expect(() => compileSnowballMap(cabinApproach(turn, [[-13.5, y], [13.5, y]])))
        .toThrow("cabin/north-door requires 30 units clear");
    }
  });

  it.each([0, 1, 2, 3] as const)("accepts an offset 30-unit approach and rejects 29.5 at turn %i", turn => {
    const map = compileSnowballMap(cabinApproach(turn, [[-17.5, -33], [-17.5, -55]]));
    expect(map.openings[0].width).toBe(36 * F);
    const [inside, outside] = map.royale[2]!;
    expect(follow(map, inside, outside).at(-1)).toEqual(outside);
    expect(follow(map, outside, inside).at(-1)).toEqual(inside);
    expect(() => compileSnowballMap(cabinApproach(turn, [[-17, -33]]))).toThrow("30 units clear");
    expect(() => compileSnowballMap(cabinApproach(turn, [[-17, -55]]))).toThrow("30 units clear");
  });

  it("requires the same 30-unit lane through both staggered approaches", () => {
    expect(() => compileSnowballMap(cabinApproach(0, [[-19.5, -33], [19.5, -55]])))
      .toThrow("30 units clear");
  });

  it.each([0, 1, 2, 3] as const)("checks the body beyond both approach samples at turn %i", turn => {
    // At these centers the birches end exactly at the reserved lane's end.
    // Moving either pair half a unit toward the wall pinches the lane to 16 units.
    for (const [touching, intruding] of [[-69.5, -69], [-18.5, -19]]) {
      expect(() => compileSnowballMap(cabinApproach(turn, [[-13.5, touching], [13.5, touching]])))
        .not.toThrow();
      expect(() => compileSnowballMap(cabinApproach(turn, [[-13.5, intruding], [13.5, intruding]])))
        .toThrow("cabin/north-door requires 30 units clear");
      expect(() => compileSnowballMap(cabinApproach(turn, [[-17.5, intruding]]))).not.toThrow();
      expect(() => compileSnowballMap(cabinApproach(turn, [[-17, intruding]])))
        .toThrow("cabin/north-door requires 30 units clear");
    }
  });

  it.each([0, 1, 2, 3] as const)("checks the clearing edge at the full approach reach at turn %i", turn => {
    const document = {
      ...cabinApproach(turn, []),
      royale: { 2: [mark(0, 0), turn % 2 ? mark(55, 0) : mark(0, 55)] },
    };
    const axis = turn % 2 ? "halfLength" : "halfWidth";
    expect(() => compileSnowballMap({ ...document, bounds: { ...document.bounds, [axis]: 126 } })).not.toThrow();
    expect(() => compileSnowballMap({ ...document, bounds: { ...document.bounds, [axis]: 125 } }))
      .toThrow("cabin/north-door requires 30 units clear");
  });

  it("sweeps corner and tangent cases without inflating rectangles into squares", () => {
    const map = compileSnowballMap(navigationDocument([placement("prop", 0, 0, "yard-snowman")]));
    expect(navigationSweepClear(point(-22, -14), point(22, -14), map.blockers)).toBe(false);
    expect(navigationSweepClear(point(-22, -14 - 1 / F), point(22, -14 - 1 / F), map.blockers)).toBe(true);
    expect(navigationSweepClear(point(-16, -11), point(-13, -14), map.blockers)).toBe(true);
    expect(navigationSweepClear(point(-16, -10), point(-12, -14), map.blockers)).toBe(true);
    expect(navigationSweepClear(point(-16, -9), point(-11, -14), map.blockers)).toBe(false);
    expect(navigationSweepClear(point(-45, -30), point(45, 30), map.blockers)).toBe(false);
    expect(follow(map, point(-45, -30), point(45, 30)).at(-1)).toEqual(point(45, 30));
  });

  it("navigates a narrow right turn around adjoining wall runs", () => {
    const map = compileSnowballMap(navigationDocument([
      ...offGridDoor,
      placement("turn-wall", 112, 42, "lodge.wall-long.v1"),
      verticalWall("inside-corner", 91, -9),
    ], [mark(-150, 0), mark(150, 0)]));
    const start = point(-37, -31), goal = point(72, 44);
    const path = follow(map, start, goal);
    expect(path.at(-1)).toEqual(goal);
    expect(path.some(({ x, y }) => x > 16 * F && x < 23 * F && y > 25 * F && y < 32 * F)).toBe(true);
  });

  it("rejects Royale and Teams starts isolated by the same sealed partition", () => {
    const sealed = [
      verticalWall("north", 0, -103, 80), verticalWall("mid-north", 0, -37),
      verticalWall("mid-south", 0, 29, 80), verticalWall("south", 0, 95),
      placement("south-bank", 0, 264, "lodge.wall-long.v1"),
    ];
    const document = navigationDocument(sealed);
    expect(() => compileSnowballMap(document)).toThrow("unreachable spawn");
    expect(() => compileSnowballMap({
      ...document, royale: {}, teams: { 2: [[mark(-65, -20), mark(-65, 20)], [mark(65, -20), mark(65, 20)]] },
    })).toThrow("unreachable spawn");
    const left = compileSnowballMap(navigationDocument(sealed, [mark(-65, -20), mark(-65, 20)]));
    const start = point(-65, -20);
    expect(routeSnowball(start, point(65, 20), left)).toBe(start);
  });

  it("validates spawn reachability across a partition with a vault-only link", () => {
    const walls = [
      placement("west", -107, 0, "lodge.wall-long.v1"),
      placement("east", 107, 0, "lodge.wall-long.v1"),
    ];
    const document = {
      ...navigationDocument([...walls, placement("bank", 0, 0, "yard-mound")], [mark(0, -45), mark(0, 45)]),
      bounds: { halfLength: 172, halfWidth: 180, cornerCut: 0 },
    };
    const map = compileSnowballMap(document);
    const [north, south] = map.royale[2]!;
    expect(routeSnowball(north, south, map)).toBe(north);
    expect(routeSnowballModular(north, south, map, true).waypoint).toEqual(point(0, -20));
    expect(routeSnowballModular(south, north, map, true).waypoint).toEqual(point(0, 20));
    expect(() => compileSnowballMap({
      ...document, placements: [...walls, placement("sealed", 0, 0, "lodge.wall-long.v1")],
    })).toThrow("unreachable spawn");
  });

  it("can take a vault as one leg of a route even when the landing has no direct line to the goal", () => {
    const map = compileSnowballMap(navigationDocument([
      placement("bank", 0, 0, "yard-mound"), placement("beyond", 0, 110, "yard-snowman"),
    ]));
    const player = Object.assign(createInitialState("practice", {}, "snowball").players[0], point(0, -20));
    const goal = point(0, 100);
    expect(navigationSweepClear(point(0, 20), goal, map.blockers)).toBe(false);
    expect(snowballModularBotSteering(player, goal, 0, map)).toEqual({ moveX: 0, moveY: 1, slide: true });
    player.slideReady = 1;
    const steering = snowballModularBotSteering(player, goal, 0, map);
    expect(steering.slide).toBeUndefined();
    expect(steering.waypoint).not.toEqual({ x: player.x, y: player.y });
  });

  it("uses Y-directed vaults that agree with live traversal and rejects a blocked landing", () => {
    const map = getSnowballMap("c-lite");
    const [bank] = map.vaults;
    const x = bank.rect.x + bank.rect.width / 2;
    const north = bank.rect.y - 9 * F, south = bank.rect.y + bank.rect.height + 9 * F;
    for (const [from, to] of [[north, south], [south, north]]) {
      const start = { x, y: from };
      const plan = routeSnowballModular(start, { x, y: to }, map, true);
      expect(plan.vault).toEqual({ id: bank.id, moveY: Math.sign(to - from) });
      expect(snowballTraversal(start, 0, plan.vault!.moveY, map)).toMatchObject({ id: bank.id, endY: to });
      expect(snowballTraversal(start, 0, -plan.vault!.moveY, map)).toBeNull();
      expect(snowballTraversal(start, 1, 0, map)).toBeNull();
      expect(routeSnowballModular(start, { x, y: to }, map, false).vault).toBeUndefined();
    }
    expect(() => compileSnowballMap(navigationDocument([
      placement("bank", 0, 0, "yard-mound"), placement("landing-block", 0, 52, "yard-snowman"),
    ]))).toThrow("blocked vault landing");
  });
});
