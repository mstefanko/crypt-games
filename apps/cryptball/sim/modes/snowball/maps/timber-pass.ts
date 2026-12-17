import { placement } from "./catalogue";
import { deepFreeze } from "./deep-freeze";
import { SNOWBALL_MAP_SCHEMA, type MapPoint, type QuarterTurn, type SnowballMapDocument } from "./types";

const ridge = "timber.ridge.v3";
const rock = "timber.rock.v3";
const pine = "timber.pine.v3";
const stall = "timber.stall.v3";
const wideDrift = "village.drift-wide.v2";
const shortDrift = "village.drift-short.v2";
const logWall = "village.woodpile-wide.v2";

// Place obstacles in named clusters around three routes. The gaps between
// clusters reserve turns, the Lodge approaches and the north-south crossings.
type Prop = readonly [name: string, piece: string, dx: number, dy: number, turn?: QuarterTurn];
type Group = readonly [name: string, x: number, y: number, props: readonly Prop[]];
const groups: readonly Group[] = [
  // Spruce Ridge has a retreat behind each face and gaps up to the high trail.
  ["spruce-gate", -360, -151, [
    ["face", rock, -21, -6, 1], ["pine", pine, 12, 28], ["bank", ridge, 36, -31],
  ]],
  ["split-rock", -205, -166, [
    ["face", rock, 16, -27], ["pine", pine, -28, 14], ["drift", shortDrift, 26, 21],
  ]],
  ["high-saddle", -61, -172, [
    ["west-bank", ridge, -27, 16], ["east-rock", rock, 34, -20, 1], ["pine", pine, 17, 45],
  ]],
  ["switchback", 121, -149, [
    ["bank", ridge, 31, -32], ["face", rock, -37, -1], ["pine", pine, 86, -59], ["drift", wideDrift, -3, 49],
  ]],
  ["east-bluff", 330, -145, [
    ["crest", rock, 49, -17, 1], ["bank", ridge, -24, -32], ["pines", pine, -22, 27], ["pine", pine, 26, 33],
  ]],
  // Staggered tall stalls break the long shot while the gaps join the routes.
  ["west-yard", -345, -4, [
    ["screen", "village.timber-screen.v2", -44, -48], ["pine", pine, -39, 47],
    ["stack", logWall, 14, -19], ["stall", stall, 48, 32, 1],
  ]],
  ["lodge-yard", -202, 50, [
    ["stack", logWall, -18, -21], ["sled", "village.sled.v2", 50, 29],
  ]],
  ["market", 112, 8, [
    ["west-stall", stall, -76, -10, 1], ["north-stall", stall, 12, -35],
    ["east-stall", stall, 85, 16, 1], ["porch", shortDrift, 1, 43],
  ]],
  ["east-yard", 332, 8, [
    ["stack", "village.woodpile-tall.v2", 53, 18], ["stall", stall, -19, -32],
    ["screen", "village.timber-screen.v2", 43, -59, 1], ["sled", "village.sled.v2", -30, 53],
  ]],
  // The Frozen Run bends around alternating banks and log stacks. Drifts
  // leave Y-axis vault landings so players can cut across the switchbacks.
  ["west-ford", -347, 165, [
    ["stack", logWall, -32, -13], ["drift", wideDrift, 30, 2], ["pine", pine, 9, 44],
  ]],
  ["south-bend", -167, 151, [
    ["north-logs", logWall, -24, -23, 1], ["south-logs", logWall, -17, 43],
    ["bank", ridge, 43, 16], ["drift", shortDrift, 64, 68],
  ]],
  ["ice-crossing", 25, 155, [
    ["logs", logWall, -61, -36], ["drift", wideDrift, 5, 10], ["pine", pine, 60, 43],
  ]],
  ["log-landing", 198, 148, [
    ["north-logs", logWall, 24, -44], ["south-logs", logWall, -24, 40], ["drift", shortDrift, 42, 23],
  ]],
  ["east-ford", 356, 161, [
    ["face", rock, 28, -12, 1], ["stack", logWall, -39, -5, 1], ["drift", shortDrift, 3, 53],
  ]],
];

// Search waypoints in world units, in circuit order through the three districts.
export const TIMBER_PASS_SITES: readonly MapPoint[] = deepFreeze([
  { x: -281, y: -117 }, { x: -135, y: -205 }, { x: 27, y: -153 }, { x: 231, y: -127 },
  { x: 258, y: 20 }, { x: 287, y: 200 }, { x: 123, y: 143 }, { x: 73, y: 16 },
  { x: -48, y: 182 }, { x: -261, y: 161 }, { x: -258, y: -41 }, { x: -65, y: -12 },
]);

type Position = readonly [x: number, y: number];
const worldPoints = (positions: readonly Position[]) => positions.map(([x, y]) => ({ x: 2 * x, y: 2 * y }));
const ring = worldPoints([
  [-444, -158], [444, 158], [-444, 158], [444, -158], [-174, -234], [170, 234], [-174, 234], [170, -234],
]);

const royale = (seats: readonly number[]) => seats.map(seat => ring[seat]);
const team = (side: -1 | 1, rows: readonly number[]) => worldPoints(rows.map(y => [side * 444, y]));

export function timberPassDocument(): SnowballMapDocument {
  // This seed fixes small integer variations along the authored contours.
  // Starts, search sites, shell and stove stay locked to their authored points.
  let seed = 0x54494d42;
  function offset(radius: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 16) % (2 * radius + 1) - radius;
  }

  return deepFreeze<SnowballMapDocument>({
    schemaVersion: SNOWBALL_MAP_SCHEMA,
    catalogueVersion: 3,
    id: "timber-pass",
    revision: 1,
    theme: "winter",
    bounds: { halfLength: 960, halfWidth: 540, cornerCut: 56 },
    royale: {
      2: royale([0, 1]),
      3: royale([0, 6, 3]),
      4: royale([0, 7, 1, 6]),
      5: royale([0, 4, 3, 5, 2]),
      6: royale([0, 4, 3, 1, 5, 2]),
      7: royale([0, 4, 7, 3, 1, 5, 2]),
      8: ring,
    },
    teams: {
      2: [team(-1, [-158, 158]), team(1, [158, -158])],
      3: [team(-1, [-158, -54, 158]), team(1, [158, 54, -158])],
      4: [team(-1, [-158, -54, 54, 158]), team(1, [158, 54, -54, -158])],
    },
    placements: [
      placement("lodge", -204, -44, "lodge.shell.v2"),
      placement("stove", -258, -16, "lodge.stove.v2"),
      ...groups.flatMap(([group, x, y, props]) => {
        const contour = offset(4);
        return props.map(([name, piece, dx, dy, turn = 0]) => ({
          ...placement(`${group}-${name}`, 2 * (x + dx + offset(3)), 2 * (y + dy + contour + offset(3)), piece),
          turn,
        }));
      }),
    ],
  });
}
