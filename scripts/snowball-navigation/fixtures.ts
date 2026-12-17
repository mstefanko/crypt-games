import { placement } from "../../apps/cryptball/sim/modes/snowball/maps/catalogue";
import type { MapPlacement, SnowballMapDocument } from "../../apps/cryptball/sim/modes/snowball/maps/types";

export function mark(x: number, y: number) {
  return { x: x * 2, y: y * 2 };
}

export function navigationDocument(
  placements: readonly MapPlacement[], starts = [mark(-65, -20), mark(65, 20)],
): SnowballMapDocument {
  return {
    schemaVersion: 1, catalogueVersion: 1, theme: "winter", id: "navigation-fixture", revision: 1,
    bounds: { halfLength: 600, halfWidth: 288, cornerCut: 0 },
    royale: { [starts.length]: starts }, teams: {}, placements,
  };
}

export function verticalWall(id: string, x: number, y: number, length: 52 | 80 = 52) {
  return {
    ...placement(id, x * 2, y * 2, length === 52 ? "lodge.wall-long.v1" : "lodge.wall-side.v1"),
    turn: length === 52 ? 1 : 0,
  } as const;
}

// The clear gap is y=[-11.5,18.5] at x=5.5. Its centre and wall are off-grid.
export const offGridDoor = [
  verticalWall("north-jamb", 5.5, -37.5),
  verticalWall("north-wall", 5.5, -103.5, 80),
  verticalWall("south-jamb", 5.5, 44.5),
  verticalWall("south-wall", 5.5, 96.5),
];

const densePlacements = [
  ...offGridDoor,
  placement("lodge", 300, 0, "lodge.shell.v1"),
  ...[-265, -222, -179, -136, -93, 60, 235, 270].flatMap((x, col) =>
    [-115, -80, -50, -20, 20, 65, 110].map((y, row) => placement(`prop-${col}-${row}`, x * 2, y * 2, "yard-snowman"))),
];

export const denseNavigationDocument = navigationDocument(densePlacements, [
  mark(42, 18),
  mark(-45, -30), mark(-45, -10), mark(-45, 10), mark(-45, 30),
  mark(-25, -30), mark(-25, -10), mark(-25, 10),
]);

// Three touching pieces form each wall. Alternating openings force fourteen
// passes around a wall end, while the two outer banks hold clear endpoints.
export const zigzagNavigationDocument = navigationDocument(
  Array.from({ length: 14 }, (_, column) => {
    const x = -250 + Math.round(column * 500 / 13);
    const direction = column % 2 === 0 ? 1 : -1;
    return Array.from({ length: 3 }, (_, row) =>
      verticalWall(`zigzag-${column}-${row}`, x, direction * (-104 + 80 * row), 80));
  }).flat(),
  [mark(-285, 0), mark(285, 0)],
);
