import { FIXED as F, RULES } from "../../rules";
import type { CompiledSnowballMap, MapPoint, SnowballBlocker } from "./maps/types";
import {
  NAVIGATION_BODY, TRAVERSAL_EXIT, TRAVERSAL_RECOVERY_TICKS, navigationContains, navigationSweepClear,
  openingApproachReach, snowballClearingLimits, traversalPath,
} from "./navigation-geometry";

const STEP = 15 * F;
const RASTER_NEIGHBORS = [[1, 0], [0, 1], [1, 1], [-1, 1]] as const;
const ANCHOR_RADIUS = 2;
const FALLBACK_ANCHOR_RADIUS = 4;
const FALLBACK_RASTER_ANCHORS = (2 * FALLBACK_ANCHOR_RADIUS + 1) ** 2;
const RASTER_ANCHORS = (2 * ANCHOR_RADIUS + 1) ** 2;
const SMOOTH_LOOKAHEAD = 4;
export const SNOWBALL_NAVIGATION_LIMITS = Object.freeze({
  rasterCells: 1024,
  samples: 256,
  edgeTests: 4 * 1024 + RASTER_ANCHORS * 256 + 128,
  anchorTests: RASTER_ANCHORS + FALLBACK_RASTER_ANCHORS + 2 * 256,
  expansions: 1024 + 256,
  relaxations: 2 * (4 * 1024 + RASTER_ANCHORS * 256 + 128),
  landmarks: 4,
});

type Edge = { to: number; cost: number; vault?: string };
type Node = { point: MapPoint; edges: Edge[] };
type Anchor = { node: number; cost: number };
type Graph = {
  blockers: readonly SnowballBlocker[];
  limits: ReturnType<typeof snowballClearingLimits>;
  columns: number;
  rows: number;
  x: number;
  y: number;
  nodes: (Node | undefined)[];
  buckets: number[][];
  walkRegions: Int16Array;
  vaultRegions: Int16Array;
  landmarks: Float64Array[];
  stats: { rasterCells: number; samples: number; edgeTests: number; edges: number; solids: number };
};

const graphs = new WeakMap<CompiledSnowballMap, Graph>();
const samePoint = (a: MapPoint, b: MapPoint) => a.x === b.x && a.y === b.y;
const distance = (a: MapPoint, b: MapPoint) => Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);

function clear(g: Graph, start: MapPoint, end: MapPoint) {
  return navigationContains(g.limits, start) && navigationContains(g.limits, end) &&
    navigationSweepClear(start, end, g.blockers);
}

function nearby(g: Graph, point: MapPoint, radius: number, visit: (cell: number) => void) {
  const col = Math.round((point.x - g.x) / STEP), row = Math.round((point.y - g.y) / STEP);
  for (let y = Math.max(0, row - radius); y <= Math.min(g.rows - 1, row + radius); y++) {
    for (let x = Math.max(0, col - radius); x <= Math.min(g.columns - 1, col + radius); x++) {
      visit(y * g.columns + x);
    }
  }
}

function anchors(g: Graph, point: MapPoint) {
  const found: Anchor[] = [];
  const add = (node: number) => {
    const at = g.nodes[node]?.point;
    if (at && clear(g, point, at)) found.push({ node, cost: Math.ceil(distance(point, at)) });
  };
  nearby(g, point, ANCHOR_RADIUS, cell => {
    add(cell);
    for (const sample of g.buckets[cell]) add(sample);
  });
  return found;
}

function regions(nodes: Graph["nodes"], allowVaults: boolean) {
  const ids = new Int16Array(nodes.length).fill(-1);
  for (let i = 0; i < nodes.length; i++) {
    if (!nodes[i] || ids[i] !== -1) continue;
    const pending = [i];
    ids[i] = i;
    while (pending.length) {
      for (const edge of nodes[pending.pop()!]!.edges) {
        if (ids[edge.to] !== -1 || (edge.vault && !allowVaults)) continue;
        ids[edge.to] = i;
        pending.push(edge.to);
      }
    }
  }
  return ids;
}

function invalid(reason: string): never {
  throw Error(`Invalid Snowball map: ${reason}`);
}

