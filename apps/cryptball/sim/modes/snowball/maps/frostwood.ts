import { FIXED as F } from "../../../rules";
import { routeSnowballModular } from "../navigation";
import {
  NAVIGATION_BODY, navigationContains, navigationSweepClear, openingApproachReach,
  openingHasClearApproach, snowballClearingLimits, traversalPath, TRAVERSAL_EXIT,
} from "../navigation-geometry";
import { timberGround } from "../terrain";
import { placement, snowballCatalogueEntry } from "./catalogue";
import { compileSnowballMap } from "./compile";
import { deepFreeze } from "./deep-freeze";
import { timberPassDocument, TIMBER_PASS_SITES } from "./timber-pass";
import {
  FROSTWOOD_SEEDS, SNOWBALL_MAP_SCHEMA, type CompiledSnowballMap, type MapPlacement, type MapPoint, type QuarterTurn,
  type SnowballBlocker, type SnowballMapDocument,
} from "./types";

type Segment = readonly [MapPoint, MapPoint];
type Rect = SnowballBlocker["rect"];
type Draw = (size: number) => number;

const fixed = (x: number, y: number): MapPoint => ({ x: x * F, y: y * F });
const documentPoint = ({ x, y }: MapPoint): MapPoint => ({ x: x * 2, y: y * 2 });
const distanceSquared = (a: MapPoint, b: MapPoint) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const samePoint = (a: MapPoint, b: MapPoint) => a.x === b.x && a.y === b.y;

const pine = "timber.pine.v3";
const rock = "timber.rock.v3";
const stall = "timber.stall.v3";
const logs = "village.woodpile-wide.v2";
const trunk = "village.trunk-narrow.v2";
const ridge = "timber.ridge.v3";
const shortDrift = "village.drift-short.v2";
const districts = [
  {
    tall: [pine, pine, rock, trunk, "village.trunk-wide.v2"],
    low: [ridge, ridge, shortDrift, "village.drift-long.v2"],
  },
  {
    tall: [stall, stall, logs, "village.woodpile-tall.v2", "village.timber-screen.v2"],
    low: ["village.sled.v2", "village.drift-porch.v2", shortDrift],
  },
  {
    tall: [logs, logs, rock, pine, "village.woodpile-tall.v2"],
    low: ["village.drift-wide.v2", "village.drift-long.v2", shortDrift, "village.sled.v2"],
  },
] as const;
const bands = [-270, -90, 90, 270];
const districtAt = (y: number) => y < -90 ? 0 : y < 90 ? 1 : 2;

function integerDraw(seed: number): Draw {
  let state = seed >>> 0;
  return size => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 16) % size;
  };
}

function routeSegments(start: MapPoint, goal: MapPoint, shell: CompiledSnowballMap): Segment[] {
  const segments: Segment[] = [];
  let current = start;
  for (let i = 0; i < 96; i++) {
    if (samePoint(current, goal)) return segments;
    const { waypoint } = routeSnowballModular(current, goal, shell);
    if (samePoint(current, waypoint) || !navigationSweepClear(current, waypoint, shell.blockers)) break;
    segments.push([current, waypoint]);
    current = waypoint;
  }
  throw Error("Frostwood lodge routes are blocked");
}

function prepareGround() {
  const timber = timberPassDocument();
  const placements = timber.placements.filter(({ id }) => id === "lodge" || id === "stove");
  const shell = compileSnowballMap({ ...timber, placements });
  const sites = TIMBER_PASS_SITES.map(({ x, y }) => fixed(x, y));
  const circuit = sites.map((point, i): Segment => [point, sites[(i + 1) % sites.length]]);
  const crossings: Segment[] = [
    [sites[0], sites[10]], [sites[10], sites[9]], [sites[2], sites[7]],
    [sites[7], sites[6]], [sites[3], sites[4]], [sites[4], sites[5]],
  ];
  const doors = shell.openings.map(({ center, outward, depth }): Segment => {
    const reach = openingApproachReach(depth);
    return [{ x: center.x + outward.x * reach, y: center.y + outward.y * reach }, sites[11]];
  });
  const corridors = [...circuit, ...crossings, ...doors].flatMap(([a, b]) => routeSegments(a, b, shell));
  const rects = shell.blockers.map(blocker => blocker.rect);
  const lodgeX = Math.min(...rects.map(r => r.x));
  const lodgeY = Math.min(...rects.map(r => r.y));
  const lodge = {
    x: lodgeX, y: lodgeY,
    width: Math.max(...rects.map(r => r.x + r.width)) - lodgeX,
    height: Math.max(...rects.map(r => r.y + r.height)) - lodgeY,
  };
  return { shell, lodge, corridors, bounds: timber.bounds, placements };
}

