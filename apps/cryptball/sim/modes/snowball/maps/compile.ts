import { circleOverlapsRect } from "@onepage/game-simulation/circle-geometry";
import { FIXED as F } from "../../../rules";
import { NAVIGATION_BODY as BODY, navigationContains, openingHasClearApproach, snowballClearingLimits } from "../navigation-geometry";
import { prepareSnowballNavigation } from "../navigation";
import { snowballCatalogueEntry, YARD_COVER_ORDER } from "./catalogue";
import { deepFreeze } from "./deep-freeze";
import { mergeSnowballNavigationWalls } from "./navigation-solids";
import { snowballMapSha256 } from "./sha256";
import {
  SNOWBALL_MAP_SCHEMA, type CompiledSnowballMap,
  type MapBounds, type MapPlacement, type MapPoint, type QuarterTurn,
  type SnowballBlocker, type SnowballCover, type SnowballMapDocument, type SnowballMapIdentity, type SnowballOpening,
} from "./types";

export { snowballClearingLimits } from "../navigation-geometry";
const MAX_PLACEMENTS = 64;
const MAX_EXPANDED_SOLIDS = 80;
const MAX_NAVIGATION_SOLIDS = 64;
const YARD_DOCUMENT_DIGEST = "809a313e87047817fff612429145ec7355ff6672f1b8bb626a6a0cbf77a07868";
const idPattern = /^[a-z][a-z0-9-]{0,31}$/;
const yardOrder: readonly string[] = YARD_COVER_ORDER;

function invalid(reason: string): never {
  throw Error(`Invalid Snowball map: ${reason}`);
}

function record(value: unknown, keys: readonly string[]) {
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype ||
      Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key)))
    invalid("document fields");
  return value as Record<string, unknown>;
}

function integer(value: unknown, min: number, max: number) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max)
    invalid("integer bounds");
  return value === 0 ? 0 : value;
}

function id(value: unknown) {
  if (typeof value !== "string" || !idPattern.test(value)) invalid("ID");
  return value;
}

function array<T>(value: unknown, min: number, max: number, read: (value: unknown) => T) {
  if (!Array.isArray(value) || value.length < min || value.length > max) invalid("array bounds");
  return Array.from(value, read);
}

const fixed = ({ x, y }: MapPoint): MapPoint => ({ x: x * (F / 2), y: y * (F / 2) });

function contains(bounds: MapBounds, point: MapPoint, inset: number) {
  return navigationContains(snowballClearingLimits(bounds, inset), point);
}

function rotate(x: number, y: number, turn: QuarterTurn): MapPoint {
  switch (turn) {
    case 0: return { x, y };
    case 1: return { x: -y, y: x };
    case 2: return { x: -x, y: -y };
    case 3: return { x: y, y: -x };
  }
}

const compareId = (a: { id: string }, b: { id: string }) => a.id < b.id ? -1 : Number(a.id > b.id);

