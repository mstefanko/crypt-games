import { deepFreeze } from "./deep-freeze";
import { SNOWBALL_CATALOGUE_VERSION, type MapPlacement, type MapPoint, type SnowballCatalogueVersion } from "./types";

export type Leaf = Readonly<{
  width: number;
  depth: number;
  height: number;
  navigationWall?: true;
  vault?: Readonly<{ ticks: number; halfSpan?: number }>;
}>;
type Opening = MapPoint & Readonly<{
  id: string;
  outward: MapPoint;
  width: number;
  depth: number;
}>;
type Compound = Readonly<{ parts: readonly MapPlacement[]; openings?: readonly Opening[] }>;

export function placement(id: string, x: number, y: number, piece = id): MapPlacement {
  return { id, piece, x, y, turn: 0, variant: "default" };
}

// Catalogue version 1 pins every entry and the Yard collision order. A new
// catalogue version can extend v1 with new piece IDs while retaining v1 for
// existing documents and replay pins. Keep existing IDs and definitions intact,
// including nested references. Give a changed piece a new ID.
export const YARD_COVER_ORDER = deepFreeze([
  "yard-mound", "yard-snowman", "yard-crib", "yard-spruce", "yard-birch", "yard-cabin", "yard-shed",
] as const);

const v1 = deepFreeze<Readonly<Record<string, Leaf | Compound>>>({
  "yard-mound": { width: 55, depth: 22, height: 16, vault: { ticks: 20 } },
  "yard-snowman": { width: 18, depth: 14, height: 47 },
  "yard-crib": { width: 45, depth: 19, height: 16, vault: { ticks: 20 } },
  "yard-spruce": { width: 16, depth: 14, height: 96 },
  "yard-birch": { width: 11, depth: 13, height: 89 },
  "yard-cabin": { width: 123, depth: 26, height: 94 },
  "yard-shed": { width: 32, depth: 20, height: 16, vault: { ticks: 24, halfSpan: 7 } },
  "lodge.wall-long.v1": { width: 52, depth: 8, height: 36 },
  "lodge.wall-side.v1": { width: 8, depth: 80, height: 36 },
  "lodge.shell.v1": { parts: [
    placement("north-left", -88, -88, "lodge.wall-long.v1"),
    placement("north-right", 88, -88, "lodge.wall-long.v1"),
    placement("south-left", -88, 88, "lodge.wall-long.v1"),
    placement("south-right", 88, 88, "lodge.wall-long.v1"),
    placement("west", -132, 0, "lodge.wall-side.v1"),
    placement("east", 132, 0, "lodge.wall-side.v1"),
  ], openings: [
    { id: "north-door", x: 0, y: -88, outward: { x: 0, y: -1 }, width: 36, depth: 8 },
    { id: "south-door", x: 0, y: 88, outward: { x: 0, y: 1 }, width: 36, depth: 8 },
  ] },
  "lodge.bank.v1": { parts: [placement("bank", 0, 0, "yard-mound")] },
  "lodge.bank-group.v1": { parts: [placement("low-wall", 0, 0, "lodge.bank.v1")] },
});

const lodgeWall = (width: number, depth: number): Leaf => ({ width, depth, height: 36, navigationWall: true });

const v2 = deepFreeze<Readonly<Record<string, Leaf | Compound>>>({
  ...v1,
  "lodge.wall-north.v2": lodgeWall(150, 10),
  "lodge.wall-east.v2": lodgeWall(10, 98),
  "lodge.wall-west-north.v2": lodgeWall(10, 22),
  "lodge.wall-west-south.v2": lodgeWall(10, 18),
  "lodge.wall-south-west.v2": lodgeWall(58, 10),
  "lodge.wall-south-east.v2": lodgeWall(34, 10),
  "lodge.jamb-west.v2": lodgeWall(11, 11),
  "lodge.jamb-south.v2": lodgeWall(11, 11),
  "lodge.shell.v2": { parts: [
    placement("north", 0, -108, "lodge.wall-north.v2"),
    placement("east", 140, 0, "lodge.wall-east.v2"),
    placement("west-north", -140, -76, "lodge.wall-west-north.v2"),
    placement("west-north-jamb", -139, -43, "lodge.jamb-west.v2"),
    placement("west-south-jamb", -139, 51, "lodge.jamb-west.v2"),
    placement("west-south", -140, 80, "lodge.wall-west-south.v2"),
    placement("south-west", -92, 108, "lodge.wall-south-west.v2"),
    placement("south-west-jamb", -23, 107, "lodge.jamb-south.v2"),
    placement("south-east-jamb", 71, 107, "lodge.jamb-south.v2"),
    placement("south-east", 116, 108, "lodge.wall-south-east.v2"),
  ], openings: [
    { id: "west-door", x: -140, y: 4, outward: { x: -1, y: 0 }, width: 36, depth: 11 },
    { id: "south-door", x: 24, y: 108, outward: { x: 0, y: 1 }, width: 36, depth: 11 },
  ] },
  "lodge.stove.v2": { width: 27, depth: 23, height: 32 },
  "village.timber-screen.v2": { width: 28, depth: 54, height: 36 },
  "village.woodpile-tall.v2": { width: 20, depth: 73, height: 36 },
  "village.woodpile-wide.v2": { width: 52, depth: 20, height: 34 },
  "village.sled.v2": { width: 54, depth: 24, height: 16, vault: { ticks: 20 } },
  "village.trunk-wide.v2": { width: 26, depth: 51, height: 42 },
  "village.trunk-narrow.v2": { width: 18, depth: 40, height: 42 },
  "village.drift-wide.v2": { width: 53, depth: 16, height: 16, vault: { ticks: 20 } },
  "village.drift-long.v2": { width: 45, depth: 16, height: 16, vault: { ticks: 20 } },
  "village.drift-short.v2": { width: 32, depth: 16, height: 16, vault: { ticks: 20 } },
  "village.bank-upright.v2": { width: 18, depth: 45, height: 16 },
  "village.drift-porch.v2": { width: 36, depth: 15, height: 16, vault: { ticks: 20 } },
});

const v3 = deepFreeze<Readonly<Record<string, Leaf | Compound>>>({
  ...v2,
  "timber.ridge.v3": { width: 72, depth: 20, height: 24 },
  "timber.rock.v3": { width: 44, depth: 30, height: 42 },
  "timber.pine.v3": { width: 22, depth: 20, height: 40 },
  "timber.stall.v3": { width: 45, depth: 28, height: 36 },
});

const catalogues = { 1: v1, 2: v2, 3: v3 } as const;

export function snowballCatalogueEntry(key: string, version: SnowballCatalogueVersion = SNOWBALL_CATALOGUE_VERSION) {
  const entries = catalogues[version];
  return Object.hasOwn(entries, key) ? entries[key] : undefined;
}

export function serializeSnowballCatalogue(version: SnowballCatalogueVersion = SNOWBALL_CATALOGUE_VERSION) {
  return JSON.stringify({ entries: catalogues[version], yardCoverOrder: YARD_COVER_ORDER });
}