let ground: ReturnType<typeof prepareGround> | undefined;

function drawPads(draw: Draw) {
  // The outer pairs are shared by both modes. The inner four pads complete the
  // Royale ring while the middle two mirrored pairs supply the extra team ranks.
  const west = [-169, -57, 57, 169].map(y => ({ x: -433 + draw(13) - 6, y: y + draw(9) - 4 }));
  const east = west.map(({ x, y }) => ({ x: -x, y }));
  const inner = [-1, 1].flatMap(y => [-1, 1].map(x => ({
    x: x * (145 + draw(21)), y: y * (224 + draw(13)),
  })));
  return { west, east, outer: [west[0], east[0], west[3], east[3]], inner, all: [...west, ...east, ...inner] };
}

function farthestFirst(pads: readonly MapPoint[], first: MapPoint) {
  const order = [first];
  const remaining = pads.filter(pad => pad !== first);
  while (remaining.length) {
    let best = 0;
    let spacing = -1;
    for (const [i, pad] of remaining.entries()) {
      const nearest = Math.min(...order.map(other => distanceSquared(pad, other)));
      if (nearest > spacing) {
        best = i;
        spacing = nearest;
      }
    }
    order.push(remaining.splice(best, 1)[0]);
  }
  return order;
}

function padExits(pads: readonly MapPoint[], shell: CompiledSnowballMap) {
  const limits = snowballClearingLimits(shell.bounds, NAVIGATION_BODY);
  return pads.flatMap(({ x, y }) => {
    const start = fixed(x, y);
    // Reserve the inward lanes before considering exits toward the edge.
    const exits = [[-Math.sign(x), 0], [0, -Math.sign(y)], [0, Math.sign(y)], [Math.sign(x), 0]]
      .map(([dx, dy]) => fixed(x + 36 * dx, y + 36 * dy))
      .filter(end => navigationContains(limits, end) && navigationSweepClear(start, end, shell.blockers));
    if (exits.length < 2) throw Error("Frostwood pad is missing an exit");
    return exits.slice(0, 2).map((end): Segment => [start, end]);
  });
}

function expanded(rect: Rect, pad: number): Rect {
  return { x: rect.x - pad, y: rect.y - pad, width: rect.width + 2 * pad, height: rect.height + 2 * pad };
}

function intersects(a: Rect, b: Rect) {
  return a.x < b.x + b.width && b.x < a.x + a.width &&
    a.y < b.y + b.height && b.y < a.y + a.height;
}

function gapSquared(p: MapPoint, rect: Rect) {
  return Math.max(rect.x - p.x, p.x - rect.x - rect.width, 0) ** 2 +
    Math.max(rect.y - p.y, p.y - rect.y - rect.height, 0) ** 2;
}

function footprintRelief({ x, y, width, height }: Rect) {
  const samples = [0, 0.5, 1].flatMap(u => [0, 0.5, 1]
    .map(v => timberGround((x + u * width) / F, (y + v * height) / F)));
  return Math.max(...samples) - Math.min(...samples);
}

function vaultClear(blocker: SnowballBlocker, shell: CompiledSnowballMap, blockers: SnowballBlocker[]) {
  if (!blocker.vault) return true;
  const { rect } = blocker;
  const x = rect.x + rect.width / 2;
  const north = rect.y - TRAVERSAL_EXIT;
  const south = rect.y + rect.height + TRAVERSAL_EXIT;
  const map = { bounds: shell.bounds, blockers };
  return traversalPath(x, north, blocker, map)?.endY === south &&
    traversalPath(x, south, blocker, map)?.endY === north;
}

