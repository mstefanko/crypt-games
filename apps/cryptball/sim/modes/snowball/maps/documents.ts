import { placement } from "./catalogue";
import { deepFreeze } from "./deep-freeze";
import {
  SNOWBALL_MAP_SCHEMA, type MapPoint, type SnowballMapDocument,
} from "./types";

const starts = [
  { x: -205, y: 0 }, { x: 205, y: 0 },
  { x: -223, y: -66 }, { x: 116, y: 66 },
  { x: -116, y: 66 }, { x: 116, y: -66 },
  { x: 172, y: -63 }, { x: 10, y: 67 },
];
const fullStarts = [
  { x: -220, y: 42 }, { x: 220, y: 42 },
  { x: -220, y: -66 }, { x: 112, y: 69 },
  { x: -112, y: 69 }, { x: 88, y: -66 },
  { x: 220, y: -66 }, { x: 0, y: 69 },
];
const halfUnits = (marks: readonly MapPoint[]) => marks.map(({ x, y }) => ({ x: x * 2, y: y * 2 }));
const reserves = halfUnits(starts);

const sides = {
  2: [{ x: 198, y: -30 }, { x: 198, y: 30 }],
  3: [{ x: 202, y: -53 }, { x: 198, y: 0 }, { x: 202, y: 53 }],
  4: [{ x: 202, y: -59 }, { x: 198, y: -21 }, { x: 210, y: 15 }, { x: 174, y: 57 }],
};
const teams = Object.fromEntries(Object.entries(sides).map(([count, side]) => [
  count, [halfUnits(side.map(({ x, y }) => ({ x: -x, y }))), halfUnits(side.map(({ x, y }) => ({ x, y: -y })))],
])) as SnowballMapDocument["teams"];

export const YARD_DOCUMENT = deepFreeze<SnowballMapDocument>({
  schemaVersion: SNOWBALL_MAP_SCHEMA,
  catalogueVersion: 1,
  id: "yard",
  revision: 1,
  theme: "winter",
  bounds: { halfLength: 504, halfWidth: 188, cornerCut: 56 },
  royale: { 2: reserves, 3: reserves, 4: reserves, 5: reserves, 6: reserves, 7: reserves, 8: halfUnits(fullStarts) },
  teams,
  placements: [
    placement("yard-mound", -252, 78),
    placement("yard-snowman", 38, 28),
    placement("yard-crib", 290, -74),
    placement("yard-spruce", -290, -48),
    placement("yard-birch", 166, 62),
    placement("yard-cabin", -58, -88),
    placement("yard-shed", 155, -66),
  ],
});

export const EXPANDED_YARD_DOCUMENT = deepFreeze<SnowballMapDocument>({
  ...YARD_DOCUMENT,
  id: "expanded-yard",
  bounds: { halfLength: 600, halfWidth: 288, cornerCut: 56 },
  royale: Object.fromEntries(Object.entries(YARD_DOCUMENT.royale).map(([count, marks]) => [count,
    marks!.map(({ x, y }) => ({ x: x + Math.sign(x) * 72, y: y + Math.sign(y) * 64 })),
  ])),
  teams: Object.fromEntries(Object.entries(teams).map(([count, formation]) => {
    const [left, right] = formation!;
    const expand = (marks: readonly MapPoint[]) => marks.map(({ x, y }) => ({ x: x + Math.sign(x) * 72, y }));
    return [count, [expand(left), expand(right)] as const];
  })),
});

export const C_LITE_DOCUMENT = deepFreeze<SnowballMapDocument>({
  ...EXPANDED_YARD_DOCUMENT,
  id: "c-lite",
  placements: [
    placement("cabin", 0, 0, "lodge.shell.v1"),
    { ...placement("outer-bank", -231, 0, "lodge.bank-group.v1"), turn: 2 },
  ],
});