export function compileSnowballMap(value: unknown): CompiledSnowballMap {
  const raw = record(value, [
    "schemaVersion", "catalogueVersion", "id", "revision", "theme", "bounds", "royale", "teams", "placements",
  ]);
  const { schemaVersion, catalogueVersion, theme } = raw;
  if (schemaVersion !== SNOWBALL_MAP_SCHEMA || (catalogueVersion !== 1 && catalogueVersion !== 2 && catalogueVersion !== 3) ||
      theme !== "winter") invalid("unsupported schema, catalogue or theme");
  const version = catalogueVersion;
  const maxLength = version === 3 ? 960 : 600;
  const maxWidth = version === 3 ? 540 : 288;
  function point(value: unknown): MapPoint {
    const { x, y } = record(value, ["x", "y"]);
    return { x: integer(x, -maxLength, maxLength), y: integer(y, -maxWidth, maxWidth) };
  }
  const mapId = id(raw.id);
  const revision = integer(raw.revision, 1, 0x7fffffff);
  const inputBounds = record(raw.bounds, ["halfLength", "halfWidth", "cornerCut"]);
  const authoredBounds = {
    halfLength: integer(inputBounds.halfLength, 80, maxLength),
    halfWidth: integer(inputBounds.halfWidth, 80, maxWidth),
    cornerCut: integer(inputBounds.cornerCut, 0, 64),
  };
  const bounds = {
    halfLength: authoredBounds.halfLength * (F / 2),
    halfWidth: authoredBounds.halfWidth * (F / 2),
    cornerCut: authoredBounds.cornerCut * (F / 2),
  };
  const placements = array(raw.placements, 0, MAX_PLACEMENTS, value => {
    const placement = record(value, ["id", "piece", "x", "y", "turn", "variant"]);
    const { piece, variant } = placement;
    if (typeof piece !== "string" || piece.length > 32 || variant !== "default") invalid("catalogue reference");
    return {
      id: id(placement.id), piece, ...point({ x: placement.x, y: placement.y }),
      turn: integer(placement.turn, 0, 3) as QuarterTurn, variant,
    } satisfies MapPlacement;
  }).sort(compareId);
  if (new Set(placements.map(entry => entry.id)).size !== placements.length) invalid("duplicate placement ID");
  const cover: SnowballCover[] = [];
  const blockers: SnowballBlocker[] = [];
  const openings: SnowballOpening[] = [];
  const wallIds = new Set<string>();
  function expand(entry: MapPlacement, parent: MapPoint, turn: QuarterTurn, instance: string, oddAncestor: boolean) {
    const piece = snowballCatalogueEntry(entry.piece, version);
    if (!piece) invalid("unknown catalogue piece");
    const shift = rotate(entry.x, entry.y, turn);
    const x = (parent.x + shift.x) / 2, y = (parent.y + shift.y) / 2;
    const worldTurn = (turn + entry.turn) % 4 as QuarterTurn;
    const oddTransform = oddAncestor || entry.turn % 2 !== 0;
    if ("parts" in piece) {
      for (const opening of piece.openings ?? []) {
        const offset = rotate(opening.x, opening.y, worldTurn);
        openings.push({
          id: `${instance}/${opening.id}`,
          center: fixed({ x: x * 2 + offset.x, y: y * 2 + offset.y }),
          outward: rotate(opening.outward.x, opening.outward.y, worldTurn),
          width: opening.width * F,
          depth: opening.depth * F,
        });
      }
      for (const part of piece.parts)
        expand(part, { x: x * 2, y: y * 2 }, worldTurn, `${instance}/${part.id}`, oddTransform);
      return;
    }
    if (piece.vault && oddTransform) invalid("vaults require 0° or 180° Y-axis transforms");
    if (blockers.length >= MAX_EXPANDED_SOLIDS) invalid("too many expanded solids");
    const [width, depth] = worldTurn % 2 ? [piece.depth, piece.width] : [piece.width, piece.depth];
    const rect = { x: (x - width / 2) * F, y: (y - depth / 2) * F, width: width * F, height: depth * F };
    for (const px of [rect.x, rect.x + rect.width])
      for (const py of [rect.y, rect.y + rect.height])
        if (!contains(bounds, { x: px, y: py }, 0)) invalid("solid outside clearing");
    if (blockers.some(({ rect: other }) => rect.x < other.x + other.width && other.x < rect.x + rect.width &&
      rect.y < other.y + other.height && other.y < rect.y + rect.height)) invalid("overlapping solids");
    const vault = piece.vault && {
      ticks: piece.vault.ticks,
      ...(piece.vault.halfSpan === undefined ? {} : { halfSpan: piece.vault.halfSpan * F }),
    };
    cover.push({ id: instance, kind: entry.piece, x, y, width, depth, height: piece.height });
    blockers.push({ id: instance, height: piece.height * F, rect, ...(vault ? { vault } : {}) });
    if (piece.navigationWall || entry.piece === "lodge.wall-long.v1" || entry.piece === "lodge.wall-side.v1")
      wallIds.add(instance);
  }
  for (const entry of placements) expand(entry, { x: 0, y: 0 }, 0, entry.id, false);
  const navigationSolids = mergeSnowballNavigationWalls(blockers, wallIds);
  if (navigationSolids.length > MAX_NAVIGATION_SOLIDS) invalid("too many merged solids");
  openings.sort(compareId);
  for (const opening of openings) {
    if (!openingHasClearApproach(opening, bounds, blockers))
      invalid(`opening too narrow: ${opening.id} requires 30 units clear through both approaches`);
  }

  function readSpawns(value: unknown, counts: readonly number[], read: (value: unknown, count: number) => unknown) {
    if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype)
      invalid("spawn formations");
    const entries = Object.entries(value);
    if (entries.length > counts.length || entries.some(([key]) => !counts.some(count => String(count) === key)))
      invalid("unsupported roster count");
    return Object.fromEntries(entries.map(([count, marks]) => [count, read(marks, Number(count))]));
  }
  function validateStarts(marks: readonly MapPoint[]) {
    const starts = marks.map(fixed);
    for (const [i, start] of starts.entries()) {
      if (!contains(bounds, start, BODY) ||
          blockers.some(({ rect }) => circleOverlapsRect({ ...start, radius: BODY }, rect)) ||
          starts.slice(0, i).some(other => (other.x - start.x) ** 2 + (other.y - start.y) ** 2 < (2 * BODY) ** 2))
        invalid("illegal or overlapping spawn");
    }
  }
  const royale = readSpawns(raw.royale, [2, 3, 4, 5, 6, 7, 8], (value, count) => {
    const marks = array(value, count, 8, point);
    validateStarts(marks);
    return marks;
  }) as SnowballMapDocument["royale"];
  const teams = readSpawns(raw.teams, [2, 3, 4], (value, count) => {
    const marks = array(value, 2, 2, side => array(side, count, count, point));
    validateStarts(marks.flat());
    if (marks.some((side, team) => side.some(({ x }) => team === 0 ? x >= 0 : x <= 0)))
      invalid("Teams spawns must start on opposing sides");
    return marks;
  }) as SnowballMapDocument["teams"];
  if (Object.keys(royale).length + Object.keys(teams).length === 0) invalid("map must support a roster");
  const canonicalDocument = JSON.stringify({
    schemaVersion, catalogueVersion, id: mapId, revision, theme, bounds: authoredBounds, royale, teams, placements,
  });
  const digest = snowballMapSha256(canonicalDocument);
  const yard = mapId === "yard";
  if (yard && digest !== YARD_DOCUMENT_DIGEST) invalid("Yard ID requires the frozen canonical document");

  const collisionOrder = yard
    ? (a: { id: string }, b: { id: string }) => yardOrder.indexOf(a.id) - yardOrder.indexOf(b.id) || compareId(a, b)
    : compareId;
  blockers.sort(collisionOrder);
  cover.sort(collisionOrder);
  const vaults = blockers.filter(blocker => blocker.vault);
  const identity: SnowballMapIdentity = { schemaVersion, catalogueVersion, id: mapId, revision, digest };
  const { halfLength: x, halfWidth: y, cornerCut: cut } = bounds;
  const map = deepFreeze<CompiledSnowballMap>({
    identity, canonicalDocument, bounds, theme, placements, cover, blockers, vaults, openings,
    boundary: [
      { x: -x + cut, y: -y }, { x: x - cut, y: -y }, { x, y: -y + cut }, { x, y: y - cut },
      { x: x - cut, y }, { x: -x + cut, y }, { x: -x, y: y - cut }, { x: -x, y: -y + cut },
    ],
    royale: Object.fromEntries(Object.entries(royale).map(([count, marks]) => [count, marks!.map(fixed)])),
    teams: Object.fromEntries(Object.entries(teams).map(([count, sides]) => [count, [sides![0].map(fixed), sides![1].map(fixed)]])),
    routing: yard ? "yard" : "modular",
  });
  if (!yard) prepareSnowballNavigation(map, navigationSolids);
  return map;
}
