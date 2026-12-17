import { placement } from "./catalogue";
import { deepFreeze } from "./deep-freeze";
import { YARD_DOCUMENT } from "./documents";
import { SNOWBALL_CATALOGUE_VERSION, SNOWBALL_MAP_SCHEMA, type MapPoint, type SnowballMapDocument } from "./types";

const bounds = { halfLength: 600, halfWidth: 288, cornerCut: 56 };
const scaleYardPoint = ({ x, y }: MapPoint): MapPoint => ({
  x: Math.round(x * bounds.halfLength / YARD_DOCUMENT.bounds.halfLength),
  y: Math.round(y * bounds.halfWidth / YARD_DOCUMENT.bounds.halfWidth),
});

export const OPEN_YARD_DOCUMENT = deepFreeze<SnowballMapDocument>({
  ...YARD_DOCUMENT,
  catalogueVersion: SNOWBALL_CATALOGUE_VERSION,
  id: "open-yard",
  bounds,
  royale: Object.fromEntries(Object.entries(YARD_DOCUMENT.royale).map(([count, marks]) => [
    count, marks!.map(scaleYardPoint),
  ])),
  teams: Object.fromEntries(Object.entries(YARD_DOCUMENT.teams).map(([count, formation]) => {
    const [left, right] = formation!;
    return [count, [left.map(scaleYardPoint), right.map(scaleYardPoint)] as const];
  })),
  placements: YARD_DOCUMENT.placements.map(entry => ({ ...entry, ...scaleYardPoint(entry) })),
});

type Coordinate = readonly [x: number, y: number];
const worldSpawns = (marks: readonly Coordinate[]) => marks.map(([x, y]) => ({ x: x * 2, y: y * 2 }));
const fromSketch = ([x, y]: Coordinate): Coordinate => [x - 300, y - 144];
const worldPlacement = (id: string, piece: string, [x, y]: Coordinate) => placement(id, x * 2, y * 2, piece);

// Keep the eight-person ring from the sketch. Smaller rosters spread across it
// so early join slots still start on opposite sides of the lodge and clearing.
const ring = worldSpawns(([
  [31, 36], [124, 26], [352, 30], [565, 95],
  [563, 239], [393, 256], [196, 258], [32, 225],
] as const).map(fromSketch));
const lodgeRoyale = (indices: readonly number[]) => indices.map(index => ring[index]);

export const LANTERN_LODGE_DOCUMENT = deepFreeze<SnowballMapDocument>({
  schemaVersion: SNOWBALL_MAP_SCHEMA,
  catalogueVersion: SNOWBALL_CATALOGUE_VERSION,
  id: "lantern-lodge",
  revision: 1,
  theme: "winter",
  bounds,
  royale: {
    2: lodgeRoyale([0, 4]),
    3: lodgeRoyale([0, 3, 6]),
    4: lodgeRoyale([0, 3, 5, 7]),
    5: lodgeRoyale([0, 2, 3, 5, 7]),
    6: lodgeRoyale([0, 1, 2, 3, 5, 7]),
    7: lodgeRoyale([0, 1, 2, 3, 4, 5, 7]),
    8: ring,
  },
  teams: {
    2: [worldSpawns([[-258, -52], [-239, 66]]), worldSpawns([[263, 53], [244, -61]])],
    3: [
      worldSpawns([[-252, -93], [-264, -12], [-232, 74]]),
      worldSpawns([[255, 76], [267, 0], [228, -87]]),
    ],
    4: [
      worldSpawns([[-250, -102], [-263, -43], [-268, 32], [-219, 91]]),
      worldSpawns([[252, 96], [266, 39], [263, -24], [227, -91]]),
    ],
  },
  placements: [
    worldPlacement("lodge", "lodge.shell.v2", fromSketch([233, 98])),
    // Interrupt the direct west-to-south shot without crowding either door.
    worldPlacement("stove", "lodge.stove.v2", [-94, -32]),
    worldPlacement("west-screen", "village.timber-screen.v2", fromSketch([81, 74])),
    worldPlacement("east-woodpile", "village.woodpile-tall.v2", fromSketch([402, 85.5])),
    worldPlacement("east-stack", "village.woodpile-wide.v2", fromSketch([514, 157])),
    worldPlacement("sled", "village.sled.v2", fromSketch([357, 194])),
    worldPlacement("southwest-trunk", "village.trunk-wide.v2", fromSketch([154, 224.5])),
    worldPlacement("southeast-trunk", "village.trunk-narrow.v2", fromSketch([515, 233])),
    worldPlacement("west-drift", "village.drift-wide.v2", fromSketch([71.5, 174])),
    worldPlacement("sled-drift", "village.drift-long.v2", fromSketch([272.5, 232])),
    worldPlacement("east-drift", "village.drift-short.v2", fromSketch([355, 101])),
    worldPlacement("southeast-bank", "village.bank-upright.v2", fromSketch([447, 206.5])),
    // Shift south of the sketch to leave a full-radius landing by the wall.
    worldPlacement("lodge-drift", "village.drift-porch.v2", fromSketch([208, 182.5])),
  ],
});
