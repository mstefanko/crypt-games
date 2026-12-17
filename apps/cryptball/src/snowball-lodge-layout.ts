import type { CompiledSnowballMap, SnowballCover } from "../sim/modes/snowball/maps";
import { FIXED } from "../sim/rules";
import { projectCourt, snowballGroundLift } from "./projection";

export const OPEN_YARD_MAP_ID = "open-yard";
export const TIMBER_PASS_MAP_ID = "timber-pass";
export const LODGE_KIT_SCALE = 24;
export const LODGE_WALL_HEIGHT = 75;

export function lodgeLayout(map: CompiledSnowballMap) {
  const north = map.cover.find(wall => wall.id === "lodge/north" && wall.kind.startsWith("lodge.wall-north."));
  const east = map.cover.find(wall => wall.id === "lodge/east" && wall.kind.startsWith("lodge.wall-east."));
  const west = map.openings.find(opening => opening.id === "lodge/west-door" && opening.outward.x < 0);
  const south = map.openings.find(opening => opening.id === "lodge/south-door" && opening.outward.y > 0);
  if (!north || !east || !west || !south) return;
  const interior = {
    west: west.center.x / FIXED + west.depth / FIXED / 2,
    east: east.x - east.width / 2,
    north: north.y + north.depth / 2,
    south: south.center.y / FIXED - south.depth / FIXED / 2,
  };
  const walls = map.cover.filter(wall => wall.id.startsWith("lodge/"));
  return { walls, north, openings: [west, south], interior, shell: {
    west: west.center.x / FIXED, east: east.x, north: north.y, south: south.center.y / FIXED,
  } };
}

export function timberCoverType(cover: SnowballCover) {
  switch (cover.kind) {
    case "timber.ridge.v3": return "ridge";
    case "timber.rock.v3": return "rock";
    case "timber.pine.v3": return "pine";
    case "timber.stall.v3": return "stall";
  }
}

export function lodgeCoverType(cover: SnowballCover) {
  if (cover.id.startsWith("lodge/")) return "wall";
  if (cover.kind.startsWith("lodge.stove.")) return "stove";
  if (cover.kind.startsWith("village.woodpile")) return "woodpile";
  if (cover.kind.startsWith("village.trunk")) return "trunk";
  if (cover.kind.startsWith("village.timber")) return "screen";
  if (cover.kind.startsWith("village.sled")) return "sled";
  return "snow";
}

export function lodgeArtUrl(path: string) {
  return `${import.meta.env.BASE_URL}assets/snowball-village/${path}`;
}

export async function lodgeAsset(path: string, signal?: AbortSignal) {
  const response = await fetch(lodgeArtUrl(path), { signal });
  if (!response.ok) throw Error(`Lantern Lodge asset ${path} returned ${response.status}`);
  return response;
}

export function villageProjection(map: CompiledSnowballMap) {
  return (x: number, y: number, elevation = 0) => {
    const point = projectCourt(x, y, "snowball", map);
    return { x: point.x, y: point.y - snowballGroundLift(x, y, map) - elevation };
  };
}

export function villageGround(map: CompiledSnowballMap) {
  return map.boundary.map(({ x, y }) => ({ x: x / FIXED, y: y / FIXED }));
}

export function lodgeWallSections(prop: SnowballCover) {
  const across = prop.depth > prop.width;
  const count = Math.max(1, Math.ceil(Math.max(prop.width, prop.depth) / (LODGE_KIT_SCALE * 1.25)));
  return Array.from({ length: count }, (_, i) => {
    const shift = (i + .5) / count - .5;
    return {
      ...prop,
      width: across ? prop.width : prop.width / count,
      depth: across ? prop.depth / count : prop.depth,
      x: prop.x + (across ? 0 : prop.width * shift),
      y: prop.y + (across ? prop.depth * shift : 0),
    };
  });
}
