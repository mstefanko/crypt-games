import type { SnowballBlocker } from "./types";

/** Collapse only exact full-face joins of audited, equal-height walls.
 * Keep authored IDs on the map for collision events and presentation. */
export function mergeSnowballNavigationWalls(
  blockers: readonly SnowballBlocker[], wallIds: ReadonlySet<string>,
): SnowballBlocker[] {
  let walls = blockers.filter(({ id }) => wallIds.has(id));
  for (const axis of ["x", "y"] as const) {
    const cross = axis === "x" ? "y" : "x";
    const extent = axis === "x" ? "width" : "height";
    const thickness = axis === "x" ? "height" : "width";
    walls.sort((a, b) => a.height - b.height || a.rect[cross] - b.rect[cross] ||
      a.rect[thickness] - b.rect[thickness] || a.rect[axis] - b.rect[axis]);
    const merged: SnowballBlocker[] = [];
    for (const wall of walls) {
      const previous = merged.at(-1);
      if (previous && previous.height === wall.height && previous.rect[cross] === wall.rect[cross] &&
          previous.rect[thickness] === wall.rect[thickness] &&
          previous.rect[axis] + previous.rect[extent] === wall.rect[axis]) {
        merged[merged.length - 1] = {
          ...previous, rect: { ...previous.rect, [extent]: previous.rect[extent] + wall.rect[extent] },
        };
      } else merged.push(wall);
    }
    walls = merged;
  }
  return [...blockers.filter(({ id }) => !wallIds.has(id)), ...walls];
}