export function prepareSnowballNavigation(map: CompiledSnowballMap, blockers: readonly SnowballBlocker[]) {
  const limits = snowballClearingLimits(map.bounds, NAVIGATION_BODY);
  const columns = Math.floor(2 * limits.x / STEP) + 1;
  const rows = Math.floor(2 * limits.y / STEP) + 1;
  const rasterCells = rows * columns;
  const samples = 2 * (map.openings.length + map.vaults.length);
  if (rasterCells > SNOWBALL_NAVIGATION_LIMITS.rasterCells || samples > SNOWBALL_NAVIGATION_LIMITS.samples)
    invalid("navigation capacity");
  const g: Graph = {
    blockers, limits, columns, rows, x: -Math.floor((columns - 1) * STEP / 2), y: -Math.floor((rows - 1) * STEP / 2),
    nodes: Array.from({ length: rasterCells }),
    buckets: Array.from({ length: rasterCells }, () => []),
    walkRegions: new Int16Array(), vaultRegions: new Int16Array(), landmarks: [],
    stats: { rasterCells, samples, edgeTests: 0, edges: 0, solids: blockers.length },
  };

  function edge(from: number, to: number, cost: number, vault?: string) {
    g.stats.edges++;
    g.nodes[from]!.edges.push({ to, cost, vault });
  }
  function testEdge() {
    if (++g.stats.edgeTests > SNOWBALL_NAVIGATION_LIMITS.edgeTests) invalid("navigation edge budget");
  }
  function walk(a: number, b: number) {
    const start = g.nodes[a]?.point, end = g.nodes[b]?.point;
    if (!start || !end) return false;
    testEdge();
    if (!clear(g, start, end)) return false;
    const cost = Math.ceil(distance(start, end));
    edge(a, b, cost);
    edge(b, a, cost);
    return true;
  }
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const point = { x: g.x + col * STEP, y: g.y + row * STEP };
      if (clear(g, point, point)) g.nodes[row * columns + col] = { point, edges: [] };
    }
  }
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      for (const [dx, dy] of RASTER_NEIGHBORS) {
        const x = col + dx, y = row + dy;
        if (x >= 0 && x < columns && y < rows) walk(row * columns + col, y * columns + x);
      }
    }
  }
  function sample(point: MapPoint) {
    const id = g.nodes.length;
    g.nodes.push({ point, edges: [] });
    nearby(g, point, 0, cell => g.buckets[cell].push(id));
    nearby(g, point, ANCHOR_RADIUS, cell => walk(id, cell));
    return id;
  }
  const doors: number[] = [];
  for (const { center, outward, depth } of map.openings) {
    const reach = openingApproachReach(depth);
    const a = sample({ x: center.x - outward.x * reach, y: center.y - outward.y * reach });
    const b = sample({ x: center.x + outward.x * reach, y: center.y + outward.y * reach });
    if (!walk(a, b)) invalid("blocked opening");
    doors.push(a, b);
  }
  for (const prop of map.vaults) {
    const { rect } = prop;
    const x = rect.x + rect.width / 2;
    const north = rect.y - TRAVERSAL_EXIT, south = rect.y + rect.height + TRAVERSAL_EXIT;
    const a = sample({ x, y: north }), b = sample({ x, y: south });
    for (const [from, to] of [[a, b], [b, a]]) {
      testEdge();
      const approach = g.nodes[from]!.point, landing = g.nodes[to]!.point;
      const path = traversalPath(x, approach.y, prop, map);
      if (!path || path.endY !== landing.y) invalid("blocked vault landing");
      const cost = Math.max(Math.abs(north - south), Math.ceil((path.ticks + TRAVERSAL_RECOVERY_TICKS) * RULES.runSpeed / RULES.hz));
      edge(from, to, cost, prop.id);
    }
  }
  // Vaults have individual commands in each direction. The compiler only
  // admits the pair when both directions pass the live traversal test.
  g.walkRegions = regions(g.nodes, false);
  g.vaultRegions = regions(g.nodes, true);
  let shared: Set<number> | undefined;
  function requireAccess(access: readonly number[]) {
    const available = new Set(access);
    shared = shared ? new Set([...shared].filter(region => available.has(region))) : available;
    if (!shared.size) invalid("unreachable spawn or opening");
  }
  for (const point of new Map([
    ...Object.values(map.royale).flatMap(points => points ?? []),
    ...Object.values(map.teams).flatMap(formation => formation?.flat() ?? []),
  ].map(point => [`${point.x},${point.y}`, point])).values()) {
    requireAccess(anchors(g, point).map(anchor => g.vaultRegions[anchor.node]));
  }
  for (const door of doors) requireAccess([g.vaultRegions[door]]);
  const first = g.nodes.findIndex(node => node !== undefined);
  let last = rasterCells - 1;
  while (last >= 0 && !g.nodes[last]) last--;
  // Interior door banks give the heuristic a lower bound around walls.
  const landmarks = new Set([first, last, doors[0], doors.at(-2)]);
  for (const node of landmarks) {
    if (node !== undefined && node >= 0) g.landmarks.push(landmarkDistances(g, node));
  }
  graphs.set(map, g);
}

export function snowballNavigationStats(map: CompiledSnowballMap) {
  const graph = graphs.get(map);
  return graph && { ...graph.stats };
}

type Frontier = { node: number; cost: number; score: number };
const before = (a: Frontier, b: Frontier) => a.score < b.score || (a.score === b.score && a.node < b.node);

