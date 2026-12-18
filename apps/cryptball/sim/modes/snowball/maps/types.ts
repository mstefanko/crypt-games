export const SNOWBALL_MAP_SCHEMA = 1;
export const SNOWBALL_CATALOGUE_VERSION = 3;
export type SnowballCatalogueVersion = 1 | 2 | typeof SNOWBALL_CATALOGUE_VERSION;

export type MapPoint = Readonly<{ x: number; y: number }>;
export type MapBounds = Readonly<{ halfLength: number; halfWidth: number; cornerCut: number }>;
export type QuarterTurn = 0 | 1 | 2 | 3;
export type SnowballMapId = "yard" | "expanded-yard" | "c-lite" | "open-yard" | "lantern-lodge" | "timber-pass" | "frostwood";
export const FROSTWOOD_SEEDS: readonly number[] = Object.freeze(Array.from({ length: 64 }, (_, i) => i + 1));

export function isHighlandMap(id: string | undefined): boolean {
  return id === "timber-pass" || id === "frostwood";
}

export type SnowballMapIdentity = Readonly<{
  schemaVersion: typeof SNOWBALL_MAP_SCHEMA;
  catalogueVersion: SnowballCatalogueVersion;
  id: string;
  revision: number;
  digest: string;
}>;

// Document points and bounds are integer half-units. Turns are positive
// clockwise in the x-right, y-down plane.
export interface MapPlacement extends MapPoint {
  readonly id: string;
  readonly piece: string;
  readonly turn: QuarterTurn;
  readonly variant: "default";
}
export interface SnowballMapDocument {
  readonly schemaVersion: typeof SNOWBALL_MAP_SCHEMA;
  readonly catalogueVersion: SnowballCatalogueVersion;
  readonly id: string;
  readonly revision: number;
  readonly theme: "winter";
  readonly bounds: MapBounds;
  readonly royale: Readonly<Partial<Record<number, readonly MapPoint[]>>>;
  readonly teams: Readonly<Partial<Record<number, readonly [readonly MapPoint[], readonly MapPoint[]]>>>;
  readonly placements: readonly MapPlacement[];
}

export type SnowballBlocker = Readonly<{
  id: string;
  height: number;
  rect: Readonly<{ x: number; y: number; width: number; height: number }>;
  vault?: Readonly<{ ticks: number; halfSpan?: number }>;
}>;
export type SnowballCover = Readonly<{
  id: string;
  kind: string;
  x: number;
  y: number;
  width: number;
  depth: number;
  height: number;
}>;
export type SnowballOpening = Readonly<{
  id: string;
  center: MapPoint;
  outward: MapPoint;
  width: number;
  depth: number;
}>;

/** A spawn position in fixed-point simulation units (256 per game unit). */
export type CompiledSnowballSpawn = Readonly<{ x: number; y: number }>;
/** Spawn order for each supported Royale roster size. */
export type CompiledRoyaleSpawns = Readonly<Partial<Record<number, readonly CompiledSnowballSpawn[]>>>;
/** Rank order for teams 0 and 1, keyed by the number of players per side. */
export type CompiledTeamsSpawns = Readonly<Partial<Record<
  number,
  readonly [readonly CompiledSnowballSpawn[], readonly CompiledSnowballSpawn[]]
>>>;

export interface CompiledSnowballMap {
  readonly identity: SnowballMapIdentity;
  readonly canonicalDocument: string;
  readonly theme: SnowballMapDocument["theme"];
  readonly bounds: MapBounds;
  readonly boundary: readonly MapPoint[];
  readonly royale: CompiledRoyaleSpawns;
  readonly teams: CompiledTeamsSpawns;
  readonly placements: readonly MapPlacement[];
  readonly cover: readonly SnowballCover[];
  readonly blockers: readonly SnowballBlocker[];
  readonly vaults: readonly SnowballBlocker[];
  readonly openings: readonly SnowballOpening[];
  readonly routing: "yard" | "modular";
}
