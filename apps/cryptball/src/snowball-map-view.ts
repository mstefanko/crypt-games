import { resolveSnowballMap, YARD_MAP, type CompiledSnowballMap, type SnowballCover } from "../sim/modes/snowball/maps";
import { isSnowballSport } from "../sim/sports-spec";
import type { Observation } from "./contract";

export function observedSnowballMap(state: Pick<Observation, "sportId" | "snowballMap">) {
  return isSnowballSport(state.sportId) ? resolveSnowballMap(state.snowballMap) : undefined;
}

export function snowballTraversalAction(id: string, map: CompiledSnowballMap = YARD_MAP) {
  // The narrow platform uses the climb pose. Match the resolved piece kind,
  // including when that piece appears under a different instance or part ID.
  return map.cover.find(cover => cover.id === id)?.kind === "yard-shed" ? "climb" : "vault";
}

export function snowballCoverFootprint({ x, y, width, depth }: SnowballCover) {
  return [
    { x: x - width / 2, y: y - depth / 2 },
    { x: x + width / 2, y: y - depth / 2 },
    { x: x + width / 2, y: y + depth / 2 },
    { x: x - width / 2, y: y + depth / 2 },
  ];
}

export const snowballCoverColors = {
  snow: 0xebeffa,
  wall: 0xa395ae,
  bank: 0x9badc9,
  ground: 0xd7e3f3,
  edge: 0x9dadc8,
  doorway: 0xb8ccdf,
};

export function snowballOpeningFootprint(opening: CompiledSnowballMap["openings"][number]) {
  const { center, outward, width, depth } = opening;
  return snowballCoverFootprint({
    id: opening.id, kind: "opening", height: 0,
    x: center.x / 256, y: center.y / 256,
    width: (outward.x ? depth : width) / 256,
    depth: (outward.y ? depth : width) / 256,
  });
}