function push(heap: Frontier[], entry: Frontier) {
  let i = heap.length;
  heap.push(entry);
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (!before(entry, heap[parent])) break;
    heap[i] = heap[parent];
    i = parent;
  }
  heap[i] = entry;
}

function pop(heap: Frontier[]) {
  const first = heap[0], last = heap.pop()!;
  if (!heap.length) return first;
  let i = 0;
  for (let child = 1; child < heap.length; child = i * 2 + 1) {
    if (child + 1 < heap.length && before(heap[child + 1], heap[child])) child++;
    if (!before(heap[child], last)) break;
    heap[i] = heap[child];
    i = child;
  }
  heap[i] = last;
  return first;
}

function landmarkDistances(g: Graph, start: number) {
  const distances = new Float64Array(g.nodes.length).fill(Infinity);
  distances[start] = 0;
  const heap: Frontier[] = [{ node: start, cost: 0, score: 0 }];
  while (heap.length) {
    const { node, cost } = pop(heap);
    if (cost !== distances[node]) continue;
    for (const edge of g.nodes[node]!.edges) {
      const next = cost + edge.cost;
      if (next >= distances[edge.to]) continue;
      distances[edge.to] = next;
      push(heap, { node: edge.to, cost: next, score: next });
    }
  }
  return distances;
}

export type ModularRoute = { waypoint: MapPoint; vault?: { id: string; moveY: number } };

// Scores are integer fixed-point costs. Map and search limits keep the
// combined key exactly representable, with the stable node id as the tie-break.
const ROUTE_HEAP_STRIDE = 2 ** Math.ceil(Math.log2(SNOWBALL_NAVIGATION_LIMITS.expansions));
const routeHeapNode = (key: number) => key & (ROUTE_HEAP_STRIDE - 1);

class RouteScratch {
  readonly costs: Float64Array;
  readonly goalCosts: Float64Array;
  readonly goalRegions: Uint8Array;
  readonly parents: Int16Array;
  readonly viaVault: (string | undefined)[];
  readonly heuristics: Float64Array;
  readonly path: Int16Array;
  readonly toward: Float64Array;
  readonly away: Float64Array;
  private readonly heap: Float64Array;
  private readonly positions: Int16Array;
  size = 0;

  constructor(g: Graph) {
    const length = g.nodes.length;
    this.costs = new Float64Array(length);
    this.goalCosts = new Float64Array(length);
    this.goalRegions = new Uint8Array(length);
    this.parents = new Int16Array(length);
    this.viaVault = new Array(length);
    this.heuristics = new Float64Array(length);
    this.path = new Int16Array(length);
    this.toward = new Float64Array(g.landmarks.length);
    this.away = new Float64Array(g.landmarks.length);
    this.heap = new Float64Array(length);
    this.positions = new Int16Array(length);
  }

  reset() {
    this.size = 0;
    this.positions.fill(-1);
    this.costs.fill(Infinity);
    this.goalCosts.fill(Infinity);
    this.goalRegions.fill(0);
    this.toward.fill(Infinity);
    this.away.fill(Infinity);
    // Every finite cost is assigned together with its parent, vault and heuristic.
  }

  enqueue(g: Graph, goal: MapPoint, node: number, cost: number, parent: number, vault?: string) {
    if (this.costs[node] === Infinity) {
      let heuristic = Math.floor(distance(g.nodes[node]!.point, goal));
      for (let i = 0; i < g.landmarks.length; i++) {
        const offset = g.landmarks[i][node];
        if (Number.isFinite(offset) && Number.isFinite(this.toward[i]))
          heuristic = Math.max(heuristic, this.toward[i] - offset, this.away[i] + offset);
      }
      this.heuristics[node] = heuristic;
    }
    this.costs[node] = cost;
    this.parents[node] = parent;
    this.viaVault[node] = vault;
    const key = (cost + this.heuristics[node]) * ROUTE_HEAP_STRIDE + node;
    // A decrease replaces the stale entry for this node and keeps every live tie unchanged.
    let index = this.positions[node];
    if (index < 0) index = this.size++;
    while (index > 0) {
      const parentIndex = (index - 1) >> 1;
      const parentKey = this.heap[parentIndex];
      if (key >= parentKey) break;
      this.heap[index] = parentKey;
      this.positions[routeHeapNode(parentKey)] = index;
      index = parentIndex;
    }
    this.heap[index] = key;
    this.positions[node] = index;
  }

  pop() {
    const first = this.heap[0];
    const node = routeHeapNode(first);
    this.positions[node] = -1;
    const last = this.heap[--this.size];
    if (!this.size) return first;
    let index = 0;
    for (let child = 1; child < this.size; child = index * 2 + 1) {
      if (child + 1 < this.size && this.heap[child + 1] < this.heap[child]) child++;
      const childKey = this.heap[child];
      if (childKey >= last) break;
      this.heap[index] = childKey;
      this.positions[routeHeapNode(childKey)] = index;
      index = child;
    }
    this.heap[index] = last;
    this.positions[routeHeapNode(last)] = index;
    return first;
  }
}

