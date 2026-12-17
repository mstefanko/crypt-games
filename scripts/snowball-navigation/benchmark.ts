import { NavigationScheduler } from "../../packages/game-simulation/src/navigation";
import { SustainedNavigationScheduler } from "../../packages/game-simulation/src/navigation-service";
import { snowballCanStandInMap, routeSnowball } from "../../apps/cryptball/sim/modes/snowball/geometry";
import { compileSnowballMap, getSnowballMap, YARD_MAP } from "../../apps/cryptball/sim/modes/snowball/maps";
import { snowballMapSha256 } from "../../apps/cryptball/sim/modes/snowball/maps/sha256";
import { routeSnowballModular, snowballNavigationStats } from "../../apps/cryptball/sim/modes/snowball/navigation";
import { createCryptballSession } from "../../apps/cryptball/sim/session";
import { FIXED as F } from "../../apps/cryptball/sim/rules";
import { denseNavigationDocument, zigzagNavigationDocument } from "./fixtures";

function measure(samples: number, work: (i: number) => void) {
  const times = [];
  for (let i = 0; i < samples; i++) {
    const start = performance.now();
    work(i);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { samples, p50: times[Math.ceil(samples * 0.50) - 1], p99: times[Math.ceil(samples * 0.99) - 1], max: times.at(-1) };
}

const denseMap = getSnowballMap("expanded-yard");
const legacyDense = { ...denseMap, routing: "yard" } as const;
const layouts = [YARD_MAP, denseMap, getSnowballMap("c-lite")];

function routerWork(map: typeof denseMap, indoor = false) {
  const [spawn, ...starts] = denseMap.royale[8]!;
  const goal = indoor ? { x: 150 * F, y: 0 } : spawn;
  const cases = Array.from({ length: 120 }, (_, i) => {
    const change = i % 17 - 8;
    return {
      goal: { x: goal.x + change * F / 2, y: goal.y - change * F / 2 },
      starts: starts.map((p, j) => ({ x: p.x + change * F / 2, y: p.y + ((i + j) % 11 - 5) * F / 2 })),
    };
  });
  let checksum = 0;
  function routes(i: number) {
    const pair = cases[i % cases.length];
    return pair.starts.map(start => routeSnowball(start, pair.goal, map));
  }
  return {
    run(i: number) {
      const pair = cases[i % cases.length];
      for (const start of pair.starts) {
        const point = routeSnowball(start, pair.goal, map);
        checksum = (checksum + point.x + point.y) | 0;
      }
    },
    checksum: () => checksum,
    traceDigest: () => snowballMapSha256(JSON.stringify(cases.map((_, i) => routes(i)))),
  };
}

function zigzagWork(map: typeof denseMap, moving: boolean) {
  const cases = Array.from({ length: moving ? 120 : 1 }, (_, i) => {
    const direction = i % 2 === 0 ? 1 : -1;
    const offset = moving ? (i % 17 - 8) * F / 2 : 0;
    const goal = { x: direction * (285 * F + offset), y: moving ? ((i % 33) - 16) * F : 0 };
    const starts = Array.from({ length: 7 }, (_, j) => ({
      x: direction * (-285 * F + offset),
      y: (-120 + 40 * j) * F + (moving ? ((i + j) % 11 - 5) * F / 2 : 0),
    }));
    if (![goal, ...starts].every(point => snowballCanStandInMap(point, map))) throw Error("Illegal zigzag endpoint");
    return { goal, starts };
  });
  return {
    run(i: number) {
      const { goal, starts } = cases[i % cases.length];
      for (const start of starts) routeSnowballModular(start, goal, map);
    },
    traceDigest() {
      return snowballMapSha256(JSON.stringify(cases.map(({ goal, starts }) =>
        starts.map(start => {
          const route = routeSnowballModular(start, goal, map);
          if (route.waypoint === start || route.waypoint === goal) throw Error("Expected a zigzag detour");
          return route;
        }))));
    },
  };
}

function authority(map: typeof denseMap, samples: number, dense = false) {
  const session = createCryptballSession({ sportId: "snowball", snowballMap: map, mode: dense ? "practice" : "match", seed: 7 });
  if (!dense) for (let i = 0; i < 150; i++) session.step();
  const trial = session.capture();
  const target = trial.state.players[0];
  const starts = map.royale[8]!;
  if (dense) {
    for (const [index, player] of trial.state.players.entries()) {
      Object.assign(player, starts[index]);
      const athlete = trial.state.snowball!.athletes[player.id];
      if (player !== target) Object.assign(athlete, { targetId: target.id, retargetTick: trial.state.tick + 150 });
    }
    Object.assign(target, { x: 150 * F, y: 0 });
    trial.state.snowball!.clock = 5150;
    trial.state.remainingTicks = 5150;
  }
  session.restore(trial);
  const commands = { [target.id]: {} };
  const times: number[] = [];
  const warm = 4, pursuitTicks = 22;
  let crossed: number | undefined;
  let pursuitDigest: string | undefined;
  for (let run = 0; run < warm + Math.ceil(samples / pursuitTicks); run++) {
    session.restore(trial);
    for (let i = 0; i < pursuitTicks; i++) {
      const start = performance.now();
      session.stepParticipants(commands);
      if (run >= warm && times.length < samples) times.push(performance.now() - start);
    }
  }
  if (dense) {
    session.restore(trial);
    for (let i = 0; i < 100; i++) session.stepParticipants(commands);
    const end = session.capture();
    crossed = end.state.players.slice(1).filter(player => player.x > 9.5 * F).length;
    if (crossed !== 7) throw Error(`Expected seven bots through the gap, got ${crossed}`);
    const source = JSON.stringify(end);
    session.restore(trial);
    for (let i = 0; i < 100; i++) {
      if (i === 30) session.restore(JSON.parse(JSON.stringify(session.capture())));
      session.stepParticipants(commands);
    }
    if (source !== JSON.stringify(session.capture())) throw Error("Dense pursuit restore diverged");
    pursuitDigest = snowballMapSha256(source);
  }
  times.sort((a, b) => a - b);
  return { samples, p50: times[Math.ceil(samples * .5) - 1], p99: times[Math.ceil(samples * .99) - 1], max: times.at(-1), crossed, pursuitDigest };
}

function engineProfile(columns: number, rows: number, service: boolean) {
  const costs = Array.from({ length: columns * rows }, (_, i) =>
    i % columns === Math.floor(columns / 2) && Math.floor(i / columns) !== Math.floor(rows / 2) ? 0 : 1);
  const grid = { revision: 0, width: columns, height: rows, costs };
  const goals = Array.from({ length: 7 }, (_, i) => ({
    algorithm: "astar" as const, start: (i + 1) * columns + 1,
    goal: (rows - 2) * columns + columns - 2,
  }));
  let steps = 0, expansions = 0;
  function run() {
    if (service) {
      const scheduler = new SustainedNavigationScheduler(grid, { strategy: "indexed" });
      const ids = goals.map(goal => scheduler.request(goal));
      steps = 0;
      while (ids.some(id => scheduler.status(id) !== "found") && steps++ < 20) scheduler.advance(256);
      if (ids.some(id => scheduler.status(id) !== "found")) throw Error("Sustained scheduler did not find seven paths");
      expansions = scheduler.observe().counters.expansions;
    } else {
      const scheduler = new NavigationScheduler(grid);
      for (const [index, goal] of goals.entries()) scheduler.request({ ...goal, id: index + 1 });
      let state = scheduler.observe();
      steps = 0;
      while (state.searches.some(search => search.status !== "found") && steps++ < 30) state = scheduler.step(64);
      if (state.searches.some(search => search.status !== "found")) throw Error("N0 scheduler did not find seven paths");
      expansions = state.counters.expansions;
    }
  }
  for (let i = 0; i < 12; i++) run();
  return { ...measure(150, run), steps, expansions, cells: columns * rows };
}

export function runBenchmark() {
  if (snowballNavigationStats(denseMap)?.solids !== 64) throw Error("Benchmark registry overlay was not loaded");
  const modular = routerWork(denseMap), legacy = routerWork(legacyDense);
  const indoor = routerWork(denseMap, true);
  const zigzag = compileSnowballMap(zigzagNavigationDocument);
  const zigzagFixed = zigzagWork(zigzag, false), zigzagMoving = zigzagWork(zigzag, true);
  const compile = () => compileSnowballMap(denseNavigationDocument);
  for (let i = 0; i < 20; i++) {
    compile();
    modular.run(i);
    indoor.run(i);
  }
  for (let i = 0; i < 100; i++) {
    zigzagFixed.run(i);
    zigzagMoving.run(i);
  }
  const [goal, ...starts] = denseMap.royale[8]!;
  if (![goal, ...starts].every(point => snowballCanStandInMap(point, denseMap))) throw Error("Illegal benchmark start");
  const legacyCold = measure(6, () => {
    const copy = { ...legacyDense };
    routeSnowball(starts[0], goal, copy);
  });
  for (let i = 0; i < 20; i++) legacy.run(i);
  const result = {
    graph: snowballNavigationStats(denseMap),
    zigzagGraph: snowballNavigationStats(zigzag),
    milliseconds: {
      compileDense: measure(150, compile),
      legacyDenseColdFirstRoute: legacyCold,
      sevenModularRoutes: measure(1200, modular.run),
      sevenIndoorDetours: measure(1200, indoor.run),
      sevenFixedZigzagDetours: measure(2000, zigzagFixed.run),
      sevenMovingZigzagDetours: measure(2000, zigzagMoving.run),
      sevenLegacyRoutes: measure(240, legacy.run),
      fullAuthority: Object.fromEntries(layouts.map(map => [map.identity.id, authority(map, 1000, map === denseMap)])),
      engineN0: engineProfile(16, 16, false),
      engineSustainedSameGrid: engineProfile(16, 16, true),
      engineSustainedDenseGrid: engineProfile(40, 19, true),
    },
    checksums: { modular: modular.checksum(), indoor: indoor.checksum(), legacy: legacy.checksum() },
    routeDigests: {
      modular: modular.traceDigest(), indoor: indoor.traceDigest(),
      zigzagFixed: zigzagFixed.traceDigest(), zigzagMoving: zigzagMoving.traceDigest(),
    },
  };
  return result;
}

Object.assign(globalThis, { runSnowballNavigationBenchmark: runBenchmark });