function coverLayout(pads: readonly MapPoint[], base: ReturnType<typeof prepareGround>, draw: Draw) {
  const { shell } = base;
  const corridors = [...base.corridors, ...padExits(pads, shell)];
  const limits = snowballClearingLimits(shell.bounds, 0);
  const lodge = expanded(base.lodge, 6 * F);
  const blockers = [...shell.blockers];
  const placements: MapPlacement[] = [...base.placements];

  function add(id: string, pieces: readonly string[], sample: () => MapPoint, near?: MapPoint) {
    for (let trial = 0; trial < 240; trial++) {
      const { x, y } = sample();
      const piece = pieces[draw(pieces.length)];
      const leaf = snowballCatalogueEntry(piece, 3);
      if (!leaf || !("width" in leaf)) throw Error(`Unknown Frostwood prop: ${piece}`);
      const turn = (leaf.vault ? 2 * draw(2) : draw(4)) as QuarterTurn;
      const [width, depth] = turn % 2 ? [leaf.depth, leaf.width] : [leaf.width, leaf.depth];
      const rect = { ...fixed(x - width / 2, y - depth / 2), width: width * F, height: depth * F };
      if (near && gapSquared(near, rect) > (60 * F) ** 2) continue;
      if (intersects(rect, lodge) || blockers.some(other => intersects(rect, other.rect)) ||
          [rect.x, rect.x + rect.width].some(px => [rect.y, rect.y + rect.height]
            .some(py => !navigationContains(limits, { x: px, y: py })))) continue;

      const prop: SnowballBlocker = {
        id, rect, height: leaf.height * F, ...(leaf.vault && { vault: { ticks: leaf.vault.ticks } }),
      };
      const padded = { ...prop, rect: expanded(rect, 6 * F) };
      if (corridors.some(([a, b]) => !navigationSweepClear(a, b, [padded])) ||
          footprintRelief(rect) > (leaf.vault ? 5 : 8)) continue;
      const against = [...blockers, prop];
      if (shell.openings.some(door => !openingHasClearApproach(door, shell.bounds, against)) ||
          against.some(other => !vaultClear(other, shell, against))) continue;

      placements.push({ ...placement(id, 2 * x, 2 * y, piece), turn });
      blockers.push(prop);
      return true;
    }
    return false;
  }

  for (const [i, pad] of pads.entries()) {
    if (!add(`anchor-${i}`, districts[districtAt(pad.y)].tall,
      () => ({ x: pad.x + draw(141) - 70, y: pad.y + draw(141) - 70 }), fixed(pad.x, pad.y))) return;
  }

  // Give every cell two tall props and one low prop, using its district's kit.
  // Rotate the cell order so crowded cells take turns placing their props first.
  const firstCell = draw(12);
  for (let i = 0; i < 12; i++) {
    const cell = (firstCell + i) % 12;
    const band = Math.floor(cell / 4);
    const sample = () => ({ x: -480 + (cell % 4) * 240 + draw(240), y: bands[band] + draw(180) });
    const { tall, low } = districts[band];
    if (!add(`cell-${cell}-a`, tall, sample) || !add(`cell-${cell}-b`, tall, sample) ||
        !add(`cell-${cell}-low`, low, sample)) return;
  }
  return placements;
}

export function frostwoodDocument(seed: number): SnowballMapDocument {
  if (!FROSTWOOD_SEEDS.includes(seed)) throw Error("Unknown Frostwood seed");
  const base = ground ??= prepareGround();
  const pads = drawPads(integerDraw(Math.imul(seed, 104395301)));

  for (let attempt = 1; attempt <= 8; attempt++) {
    const draw = integerDraw(Math.imul(seed, 1597334677) + Math.imul(attempt, 3812015801));
    const placements = coverLayout(pads.all, base, draw);
    if (!placements) continue;
    const royale = farthestFirst([...pads.outer, ...pads.inner], pads.outer[draw(4)]).map(documentPoint);
    const west = farthestFirst(pads.west, pads.west[draw(2) * 3]).map(documentPoint);
    const east = west.map(({ x, y }) => ({ x: -x, y }));
    return deepFreeze<SnowballMapDocument>({
      schemaVersion: SNOWBALL_MAP_SCHEMA,
      catalogueVersion: 3,
      id: "frostwood",
      revision: seed,
      theme: "winter",
      bounds: base.bounds,
      royale: Object.fromEntries([2, 3, 4, 5, 6, 7, 8].map(count => [count, royale.slice(0, count)])),
      teams: Object.fromEntries([2, 3, 4].map(count => [count, [west.slice(0, count), east.slice(0, count)]])),
      placements,
    });
  }
  throw Error(`Unable to generate Frostwood seed ${seed}`);
}