const routeScratchByGraph = new WeakMap<Graph, RouteScratch>();

function attachRouteEndpoint(
  g: Graph, scratch: RouteScratch, point: MapPoint, goal: MapPoint, ids: Int16Array, isGoal: boolean,
  radius = ANCHOR_RADIUS,
) {
  if (!navigationContains(g.limits, point)) return;
  const col = Math.round((point.x - g.x) / STEP), row = Math.round((point.y - g.y) / STEP);
  const right = Math.min(g.columns - 1, col + radius), bottom = Math.min(g.rows - 1, row + radius);
  for (let y = Math.max(0, row - radius); y <= bottom; y++) {
    for (let x = Math.max(0, col - radius); x <= right; x++) {
      const cell = y * g.columns + x;
      const samples = g.buckets[cell];
      for (let sample = -1; sample < samples.length; sample++) {
        const node = sample < 0 ? cell : samples[sample];
        const at = g.nodes[node]?.point;
        const region = ids[node];
        if (!at || (!isGoal && !scratch.goalRegions[region]) || !clear(g, point, at)) continue;
        const cost = Math.ceil(distance(point, at));
        if (isGoal) {
          scratch.goalRegions[region] = 1;
          scratch.goalCosts[node] = cost;
          // Include the virtual goal's attachment costs in both landmark bounds.
          // Vault distances are a lower bound even while traversal is on cooldown.
          for (let i = 0; i < g.landmarks.length; i++) {
            const offset = g.landmarks[i][node];
            if (!Number.isFinite(offset)) continue;
            scratch.toward[i] = Math.min(scratch.toward[i], cost + offset);
            scratch.away[i] = Math.min(scratch.away[i], cost - offset);
          }
        } else {
          scratch.enqueue(g, goal, node, cost, -1);
        }
      }
    }
  }
}

export function routeSnowballModular(
  start: MapPoint, goal: MapPoint, map: CompiledSnowballMap, allowVaults = false,
): ModularRoute {
  const g = graphs.get(map);
  if (!g) return { waypoint: start };
  if (clear(g, start, goal)) return { waypoint: goal };
  let scratch = routeScratchByGraph.get(g);
  if (!scratch) {
    scratch = new RouteScratch(g);
    routeScratchByGraph.set(g, scratch);
  }
  scratch.reset();
  const ids = allowVaults ? g.vaultRegions : g.walkRegions;
  attachRouteEndpoint(g, scratch, goal, goal, ids, true);
  attachRouteEndpoint(g, scratch, start, goal, ids, false);

  // A legal point in a narrow passage can see only isolated raster nodes
  // locally. Preserve the normal route when the local endpoints share a region.
  if (!scratch.size) {
    attachRouteEndpoint(g, scratch, goal, goal, ids, true, FALLBACK_ANCHOR_RADIUS);
    attachRouteEndpoint(g, scratch, start, goal, ids, false, FALLBACK_ANCHOR_RADIUS);
  }

  let best = Infinity, end = -1, expanded = 0, relaxed = 0;
  const { costs, goalCosts, parents, viaVault, path } = scratch;
  while (scratch.size) {
    const key = scratch.pop();
    const node = routeHeapNode(key);
    if (key >= best * ROUTE_HEAP_STRIDE) break;
    if (++expanded > SNOWBALL_NAVIGATION_LIMITS.expansions) return { waypoint: start };
    const cost = costs[node];
    const total = cost + goalCosts[node];
    if (total < best) {
      best = total;
      end = node;
    }
    for (const { to, cost: travel, vault } of g.nodes[node]!.edges) {
      if (++relaxed > SNOWBALL_NAVIGATION_LIMITS.relaxations) return { waypoint: start };
      if (vault && !allowVaults) continue;
      const next = cost + travel;
      if (next < costs[to]) scratch.enqueue(g, goal, to, next, node, vault);
    }
  }
  if (end < 0) return { waypoint: start };
  let length = 0;
  for (let node = end; node >= 0; node = parents[node]) path[length++] = node;
  let waypoint = start;
  for (let i = length - 1; i >= Math.max(0, length - SMOOTH_LOOKAHEAD); i--) {
    const at = g.nodes[path[i]]!.point;
    const vault = viaVault[path[i]];
    if (vault) {
      if (samePoint(waypoint, start)) {
        return { waypoint: start, vault: { id: vault, moveY: Math.sign(at.y - start.y) } };
      }
      break;
    }
    if (i === length - 1 || clear(g, start, at)) waypoint = at;
  }
  return { waypoint: samePoint(waypoint, start) ? start : { ...waypoint } };
}
